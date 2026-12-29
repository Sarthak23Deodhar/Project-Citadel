import {
  applyApiSecurityHeaders,
  checkRateLimit,
  parseJsonBody,
  type ApiRequest,
  type ApiResponse,
} from './_shared';
import {
  parseCapXmlFeed,
  parseNoaaGeoJsonAlerts,
  type CapParsedAlert,
} from '../src/lib/capProtocol';

const DEFAULT_ALLOWED_HOSTS = new Set([
  'api.weather.gov',
  'alerts.weather.gov',
  'sachet.ndma.gov.in',
]);

const MAX_XML_BYTES = 512_000;

function isPrivateOrIpHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h.startsWith('[') && h.endsWith(']')) return true; // IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // IPv4 literal
  return false;
}

export function isAllowedCapUrl(rawUrl: string): { ok: boolean; parsed?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only HTTPS CAP agency URLs are permitted.' };
  }

  if (isPrivateOrIpHostname(parsed.hostname)) {
    return { ok: false, reason: 'Private, loopback, or IP-literal hosts are blocked (SSRF protection).' };
  }

  const extraHosts = (process.env.CAP_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ALLOWED_HOSTS, ...extraHosts]);

  if (!allowed.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      reason: `Host "${parsed.hostname}" is not in the approved CAP agency allowlist.`,
    };
  }

  return { ok: true, parsed };
}

function getQueryParam(req: ApiRequest, key: string): string {
  const rawUrl = req.url || '';
  const qIdx = rawUrl.indexOf('?');
  if (qIdx === -1) return '';
  const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
  return (params.get(key) || '').trim();
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  applyApiSecurityHeaders(res);

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rate = await checkRateLimit(req, 'cap-feed', 20, 60_000);
  res.setHeader('X-RateLimit-Backend', rate.backend);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many CAP feed requests.' });
  }

  // POST: Parse raw CAP 1.2 XML directly (XXE-safe)
  if (req.method === 'POST') {
    const body = parseJsonBody<{ xml?: unknown }>(req.body);
    if (!body || typeof body.xml !== 'string') {
      return res.status(400).json({ error: 'Request body must include an "xml" string.' });
    }
    if (body.xml.length > MAX_XML_BYTES) {
      return res.status(413).json({ error: 'CAP XML payload exceeds 512 KB limit.' });
    }
    try {
      const alerts = parseCapXmlFeed(body.xml);
      return res.status(200).json({ ok: true, source: 'xml-upload', alerts });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to parse CAP XML.',
      });
    }
  }

  // GET: Fetch from official allowlisted agency feed
  const source = getQueryParam(req, 'source') || 'noaa';
  let targetUrl = 'https://api.weather.gov/alerts/active?limit=8';
  let acceptHeader = 'application/geo+json, application/xml, text/xml;q=0.9';

  if (source === 'ndma') {
    targetUrl = 'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml';
    acceptHeader = 'application/xml, text/xml, application/rss+xml';
  } else if (source === 'custom') {
    const customUrl = getQueryParam(req, 'url');
    const check = isAllowedCapUrl(customUrl);
    if (!check.ok || !check.parsed) {
      return res.status(403).json({ ok: false, error: check.reason || 'URL blocked by SSRF policy.' });
    }
    targetUrl = check.parsed.toString();
  }

  const finalCheck = isAllowedCapUrl(targetUrl);
  if (!finalCheck.ok) {
    return res.status(403).json({ ok: false, error: finalCheck.reason || 'URL blocked.' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const upstream = await fetch(targetUrl, {
      headers: {
        Accept: acceptHeader,
        'User-Agent': 'ProjectCitadel/2.0 (disaster-response-pwa)',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return res.status(502).json({
        ok: false,
        error: `Upstream agency feed returned HTTP ${upstream.status}.`,
      });
    }

    const rawText = await upstream.text();
    if (rawText.length > MAX_XML_BYTES * 2) {
      return res.status(502).json({ ok: false, error: 'Upstream CAP feed payload too large.' });
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    let alerts: CapParsedAlert[];

    if (contentType.includes('json') || rawText.trim().startsWith('{')) {
      alerts = parseNoaaGeoJsonAlerts(JSON.parse(rawText));
    } else {
      alerts = parseCapXmlFeed(rawText);
    }

    return res.status(200).json({ ok: true, source, count: alerts.length, alerts });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error:
        err instanceof Error
          ? `Could not reach agency CAP feed (${err.message}).`
          : 'Failed to fetch CAP agency feed.',
    });
  }
}
