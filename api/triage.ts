import { GoogleGenAI } from '@google/genai';
import { checkRateLimit, parseJsonBody, type ApiRequest, type ApiResponse } from './_shared';

interface TriageBody {
  symptoms?: unknown;
  strictness?: unknown;
  mediaBase64?: unknown;
  mediaMimeType?: unknown;
}

const MAX_SYMPTOMS_LENGTH = 8000;
const MAX_MEDIA_BASE64_LENGTH = 6_000_000; // ~4.5 MB raw payload
const TRIAGE_MODEL = 'gemini-4-neon';

function isAllowedMediaMime(mime: string): boolean {
  return mime.startsWith('image/') || mime.startsWith('video/');
}

const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    esiScore: {
      type: 'integer',
      minimum: 1,
      maximum: 5,
      description: 'Emergency Severity Index score from 1 (immediate life-saving) to 5 (no resources needed).',
    },
    specialty: {
      type: 'string',
      description: 'Recommended medical specialty or response unit.',
    },
    reasoning: {
      type: 'string',
      description: 'Concise clinical reasoning explaining the ESI level and red flags.',
    },
    firstAidGuidance: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 immediate, clear, life-preserving first-aid instructions.',
    },
  },
  required: ['esiScore', 'specialty', 'reasoning', 'firstAidGuidance'],
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rate = checkRateLimit(req, 'triage', 25, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many triage requests. Please retry shortly.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
  }

  const body = parseJsonBody<TriageBody>(req.body);
  if (!body) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const symptoms = typeof body.symptoms === 'string' ? body.symptoms.trim() : '';
  if (!symptoms || symptoms.length > MAX_SYMPTOMS_LENGTH) {
    return res.status(400).json({
      error: `symptoms must be a non-empty string up to ${MAX_SYMPTOMS_LENGTH} characters.`,
    });
  }

  const strictness =
    body.strictness === 'Strict' || body.strictness === 'Lenient' ? body.strictness : 'Standard';

  const hasMedia = body.mediaBase64 !== undefined && body.mediaMimeType !== undefined;
  let mediaBlock: { type: 'image' | 'video'; data: string; mime_type: string } | null = null;
  if (hasMedia) {
    if (
      typeof body.mediaBase64 !== 'string' ||
      typeof body.mediaMimeType !== 'string' ||
      !isAllowedMediaMime(body.mediaMimeType) ||
      body.mediaBase64.length > MAX_MEDIA_BASE64_LENGTH
    ) {
      return res.status(400).json({ error: 'Invalid or oversized media attachment.' });
    }
    mediaBlock = {
      type: body.mediaMimeType.startsWith('video/') ? 'video' : 'image',
      data: body.mediaBase64,
      mime_type: body.mediaMimeType,
    };
  }

  const systemInstruction = `You are a board-certified emergency medical triage assistant inside Project Citadel.
Evaluate the patient report and any attached imagery using Emergency Severity Index (ESI) v4 criteria:
1: Immediate life-saving intervention required.
2: High-risk situation, confused/lethargic/disoriented, or severe pain/distress.
3: Danger-zone vitals or multiple clinical resources required.
4: One clinical resource needed.
5: No clinical resources needed.

Triage strictness profile: ${strictness}.
${
  strictness === 'Strict'
    ? 'Be extra conservative: escalate ambiguous or borderline presentations by 1 urgency level.'
    : strictness === 'Lenient'
      ? 'Keep stable minor complaints at lower urgency while preserving ESI 1-2 for all true emergencies.'
      : 'Apply standard ESI v4 clinical thresholds.'
}
Provide concise, objective reasoning and 2-4 immediate, practical first-aid steps.`;

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mime_type: string }
    | { type: 'video'; data: string; mime_type: string }
  > = [{ type: 'text', text: `Patient Symptoms & Context:\n${symptoms}` }];

  if (mediaBlock) {
    inputBlocks.push(mediaBlock);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model: TRIAGE_MODEL,
      system_instruction: systemInstruction,
      input: inputBlocks,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: TRIAGE_SCHEMA,
      },
    });

    const rawText = interaction.output_text || '';
    let esiScore = 3;
    let specialty = 'Emergency Medicine';
    let reasoning = rawText;
    let firstAidGuidance: string[] = [];

    try {
      const parsed = JSON.parse(rawText);
      if (typeof parsed.esiScore === 'number' && parsed.esiScore >= 1 && parsed.esiScore <= 5) {
        esiScore = Math.round(parsed.esiScore);
      }
      if (typeof parsed.specialty === 'string' && parsed.specialty.trim()) {
        specialty = parsed.specialty.trim();
      }
      if (typeof parsed.reasoning === 'string' && parsed.reasoning.trim()) {
        reasoning = parsed.reasoning.trim();
      }
      if (Array.isArray(parsed.firstAidGuidance)) {
        firstAidGuidance = parsed.firstAidGuidance
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s: string) => s.trim());
      }
    } catch (parseErr) {
      console.error('Failed to parse structured triage JSON:', parseErr);
    }

    return res.status(200).json({
      reasoning,
      esiScore,
      specialty,
      firstAidGuidance,
      modelLabel: 'Gemini 4 Neon',
    });
  } catch (err) {
    console.error('Gemini triage error:', err);
    return res.status(502).json({ error: 'Upstream AI triage service failed.' });
  }
}
