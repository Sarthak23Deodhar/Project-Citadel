import type {
  AIEngineSource,
  AIProviderPreference,
  PatientRecord,
  TriageStrictness,
} from '../types';
import { auth, getOptionalAppCheckToken } from '../lib/firebase';
import { getLanguageSpec, getPreferredLanguage } from '../lib/firstAidManual';
import {
  evaluateProtocolTriage,
  type TriageResult,
} from './protocolTriage';
import {
  generateLocalHandoverBrief,
  getModelSpec,
  getOfflineEngineSnapshot,
  isOfflineEngineReady,
  processLocalServerTriage,
  processOfflineTriage,
  sendLocalServerChat,
  sendOfflineChatMessage,
} from './offlineAiService';

export type { TriageResult };

const STORAGE_AI_PREF = 'citadel_ai_provider_pref';

function loadPreference(): AIProviderPreference {
  try {
    const saved = localStorage.getItem(STORAGE_AI_PREF) as AIProviderPreference | null;
    if (saved && ['auto', 'local-webgpu', 'local-server', 'cloud'].includes(saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'auto';
}

let currentPreference: AIProviderPreference = loadPreference();
const prefListeners = new Set<(pref: AIProviderPreference) => void>();

export function getAIProviderPreference(): AIProviderPreference {
  return currentPreference;
}

export function setAIProviderPreference(pref: AIProviderPreference) {
  currentPreference = pref;
  try {
    localStorage.setItem(STORAGE_AI_PREF, pref);
  } catch {
    // ignore
  }
  prefListeners.forEach((fn) => fn(pref));
}

export function subscribeAIProviderPreference(listener: (pref: AIProviderPreference) => void): () => void {
  prefListeners.add(listener);
  listener(currentPreference);
  return () => prefListeners.delete(listener);
}

export function getActiveEngineSummary(): {
  source: AIEngineSource;
  label: string;
  isLocal: boolean;
} {
  const snap = getOfflineEngineSnapshot();
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  if (currentPreference === 'local-webgpu') {
    if (isOfflineEngineReady()) {
      const spec = getModelSpec(snap.activeModelId);
      return { source: 'local-gemma-webgpu', label: spec?.label || 'Local Gemma', isLocal: true };
    }
    return { source: 'offline-protocol', label: 'Gemma Not Loaded', isLocal: true };
  }

  if (currentPreference === 'local-server') {
    if (snap.localServerConnected) {
      return { source: 'local-gemma-server', label: snap.localServer.model, isLocal: true };
    }
    return { source: 'offline-protocol', label: 'Local Server Offline', isLocal: true };
  }

  if (currentPreference === 'cloud') {
    return online
      ? { source: 'cloud-gemini', label: 'Cloud Gemini', isLocal: false }
      : { source: 'offline-protocol', label: 'Offline Protocol', isLocal: true };
  }

  // Auto mode: prefer loaded Local Gemma or connected Local Server for offline-first resilience,
  // or Cloud Gemini when online without a loaded local engine
  if (!online) {
    if (isOfflineEngineReady()) {
      const spec = getModelSpec(snap.activeModelId);
      return { source: 'local-gemma-webgpu', label: `${spec?.label || 'Gemma'} · Offline`, isLocal: true };
    }
    if (snap.localServer.enabled && snap.localServerConnected) {
      return { source: 'local-gemma-server', label: snap.localServer.model, isLocal: true };
    }
    return { source: 'offline-protocol', label: 'Offline Protocol', isLocal: true };
  }

  if (isOfflineEngineReady()) {
    const spec = getModelSpec(snap.activeModelId);
    return { source: 'local-gemma-webgpu', label: `${spec?.label || 'Local Gemma'}`, isLocal: true };
  }

  if (snap.localServer.enabled && snap.localServerConnected) {
    return { source: 'local-gemma-server', label: snap.localServer.model, isLocal: true };
  }

  return { source: 'cloud-gemini', label: 'Auto · Gemini / Edge', isLocal: false };
}

async function getOptionalAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // gracefully omit token if offline / unavailable
  }
  try {
    const appCheckToken = await getOptionalAppCheckToken();
    if (appCheckToken) {
      headers['X-Firebase-AppCheck'] = appCheckToken;
    }
  } catch {
    // gracefully omit App Check token if offline / unavailable
  }
  return headers;
}

export async function processTriage(
  symptoms: string,
  mediaBase64?: string,
  mediaMimeType?: string,
  strictness: TriageStrictness = 'Standard'
): Promise<TriageResult> {
  const headers = await getOptionalAuthHeaders();
  const language = getPreferredLanguage();
  const response = await fetch('/api/triage', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      symptoms,
      strictness,
      language,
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
      // ignore non-JSON body
    }
    throw new Error(message);
  }

  const data = (await response.json()) as TriageResult;
  return {
    ...data,
    engineUsed: 'cloud-gemini',
    modelLabel: data.modelLabel || 'Gemini 4 Neon',
  };
}

