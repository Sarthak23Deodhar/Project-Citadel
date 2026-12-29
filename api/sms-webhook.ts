import {
  applyApiSecurityHeaders,
  checkRateLimit,
  getFirebaseProjectId,
  parseJsonBody,
  safeStringEqual,
  sanitizeUntrustedText,
  verifyTwilioSignature,
  type ApiRequest,
  type ApiResponse,
} from './_shared';
import { packetToPatientRecord, parseAndVerifyRescuePacket } from '../src/lib/emergencyPacket';
import { evaluateProtocolTriage } from '../src/services/protocolTriage';
import type { PatientRecord } from '../src/types';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sendTwiml(res: ApiResponse, statusCode: number, message: string) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(message)}</Message></Response>`;
  res.status(statusCode);
  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  if (typeof res.send === 'function') {
    res.send(xml);
  } else {
    res.json({ twiml: xml });
  }
}

function getHeader(req: ApiRequest, name: string): string {
  const lower = name.toLowerCase();
  const headers = req.headers || {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return (Array.isArray(v) ? v[0] : v || '').trim();
    }
  }
  return '';
}

function parseFormEncoded(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof raw === 'string') {
    const params = new URLSearchParams(raw);
    params.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  return out;
}

function buildFullWebhookUrl(req: ApiRequest): string {
  if (process.env.SMS_WEBHOOK_URL) return process.env.SMS_WEBHOOK_URL;
  const proto = getHeader(req, 'x-forwarded-proto') || 'https';
  const host = getHeader(req, 'x-forwarded-host') || getHeader(req, 'host') || 'localhost';
  const reqUrl = req.url || '/api/sms-webhook';
  if (reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) return reqUrl;
  return `${proto}://${host}${reqUrl}`;
}

