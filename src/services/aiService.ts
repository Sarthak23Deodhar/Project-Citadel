export interface TriageResult {
  reasoning: string;
  esiScore: number;
  specialty?: string;
  firstAidGuidance?: string[];
}

export async function processTriage(
  symptoms: string,
  mediaBase64?: string,
  mediaMimeType?: string
): Promise<TriageResult> {
  const response = await fetch('/api/triage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      symptoms,
      ...(mediaBase64 && mediaMimeType ? { mediaBase64, mediaMimeType } : {}),
    }),
  });

  if (!response.ok) {
    let message = `Triage request failed (${response.status}).`;
    try {
      const errBody = await response.json();
      if (errBody && typeof errBody.error === 'string') {
        message = errBody.error;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await response.json()) as TriageResult;
}

export async function processSupportChat(
  message: string,
  history: { role: 'user' | 'model'; content: string }[] = []
): Promise<string> {
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history }),
    });

    if (!response.ok) {
      throw new Error(`Support chat request failed (${response.status}).`);
    }

    const data = (await response.json()) as { reply?: string };
    return data.reply || "I'm sorry, I couldn't generate a response at this time.";
  } catch (error) {
    console.error('Support Chat Error:', error);
    return "I'm experiencing connectivity issues right now. If it's an emergency, please use the SOS button.";
  }
}
