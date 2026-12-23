import { GoogleGenAI } from '@google/genai';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
}

interface TriageBody {
  symptoms?: unknown;
  mediaBase64?: unknown;
  mediaMimeType?: unknown;
}

const MAX_SYMPTOMS_LENGTH = 8000;
const MAX_MEDIA_BASE64_LENGTH = 6_000_000; // ~4.5 MB raw payload

function isAllowedMediaMime(mime: string): boolean {
  return mime.startsWith('image/') || mime.startsWith('video/');
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
  }

  let body: TriageBody;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : ((req.body ?? {}) as TriageBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const symptoms = typeof body.symptoms === 'string' ? body.symptoms.trim() : '';
  if (!symptoms || symptoms.length > MAX_SYMPTOMS_LENGTH) {
    return res.status(400).json({ error: `symptoms must be a non-empty string up to ${MAX_SYMPTOMS_LENGTH} characters.` });
  }

  const hasMedia = body.mediaBase64 !== undefined && body.mediaMimeType !== undefined;
  let mediaPart: { inlineData: { data: string; mimeType: string } } | null = null;
  if (hasMedia) {
    if (
      typeof body.mediaBase64 !== 'string' ||
      typeof body.mediaMimeType !== 'string' ||
      !isAllowedMediaMime(body.mediaMimeType) ||
      body.mediaBase64.length > MAX_MEDIA_BASE64_LENGTH
    ) {
      return res.status(400).json({ error: 'Invalid or oversized media attachment.' });
    }
    mediaPart = {
      inlineData: {
        data: body.mediaBase64,
        mimeType: body.mediaMimeType,
      },
    };
  }

  const prompt = `<|think|> You are a Medical Triage Assistant. Determine the Emergency Severity Index (ESI) from 1 to 5.
1: Immediate life-saving intervention required.
2: High risk situation, confused/lethargic/disoriented, or severe pain/distress.
3: Danger zone vitals, multiple resources needed.
4: One resource needed.
5: No resources needed.

Given the symptoms and any provided imagery, provide your internal clinical reasoning starting immediately.
Once you have reasoned, strictly output the final result in JSON format on a new line without markdown formatting:
{"esiScore": number, "specialty": "string", "firstAidGuidance": ["string"]}
Include 2-3 short, specific first-aid steps in firstAidGuidance.

Symptoms: ${symptoms}`;

  const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [prompt];
  if (mediaPart) {
    contents.push(mediaPart);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents,
    });

    const text = response.text || '';
    const jsonMatch = text.match(/\{[\s\S]*?\}/);
    let esiScore = 5;
    let specialty = 'General';
    let reasoning = text;
    let firstAidGuidance: string[] | undefined = undefined;

    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (typeof parsed.esiScore === 'number' && parsed.esiScore >= 1 && parsed.esiScore <= 5) {
          esiScore = parsed.esiScore;
        }
        if (typeof parsed.specialty === 'string' && parsed.specialty.trim()) {
          specialty = parsed.specialty.trim();
        }
        if (Array.isArray(parsed.firstAidGuidance)) {
          firstAidGuidance = parsed.firstAidGuidance.filter((s: unknown): s is string => typeof s === 'string');
        }
        reasoning = text.replace(jsonMatch[0], '').trim();
      } catch (parseErr) {
        console.error('Failed to parse triage JSON:', parseErr);
      }
    }

    return res.status(200).json({ reasoning, esiScore, specialty, firstAidGuidance });
  } catch (err) {
    console.error('Gemini triage error:', err);
    return res.status(502).json({ error: 'Upstream AI triage service failed.' });
  }
}
