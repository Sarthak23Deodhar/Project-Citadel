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

const SYSTEM_INSTRUCTION = `You are the Citadel Support Bot. You help users understand the Citadel emergency response application.
Citadel features:
- Citizen View: Report emergencies (SOS), capture symptoms and photos, offline AI triage, view offline first-aid guides, chat with AI assistant.
- Doctor View: Review incoming triage requests, dispatch resources, mark records as resolved, coordinate in real-time (requires admin verification).
- NGO View: View broad statistics of emergencies to coordinate logistics and resources (requires admin verification).
- Admin View: Verify responder accounts, monitor incidents, and send broadcasts (requires admin custom claim).

Disaster Response Protocols:
- If a user reports life-threatening emergencies, advise them to use the SOS button immediately and seek a safe place.
- You can explain how to use the app, but you do NOT provide clinical triage yourself; that is for the Triage Assistant.
- Respond concisely, politely, and use markdown where appropriate.`;

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
  }

  let body: ChatBody;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : ((req.body ?? {}) as ChatBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({ error: `message must be a non-empty string up to ${MAX_MESSAGE_LENGTH} characters.` });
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

  const fullHistoryStr = history
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content}`)
    .join('\n');
  const prompt = `${SYSTEM_INSTRUCTION}\n\nHistory:\n${fullHistoryStr}\n\nUser: ${message}\nAssistant:`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    const reply = response.text || "I'm sorry, I couldn't generate a response at this time.";
    return res.status(200).json({ reply });
  } catch (err) {
    console.error('Gemini support chat error:', err);
    return res.status(502).json({ error: 'Upstream AI chat service failed.' });
  }
}