/**
 * Orchestrates triage across Local Gemma (WebGPU), Local Gemma Server (Ollama/LM Studio),
 * Cloud Gemini (/api/triage), and the deterministic Offline ESI Protocol fallback.
 * Never leaves a citizen stranded without triage guidance.
 */
export async function runSmartTriage(options: {
  symptoms: string;
  contextSuffix?: string;
  mediaBase64?: string;
  mediaMimeType?: string;
  strictness?: TriageStrictness;
  onToken?: (partial: string) => void;
}): Promise<TriageResult> {
  const { symptoms, contextSuffix = '', mediaBase64, mediaMimeType, strictness = 'Standard', onToken } = options;
  const fullPromptInput = `${symptoms}${contextSuffix}`;
  const snap = getOfflineEngineSnapshot();
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const tryWebGPU = async (): Promise<TriageResult | null> => {
    if (!isOfflineEngineReady()) return null;
    try {
      return await processOfflineTriage(fullPromptInput, { strictness, onToken });
    } catch (err) {
      console.warn('[Citadel AI] Local Gemma WebGPU triage failed:', err);
      return null;
    }
  };

  const tryLocalServer = async (): Promise<TriageResult | null> => {
    if (!snap.localServer.enabled) return null;
    try {
      return await processLocalServerTriage(fullPromptInput, {
        strictness,
        mediaBase64,
        mediaMimeType,
        onToken,
      });
    } catch (err) {
      console.warn('[Citadel AI] Local Gemma server triage failed:', err);
      return null;
    }
  };

  const tryCloud = async (): Promise<TriageResult | null> => {
    if (!online) return null;
    try {
      return await processTriage(fullPromptInput, mediaBase64, mediaMimeType, strictness);
    } catch (err) {
      console.warn('[Citadel AI] Cloud Gemini triage failed, falling back:', err);
      return null;
    }
  };

  let result: TriageResult | null = null;

  if (currentPreference === 'local-webgpu') {
    result = (await tryWebGPU()) || (await tryLocalServer());
  } else if (currentPreference === 'local-server') {
    result = (await tryLocalServer()) || (await tryWebGPU());
  } else if (currentPreference === 'cloud') {
    result = (await tryCloud()) || (await tryLocalServer()) || (await tryWebGPU());
  } else {
    // Auto: if media is attached and online, prefer multimodal Cloud or Local Server;
    // otherwise prefer loaded Local Gemma for instant private edge inference!
    if (mediaBase64 && online) {
      result = (await tryCloud()) || (await tryLocalServer()) || (await tryWebGPU());
    } else if (isOfflineEngineReady()) {
      result = (await tryWebGPU()) || (await tryCloud()) || (await tryLocalServer());
    } else if (snap.localServer.enabled && snap.localServerConnected) {
      result = (await tryLocalServer()) || (await tryCloud());
    } else {
      result = (await tryCloud()) || (await tryLocalServer()) || (await tryWebGPU());
    }
  }

  return result || evaluateProtocolTriage(symptoms, strictness);
}

