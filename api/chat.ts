import { GoogleGenAI } from '@google/genai';
import { checkRateLimit, parseJsonBody, type ApiRequest, type ApiResponse } from './_shared';

interface ChatMessage {
  role: 'user' | 'model';
  content: string;
}

interface ChatBody {
  message?: unknown;
  history?: unknown;
}

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_ITEMS = 20;
const CHAT_MODEL = 'gemini-helium';

const SYSTEM_INSTRUCTION = `You are the Citadel Support Assistant inside Project Citadel, an offline-first disaster response and crisis coordination platform.
Citadel features:
- Citizen View: Submit SOS emergencies, attach photos/video, dictate symptoms via voice, run Local Gemma offline AI triage & chat, and track responder arrival.
- Doctor View: Review incoming triage requests, inspect clinical reasoning and media, assign responders, share live GPS/OSRM routes, and generate SBAR handovers (requires admin verification).
- NGO View: Manage relief supplies (Blood, Oxygen, Rations), export 1KB Satellite Failover packets & CSV/GeoJSON reports, manage supply depots/safe zones, and issue broadcasts (requires admin verification).
- Admin View: Verify responder accounts, monitor critical incidents, configure AI triage strictness and auto-dispatch, and send global broadcasts (requires admin custom claim).

Disaster Response Protocols:
- If a user reports a life-threatening emergency, immediately instruct them to press the SOS button and move to safety.
- Explain app workflows clearly and concisely using markdown.`;

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rate = checkRateLimit(req, 'chat', 40, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many chat requests. Please wait a moment.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
  }

  const body = parseJsonBody<ChatBody>(req.body);
  if (!body) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      error: `message must be a non-empty string up to ${MAX_MESSAGE_LENGTH} characters.`,
    });
  }

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history: ChatMessage[] = rawHistory
    .slice(-MAX_HISTORY_ITEMS)
    .filter(
      (item): item is ChatMessage =>
        typeof item === 'object' &&
        item !== null &&
        (item.role === 'user' || item.role === 'model') &&
        typeof item.content === 'string'
    )
    .map((item) => ({
      role: item.role,
      content: item.content.slice(0, MAX_MESSAGE_LENGTH),
    }));

  const steps: Array<
    | { type: 'user_input'; content: Array<{ type: 'text'; text: string }> }
    | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> }
  > = [
    ...history.map((h) => ({
      type: (h.role === 'user' ? 'user_input' : 'model_output') as 'user_input' | 'model_output',
      content: [{ type: 'text' as const, text: h.content }],
    })),
    {
      type: 'user_input',
      content: [{ type: 'text', text: message }],
    },
  ];

  try {
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model: CHAT_MODEL,
      system_instruction: SYSTEM_INSTRUCTION,
      input: steps,
      store: false,
    });

    const reply = interaction.output_text || "I'm sorry, I couldn't generate a response at this time.";
    return res.status(200).json({ reply, modelLabel: 'Gemini Helium' });
  } catch (err) {
    console.error('Gemini support chat error:', err);
    return res.status(502).json({ error: 'Upstream AI chat service failed.' });
  }
}