async function persistRecordToFirestoreRest(record: PatientRecord): Promise<boolean> {
  const token = (process.env.FIREBASE_REST_BEARER_TOKEN || '').trim();
  if (!token) return false;

  const projectId = getFirebaseProjectId();
  const databaseId = process.env.FIREBASE_DATABASE_ID || 'ai-studio-671337c2-8b3d-4f0a-af78-c27bda7b9f93';
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/triage_records?documentId=${encodeURIComponent(record.id)}`;

  const fields: Record<string, unknown> = {
    id: { stringValue: record.id },
    symptoms: { stringValue: record.symptoms },
    esiScore: { integerValue: String(record.esiScore) },
    reasoning: { stringValue: record.reasoning },
    specialty: { stringValue: record.specialty || 'Emergency Medicine' },
    status: { stringValue: record.status },
    timestamp: { integerValue: String(Math.round(record.timestamp)) },
    reporterName: { stringValue: record.reporterName || 'SMS Gateway Relay' },
    engineUsed: { stringValue: record.engineUsed || 'offline-protocol' },
    modelLabel: { stringValue: record.modelLabel || '2G SMS Webhook Bridge' },
  };

  if (record.location) {
    fields.location = {
      mapValue: {
        fields: {
          lat: { doubleValue: record.location.lat },
          lng: { doubleValue: record.location.lng },
        },
      },
    };
  }
  if (record.firstAidGuidance?.length) {
    fields.firstAidGuidance = {
      arrayValue: {
        values: record.firstAidGuidance.map((step) => ({ stringValue: step })),
      },
    };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  applyApiSecurityHeaders(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rate = await checkRateLimit(req, 'sms-webhook', 30, 60_000);
  res.setHeader('X-RateLimit-Backend', rate.backend);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many SMS webhook requests.' });
  }

  const contentType = getHeader(req, 'content-type').toLowerCase();
  const twilioSig = getHeader(req, 'x-twilio-signature');
  const isForm =
    contentType.includes('application/x-www-form-urlencoded') ||
    (typeof req.body === 'string' && !req.body.trim().startsWith('{') && req.body.includes('='));

  let rawMessage = '';
  let sender = 'unknown';
  let channel = isForm ? 'twilio-sms' : 'meshtastic-json';

  if (isForm) {
    const params = parseFormEncoded(req.body);
    const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    if (twilioToken) {
      const fullUrl = buildFullWebhookUrl(req);
      if (!verifyTwilioSignature(fullUrl, params, twilioSig, twilioToken)) {
        return res.status(403).json({ error: 'Invalid Twilio webhook signature.' });
      }
    }
    rawMessage = params.Body || params.body || '';
    sender = params.From || params.from || 'sms-sender';
  } else {
    const jsonSecret = (process.env.SMS_WEBHOOK_SECRET || '').trim();
    if (jsonSecret) {
      const supplied = getHeader(req, 'x-citadel-webhook-secret');
      if (!supplied || !safeStringEqual(supplied, jsonSecret)) {
        return res.status(403).json({ error: 'Invalid webhook secret.' });
      }
    }
    const parsed = parseJsonBody<{ body?: unknown; Body?: unknown; from?: unknown; channel?: unknown }>(
      req.body
    );
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    rawMessage =
      typeof parsed.body === 'string'
        ? parsed.body
        : typeof parsed.Body === 'string'
          ? parsed.Body
          : '';
    if (typeof parsed.from === 'string' && parsed.from.trim()) sender = parsed.from.trim();
    if (typeof parsed.channel === 'string' && parsed.channel.trim()) channel = parsed.channel.trim();
  }

  const { cleaned } = sanitizeUntrustedText(rawMessage);
  if (!cleaned || cleaned.length > 4000) {
    if (isForm) {
      return sendTwiml(res, 400, 'Citadel SOS error: Empty or oversized SMS message.');
    }
    return res.status(400).json({ error: 'SMS body must be between 1 and 4000 characters.' });
  }

  let record: PatientRecord;
  let mode: 'signed-packet' | 'plaintext-sms' = 'plaintext-sms';
  let integrityVerified = false;
  let signatureVerified = false;

  if (cleaned.includes('CITADEL1:')) {
    mode = 'signed-packet';
    try {
      const verified = await parseAndVerifyRescuePacket(cleaned);
      integrityVerified = verified.integrityValid;
      signatureVerified = verified.signatureValid;

      if (!verified.integrityValid) {
        if (isForm) {
          return sendTwiml(
            res,
            422,
            'Citadel SOS rejected: Packet SHA-256 integrity check failed. Please resend the full message.'
          );
        }
        return res.status(422).json({
          ok: false,
          error: 'Rescue packet SHA-256 integrity check failed (possible tampering or truncation).',
          integrityVerified: false,
          signatureVerified: false,
        });
      }

      record = packetToPatientRecord(verified);
      record.reporterName = record.reporterName || `${sender} (${channel})`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Malformed CITADEL1 rescue packet.';
      if (isForm) {
        return sendTwiml(res, 422, `Citadel SOS error: ${msg}`);
      }
      return res.status(422).json({ ok: false, error: msg });
    }
  } else {
    const triage = evaluateProtocolTriage(cleaned, 'Standard');
    const now = Date.now();
    record = {
      id: `sms_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      symptoms: cleaned,
      esiScore: triage.esiScore,
      specialty: triage.specialty,
      reasoning: `${triage.reasoning} [Received via ${channel} from ${sender}]`,
      firstAidGuidance: triage.firstAidGuidance,
      timestamp: now,
      lastUpdatedAt: now,
      status: 'Critical',
      reporterName: `${sender} (${channel})`,
      engineUsed: 'offline-protocol',
      modelLabel: '2G SMS Protocol Bridge',
    };
  }

  const persisted = await persistRecordToFirestoreRest(record);
  const firstStep = record.firstAidGuidance?.[0] || 'Stay safe and monitor breathing.';
  const replyText = `Citadel SOS Logged: ESI-${record.esiScore} (${record.specialty || 'Emergency'}). First aid: ${firstStep}`;

  if (isForm) {
    return sendTwiml(res, 200, replyText);
  }

  return res.status(200).json({
    ok: true,
    mode,
    channel,
    integrityVerified,
    signatureVerified,
    persisted,
    record,
  });
}