const SUPPORT_SYSTEM_PROMPT = `You are Citadel Support AI inside Project Citadel, an offline-first disaster response & crisis coordination platform.
Help users understand:
- Citizen View: Submit SOS emergencies, attach photos/video, voice dictate symptoms, receive ESI 1-5 triage & first-aid steps, and run Local Gemma completely offline.
- Doctor View: Live triage feed, tactical map, patient clinical review, responder dispatch, live GPS/OSRM routing, and SBAR handover briefs.
- NGO View: Real-time relief inventory (Blood, Oxygen, Rations), 1KB Satellite Failover packet export, map depots/safe zones, CSV/GeoJSON incident exports, and emergency broadcasts.
- Command Admin: Responder verification, global broadcasts, AI strictness tuning, and auto-dispatch settings.
If the user describes a life-threatening emergency, immediately urge them to press the SOS button and seek safety. Keep responses clear, calm, and concise in markdown.`;

export interface SupportChatReply {
  reply: string;
  engineUsed: AIEngineSource;
  modelLabel: string;
}

export async function processSupportChat(
  message: string,
  history: { role: 'user' | 'model'; content: string }[] = [],
  onToken?: (accumulated: string) => void
): Promise<SupportChatReply> {
  const snap = getOfflineEngineSnapshot();
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const langDirective = getLanguageSpec(getPreferredLanguage()).aiDirective;
  const toOpenAIMessages = () => [
    { role: 'system' as const, content: `${SUPPORT_SYSTEM_PROMPT}\n${langDirective}` },
    ...history.slice(-10).map((h) => ({
      role: (h.role === 'model' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: h.content,
    })),
    { role: 'user' as const, content: message },
  ];

  const tryWebGPU = async (): Promise<SupportChatReply | null> => {
    if (!isOfflineEngineReady()) return null;
    try {
      const reply = await sendOfflineChatMessage(toOpenAIMessages(), onToken);
      const spec = getModelSpec(snap.activeModelId);
      return {
        reply: reply || 'Local Gemma returned an empty response.',
        engineUsed: 'local-gemma-webgpu',
        modelLabel: spec?.label || 'Local Gemma',
      };
    } catch (err) {
      console.warn('[Citadel Chat] WebGPU Gemma failed:', err);
      return null;
    }
  };

  const tryLocalServer = async (): Promise<SupportChatReply | null> => {
    if (!snap.localServer.enabled) return null;
    try {
      const reply = await sendLocalServerChat(toOpenAIMessages(), onToken);
      return {
        reply: reply || 'Local Gemma server returned an empty response.',
        engineUsed: 'local-gemma-server',
        modelLabel: snap.localServer.model,
      };
    } catch (err) {
      console.warn('[Citadel Chat] Local Gemma server failed:', err);
      return null;
    }
  };

  const tryCloud = async (): Promise<SupportChatReply | null> => {
    if (!online) return null;
    try {
      const headers = await getOptionalAuthHeaders();
      const language = getPreferredLanguage();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message, history, language }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { reply?: string; modelLabel?: string };
      if (!data.reply) throw new Error('Empty reply');
      return {
        reply: data.reply,
        engineUsed: 'cloud-gemini',
        modelLabel: data.modelLabel || 'Gemini Helium',
      };
    } catch (err) {
      console.warn('[Citadel Chat] Cloud chat failed:', err);
      return null;
    }
  };

  let res: SupportChatReply | null = null;
  if (currentPreference === 'local-webgpu') {
    res = (await tryWebGPU()) || (await tryLocalServer());
  } else if (currentPreference === 'local-server') {
    res = (await tryLocalServer()) || (await tryWebGPU());
  } else if (currentPreference === 'cloud') {
    res = (await tryCloud()) || (await tryLocalServer()) || (await tryWebGPU());
  } else {
    if (isOfflineEngineReady()) {
      res = (await tryWebGPU()) || (await tryCloud()) || (await tryLocalServer());
    } else if (snap.localServer.enabled && snap.localServerConnected) {
      res = (await tryLocalServer()) || (await tryCloud());
    } else {
      res = (await tryCloud()) || (await tryLocalServer()) || (await tryWebGPU());
    }
  }

  if (res) return res;

  // Helpful offline built-in response when neither Cloud nor Local Gemma is active
  return {
    reply: buildOfflineHelpFallback(message),
    engineUsed: 'offline-protocol',
    modelLabel: 'Built-In Guide',
  };
}

