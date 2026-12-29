import type { EmergencyBroadcast } from '../types';

export interface CapParsedAlert {
  id: string;
  sender: string;
  sent: string;
  event: string;
  headline: string;
  description: string;
  instruction?: string;
  severity: 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';
  urgency?: string;
  certainty?: string;
  areaDesc?: string;
  location?: { lat: number; lng: number };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  // Match optional namespace prefix (e.g. cap:headline or headline)
  const rx = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${tagName}>`, 'i');
  const match = block.match(rx);
  return match?.[1] ? decodeXmlEntities(match[1]) : '';
}

function extractAllBlocks(xml: string, tagName: string): string[] {
  const rx = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:[A-Za-z0-9_-]+:)?${tagName}>`, 'gi');
  return xml.match(rx) || [];
}

function parseCoordinatePair(raw: string): { lat: number; lng: number } | undefined {
  const firstToken = raw.trim().split(/\s+/)[0];
  if (!firstToken || !firstToken.includes(',')) return undefined;
  const [latStr, lngStr] = firstToken.split(',');
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  return { lat, lng };
}

function normalizeCapSeverity(raw: string): CapParsedAlert['severity'] {
  const s = raw.trim().toLowerCase();
  if (s === 'extreme') return 'Extreme';
  if (s === 'severe') return 'Severe';
  if (s === 'moderate') return 'Moderate';
  if (s === 'minor') return 'Minor';
  return 'Unknown';
}

export function mapCapSeverityToBroadcast(
  severity: CapParsedAlert['severity']
): EmergencyBroadcast['severity'] {
  switch (severity) {
    case 'Extreme':
      return 'Critical';
    case 'Severe':
      return 'High';
    case 'Moderate':
      return 'Medium';
    default:
      return 'Low';
  }
}

/**
 * Zero-dependency, XXE-safe OASIS CAP 1.2 XML parser.
 * Rejects any payload containing <!DOCTYPE or <!ENTITY declarations.
 */
export function parseCapXmlFeed(xml: string): CapParsedAlert[] {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error('CAP XML input is empty.');
  }

  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new Error('Rejected unsafe XML containing DOCTYPE/ENTITY declaration (XXE protection).');
  }

  const alertBlocks = extractAllBlocks(xml, 'alert');
  if (alertBlocks.length > 0) {
    return alertBlocks.map((alertXml, idx) => {
      const infoBlock = extractAllBlocks(alertXml, 'info')[0] || alertXml;
      const areaBlock = extractAllBlocks(infoBlock, 'area')[0] || '';
      const circle = extractTag(areaBlock, 'circle');
      const polygon = extractTag(areaBlock, 'polygon');
      const location = parseCoordinatePair(circle || polygon);

      const event = extractTag(infoBlock, 'event') || 'Official Agency Alert';
      const headline = extractTag(infoBlock, 'headline') || event;
      const description = extractTag(infoBlock, 'description') || headline;
      const instruction = extractTag(infoBlock, 'instruction') || undefined;
      const identifier = extractTag(alertXml, 'identifier') || `cap_${Date.now()}_${idx}`;
      const sender = extractTag(alertXml, 'sender') || 'CAP Agency';
      const sent = extractTag(alertXml, 'sent') || new Date().toISOString();

      return {
        id: identifier,
        sender,
        sent,
        event,
        headline,
        description,
        instruction,
        severity: normalizeCapSeverity(extractTag(infoBlock, 'severity')),
        urgency: extractTag(infoBlock, 'urgency') || undefined,
        certainty: extractTag(infoBlock, 'certainty') || undefined,
        areaDesc: extractTag(areaBlock, 'areaDesc') || undefined,
        location,
      };
    });
  }

  // Fallback for RSS/Atom CAP feed summaries (e.g., NDMA Sachet RSS)
  const itemBlocks = extractAllBlocks(xml, 'item');
  if (itemBlocks.length > 0) {
    return itemBlocks.slice(0, 12).map((itemXml, idx) => {
      const title = extractTag(itemXml, 'title') || 'Regional Disaster Alert';
      const desc = extractTag(itemXml, 'description') || title;
      const pubDate = extractTag(itemXml, 'pubDate') || new Date().toISOString();
      const guid = extractTag(itemXml, 'guid') || `rss_${Date.now()}_${idx}`;
      const inferredSeverity: CapParsedAlert['severity'] =
        /extreme|red\s+alert|evacuat|tsunami|cyclone/i.test(`${title} ${desc}`)
          ? 'Extreme'
          : /severe|orange|flash\s+flood|earthquake/i.test(`${title} ${desc}`)
            ? 'Severe'
            : /moderate|yellow|advisory/i.test(`${title} ${desc}`)
              ? 'Moderate'
              : 'Minor';

      return {
        id: guid,
        sender: 'NDMA Sachet Feed',
        sent: pubDate,
        event: title,
        headline: title,
        description: desc,
        severity: inferredSeverity,
      };
    });
  }

  throw new Error('No valid OASIS CAP <alert> or RSS <item> entries found in XML.');
}

/**
 * Parses NOAA/NWS active alert GeoJSON (`https://api.weather.gov/alerts/active`).
 */
export function parseNoaaGeoJsonAlerts(json: unknown): CapParsedAlert[] {
  const features = (json as { features?: unknown[] })?.features;
  if (!Array.isArray(features)) return [];

  return features.slice(0, 12).map((feature, idx) => {
    const f = (feature || {}) as {
      id?: string;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    };
    const p = f.properties || {};
    let location: { lat: number; lng: number } | undefined;

    if (f.geometry?.type === 'Polygon' && Array.isArray(f.geometry.coordinates)) {
      const ring = f.geometry.coordinates[0];
      if (Array.isArray(ring) && Array.isArray(ring[0]) && ring[0].length >= 2) {
        const lng = Number(ring[0][0]);
        const lat = Number(ring[0][1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) location = { lat, lng };
      }
    }

    const event = String(p.event || 'Weather Alert');
    const headline = String(p.headline || event);
    const description = String(p.description || headline);
    const instruction = p.instruction ? String(p.instruction) : undefined;

    return {
      id: String(f.id || p.id || `noaa_${Date.now()}_${idx}`),
      sender: String(p.senderName || 'NOAA / NWS'),
      sent: String(p.sent || new Date().toISOString()),
      event,
      headline,
      description,
      instruction,
      severity: normalizeCapSeverity(String(p.severity || 'Unknown')),
      urgency: p.urgency ? String(p.urgency) : undefined,
      certainty: p.certainty ? String(p.certainty) : undefined,
      areaDesc: p.areaDesc ? String(p.areaDesc) : undefined,
      location,
    };
  });
}

export function capAlertToBroadcast(alert: CapParsedAlert): EmergencyBroadcast {
  const parts = [
    alert.headline !== alert.event ? alert.headline : '',
    alert.areaDesc ? `Area: ${alert.areaDesc}` : '',
    alert.instruction || alert.description,
  ].filter(Boolean);

  return {
    id: `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: alert.event.slice(0, 100),
    severity: mapCapSeverityToBroadcast(alert.severity),
    message: parts.join(' — ').slice(0, 600),
    timestamp: Number.isFinite(Date.parse(alert.sent)) ? Date.parse(alert.sent) : Date.now(),
    senderId: 'cap-gateway',
    senderName: alert.sender,
    ...(alert.location ? { location: alert.location } : {}),
  };
}