function buildOfflineHelpFallback(query: string): string {
  const q = query.toLowerCase();
  if (/(sos|bleed|breath|pain|hurt|emergency|help|accident|fire)/.test(q)) {
    return `**Emergency Guidance (Offline Mode)**\n\n- Press the **SOS** button immediately to trigger ESI triage and alert nearby responders.\n- Open the **AI Engine** pill in the top bar to load **Local Gemma (WebGPU)** for full offline clinical Q&A.\n- Stay clear of hazards, apply firm pressure to bleeding, and keep airways clear.`;
  }
  if (/(gemma|offline|local|ollama|model|ai)/.test(q)) {
    return `**Running Local Gemma Offline**\n\n1. Click the **AI Engine** pill in the top navigation bar.\n2. Choose **Gemma 3 1B** (0.7 GB, fastest) or **Gemma 4 E2B** (3.4 GB, highest accuracy) and click **Load into Browser**.\n3. Or switch to **Local Server** to connect your local **Ollama** (\`http://localhost:11434/v1\`) or **LM Studio** Gemma model!`;
  }
  return `**Citadel Offline Help**\n\nCloud AI is currently unreachable and Local Gemma is not loaded yet. You can:\n- Press **SOS** in Citizen view for instant rule-based ESI triage even without internet.\n- Click the **AI Engine** pill in the header to load **Local Gemma** in-browser or connect a local Ollama/LM Studio server.`;
}

export async function generateClinicalHandover(
  patient: PatientRecord,
  onToken?: (text: string) => void
): Promise<{ brief: string; engineUsed: AIEngineSource; modelLabel: string }> {
  const snap = getOfflineEngineSnapshot();
  if (isOfflineEngineReady()) {
    const brief = await generateLocalHandoverBrief(patient, onToken);
    const spec = getModelSpec(snap.activeModelId);
    return {
      brief,
      engineUsed: 'local-gemma-webgpu',
      modelLabel: spec?.label || 'Local Gemma',
    };
  }
  if (snap.localServer.enabled && snap.localServerConnected) {
    const brief = await generateLocalHandoverBrief(patient, onToken);
    return {
      brief,
      engineUsed: 'local-gemma-server',
      modelLabel: snap.localServer.model,
    };
  }

  // Cloud fallback via /api/chat
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    const prompt = `Generate a concise SBAR handover brief (Situation, Background, Assessment, Recommendation) under 150 words for emergency responders:\nCase #${patient.id.slice(0, 8)} | ESI ${patient.esiScore} | Specialty: ${patient.specialty || 'Emergency'} | Status: ${patient.status}\nSymptoms: ${patient.symptoms}\nClinical Reasoning: ${patient.reasoning}`;
    const chatRes = await processSupportChat(prompt, []);
    if (chatRes.engineUsed !== 'offline-protocol') {
      return {
        brief: chatRes.reply,
        engineUsed: chatRes.engineUsed,
        modelLabel: chatRes.modelLabel,
      };
    }
  }

  // Deterministic SBAR handover fallback
  const locStr = patient.location
    ? `${patient.location.lat.toFixed(4)}, ${patient.location.lng.toFixed(4)}`
    : patient.manualAddress || 'Location pending';
  return {
    brief: [
      `### SBAR Handover — Case #${patient.id.slice(0, 8)}`,
      `- **Situation:** ESI Level ${patient.esiScore} (${patient.specialty || 'General'}) — Status: **${patient.status}**.`,
      `- **Background:** Reported at ${new Date(patient.timestamp).toLocaleTimeString()} from ${locStr}. Narrative: ${patient.symptoms.slice(0, 220)}`,
      `- **Assessment:** ${patient.reasoning.slice(0, 240)}`,
      `- **Recommendation:** ${
        patient.firstAidGuidance?.length
          ? patient.firstAidGuidance.join(' ')
          : 'Maintain airway/circulation monitoring and prepare immediate stabilization upon arrival.'
      }`,
    ].join('\n'),
    engineUsed: 'offline-protocol',
    modelLabel: 'SBAR Protocol Template',
  };
}
