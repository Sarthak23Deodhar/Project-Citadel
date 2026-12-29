import React, { useState, useEffect, useRef } from 'react';
import { NeuCircleButton } from './NeuCircleButton';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import { ModalDialog } from './ModalDialog';
import { RescuePacketModal } from './RescuePacketModal';
import { runSmartTriage, getActiveEngineSummary } from '@/src/services/aiService';
import {
  getModelSpec,
  getOfflineEngineSnapshot,
  initOfflineModel,
  isOfflineEngineReady,
  sendLocalServerChat,
  sendOfflineChatMessage,
  subscribeOfflineEngine,
  type OfflineEngineSnapshot,
} from '@/src/services/offlineAiService';
import type { PatientRecord, SystemConfig, UserProfile } from '@/src/types';
import { motion, AnimatePresence } from 'motion/react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  MapPin,
  Download,
  MessageSquare,
  Send,
  AlertCircle,
  X,
  Cpu,
  Clock,
  ShieldAlert,
  Sparkles,
  Trash2,
  Activity,
  QrCode,
  HeartPulse,
} from 'lucide-react';
import { db, auth } from '@/src/lib/firebase';
import { collection, doc, getDoc, setDoc } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '@/src/lib/firestoreErrors';
import { prepareEmergencyMedia } from '@/src/lib/imageUtils';
import { showToast } from '@/src/lib/toast';
import { updateSandbox } from '@/src/lib/localDemoStore';
import { formatRelativeTime } from '@/src/lib/geo';
import { getLanguageSpec, getPreferredLanguage, subscribeLanguage, type SupportedLanguage } from '@/src/lib/firstAidManual';
import { recordSecurityEvent } from '@/src/lib/auditLog';
import Markdown from 'react-markdown';

interface CitizenViewProps {
  patients: PatientRecord[];
  systemConfig: SystemConfig;
  userProfile?: UserProfile | null;
  isSandbox?: boolean;
  onOpenAIEngine: () => void;
  onOpenToolkit?: () => void;
}

const SYMPTOM_PRESETS = [
  'Severe bleeding from limb injury',
  'Chest pain & shortness of breath',
  'Unresponsive / fainted near debris',
  'Burn injury / smoke inhalation',
  'Suspected broken arm or leg',
];

const FIRST_AID_QUICK_PROMPTS = [
  'How do I stop heavy bleeding?',
  'Step-by-step adult CPR guide',
  'First aid for burns and smoke',
  'Warning signs of shock or stroke',
];

const DEFAULT_SYSTEM_CHAT = {
  role: 'system' as const,
  content:
    'You are Citadel Edge Medical Assistant running locally on Gemma. Evaluate symptoms concisely, estimate likely ESI urgency (1-5), and give clear, numbered immediate first-aid steps. Remind the user to press SOS for life-threatening emergencies.',
};

export function CitizenView({
  patients,
  systemConfig,
  userProfile,
  isSandbox = false,
  onOpenAIEngine,
  onOpenToolkit,
}: CitizenViewProps) {
  const [sosActive, setSosActive] = useState(false);
  const [symptoms, setSymptoms] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [streamingNote, setStreamingNote] = useState('');
  const [triageResult, setTriageResult] = useState<PatientRecord | null>(null);
  const [packetRecord, setPacketRecord] = useState<PatientRecord | null>(null);
  const [preferredLang, setPreferredLang] = useState<SupportedLanguage>(() => getPreferredLanguage());
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [manualLocation, setManualLocation] = useState('');
  const [showSosConfirm, setShowSosConfirm] = useState(false);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  const [engineSnap, setEngineSnap] = useState<OfflineEngineSnapshot>(() => getOfflineEngineSnapshot());
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [chatMessages, setChatMessages] = useState<
    { role: 'user' | 'assistant' | 'system'; content: string }[]
  >(() => {
    try {
      const saved = localStorage.getItem('offlineChatMessages');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [DEFAULT_SYSTEM_CHAT];
  });
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);

  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  useEffect(() => {
    const unsub1 = subscribeOfflineEngine(setEngineSnap);
    const unsub2 = subscribeLanguage(setPreferredLang);
    return () => {
      unsub1();
      unsub2();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('offlineChatMessages', JSON.stringify(chatMessages.slice(-30)));
    } catch {
      // ignore quota errors
    }
  }, [chatMessages]);

  useEffect(() => {
    if (chatMessages.length > 1) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages]);

  // Revoke object URL when mediaPreview changes or unmounts
  useEffect(() => {
    return () => {
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    };
  }, [mediaPreview]);

  // Pre-fill default SOS message from profile
  useEffect(() => {
    if (userProfile?.sosMessage && !symptoms) {
      setSymptoms(userProfile.sosMessage);
    }
  }, [userProfile?.sosMessage]);

  useEffect(() => {
    if (sosActive && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setLocation({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
        },
        () => {
          // user can enter manual address
        },
        { enableHighAccuracy: true, timeout: 6000 }
      );
    }
  }, [sosActive]);

  const handleMediaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(file);
    setMediaPreview(URL.createObjectURL(file));
  };

  const clearMedia = () => {
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaFile(null);
    setMediaPreview(null);
  };

  const toggleVoiceDictation = () => {
    if (!speechSupported) {
      showToast({
        title: 'Voice input unsupported',
        description: 'This browser does not support Web Speech dictation.',
        tone: 'warning',
      });
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const SpeechRec =
      (window as unknown as Record<string, new () => any>).SpeechRecognition ||
      (window as unknown as Record<string, new () => any>).webkitSpeechRecognition;

    const rec = new SpeechRec();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.continuous = false;

    rec.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setSymptoms((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);

    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  const handleQuickLoadGemma = async () => {
    try {
      await initOfflineModel();
      showToast({
        title: 'Local Gemma Ready',
        description: 'Offline triage and first-aid chat are now running on your GPU.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Local Gemma could not start',
        description: err instanceof Error ? err.message : 'Open AI Engine Hub to choose a compatible model.',
        tone: 'error',
      });
    }
  };

  const confirmSos = () => {
    setShowSosConfirm(false);
    setSosActive(true);
    setTriageResult(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!symptoms.trim() || analyzing) return;

    setAnalyzing(true);
    setStreamingNote('');

    let contextSuffix = '';
    if (location) {
      contextSuffix += `\n[GPS: ${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}]`;
    } else if (manualLocation.trim()) {
      contextSuffix += `\n[Manual Location: ${manualLocation.trim()}]`;
    }

    // Attach Medical ID demographics from profile or Firestore
    let profileData = userProfile;
    if (!isSandbox && !profileData && auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'users', auth.currentUser.uid));
        if (snap.exists()) profileData = snap.data() as UserProfile;
      } catch {
        // non-blocking
      }
    }

    if (profileData) {
      if (profileData.fullName) contextSuffix += `\n[Patient: ${profileData.fullName}]`;
      if (profileData.bloodType) contextSuffix += `\n[Blood Type: ${profileData.bloodType}]`;
      if (profileData.allergies) contextSuffix += `\n[Allergies/Conditions: ${profileData.allergies}]`;
      if (profileData.phone) contextSuffix += `\n[Phone: ${profileData.phone}]`;
    }

    try {
      let preparedMedia: Awaited<ReturnType<typeof prepareEmergencyMedia>> | null = null;
      if (mediaFile) {
        preparedMedia = await prepareEmergencyMedia(mediaFile);
      }

      const result = await runSmartTriage({
        symptoms: symptoms.trim(),
        contextSuffix,
        mediaBase64: preparedMedia?.aiBase64,
        mediaMimeType: preparedMedia?.aiMimeType,
        strictness: systemConfig.triageStrictness,
        onToken: (partial) => setStreamingNote(partial),
      });

      const autoDispatched = Boolean(systemConfig.autoDispatch && result.esiScore <= 1);
      const now = Date.now();
      const recordId = `sos_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const uid = isSandbox ? 'offline_operator' : auth.currentUser?.uid || 'anonymous';
      const reporterName = profileData?.fullName || auth.currentUser?.displayName || 'Citizen';

      const record: PatientRecord = {
        id: recordId,
        symptoms: symptoms.trim(),
        esiScore: result.esiScore,
        reasoning: result.reasoning,
        specialty: result.specialty,
        firstAidGuidance: result.firstAidGuidance,
        timestamp: now,
        lastUpdatedAt: now,
        location: location
          ? { ...location, ...(manualLocation.trim() ? { address: manualLocation.trim() } : {}) }
          : undefined,
        manualAddress: manualLocation.trim() || undefined,
        status: autoDispatched ? 'Dispatched' : 'Critical',
        reporterId: uid,
        reporterName,
        assignedResponderId: autoDispatched ? 'RECON-DRONE-01' : undefined,
        assignedResponderName: autoDispatched ? 'Auto-Recon Unit (ESI-1)' : undefined,
        eta: autoDispatched ? '3 mins (Recon)' : undefined,
        mediaBase64: preparedMedia?.firestoreBase64,
        mediaMimeType: preparedMedia?.firestoreMimeType,
        engineUsed: result.engineUsed,
        modelLabel: result.modelLabel,
        triageStrictness: systemConfig.triageStrictness,
        autoDispatched,
      };

      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          patients: [record, ...prev.patients],
          broadcasts: [
            {
              id: `b_${record.id}`,
              type: `SOS: ${record.specialty || 'Medical Emergency'}`,
              message: record.symptoms,
              severity: record.esiScore <= 2 ? 'Critical' : 'High',
              timestamp: now,
              senderId: uid,
              senderName: reporterName,
              location: location || manualLocation.trim() || 'GPS Pending',
            },
            ...prev.broadcasts,
          ],
          operationLogs: [
            {
              id: `log_${now}`,
              code: `SOS-${record.esiScore}`,
              category: 'DISPATCH',
              message: `Citizen SOS logged (${record.specialty}, ESI ${record.esiScore}) via ${record.modelLabel || 'AI'}.`,
              timestamp: now,
              actor: reporterName,
            },
            ...prev.operationLogs,
          ],
        }));
      } else {
        // Strip undefined fields cleanly for Firestore
        const cleanRecord = Object.fromEntries(
          Object.entries({ ...record, userId: uid }).filter(([, v]) => v !== undefined)
        );
        try {
          await setDoc(doc(db, 'triage_records', record.id), cleanRecord);
          await setDoc(doc(collection(db, 'broadcasts'), `sos_${record.id}`), {
            type: `SOS: ${record.specialty || 'Emergency'}`,
            message: record.symptoms,
            severity: record.esiScore <= 2 ? 'Critical' : 'High',
            timestamp: now,
            senderId: uid,
            senderName: reporterName,
            location: location || manualLocation.trim() || 'Unknown GPS',
          });
        } catch (dbErr) {
          const info = handleFirestoreError(dbErr, OperationType.WRITE, `triage_records/${record.id}`);
          showToast({
            title: 'Saved locally — cloud sync pending',
            description: info.friendlyMessage,
            tone: 'warning',
          });
        }
      }

      setTriageResult(record);
      clearMedia();
      recordSecurityEvent({
        action: 'SOS_DISPATCHED',
        detail: `ESI ${record.esiScore} (${record.specialty || 'Emergency'}) triaged via ${record.modelLabel || 'Citadel AI'}.`,
        severity: record.esiScore <= 2 ? 'warning' : 'info',
        isSandbox,
      });
      showToast({
        title: `SOS Dispatched · ESI Level ${record.esiScore}`,
        description: `Analyzed via ${record.modelLabel || 'Citadel AI'}${autoDispatched ? ' · Auto-recon deployed' : ''}.`,
        tone: record.esiScore <= 2 ? 'warning' : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Triage processing error',
        description: err instanceof Error ? err.message : 'Unable to complete triage.',
        tone: 'error',
      });
    } finally {
      setAnalyzing(false);
      setStreamingNote('');
    }
  };

  const localChatAvailable = isOfflineEngineReady() || (engineSnap.localServer.enabled && engineSnap.localServerConnected);

  const sendEdgeChat = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isChatting) return;

    if (!localChatAvailable) {
      showToast({
        title: 'Local Gemma not loaded yet',
        description: 'Load Local Gemma (WebGPU) or connect Ollama in the AI Engine Hub to chat offline.',
        tone: 'info',
      });
      onOpenAIEngine();
      return;
    }

    const userTurn = [...chatMessages, { role: 'user' as const, content: trimmed }];
    setChatMessages([...userTurn, { role: 'assistant', content: '' }]);
    setChatInput('');
    setIsChatting(true);

    const updateStream = (accumulated: string) => {
      setChatMessages([...userTurn, { role: 'assistant', content: accumulated }]);
    };

    try {
      const responseText = isOfflineEngineReady()
        ? await sendOfflineChatMessage(userTurn, updateStream)
        : await sendLocalServerChat(userTurn, updateStream);

      setChatMessages([
        ...userTurn,
        { role: 'assistant', content: responseText || 'No response generated.' },
      ]);
    } catch (err) {
      setChatMessages([
        ...userTurn,
        {
          role: 'assistant',
          content: err instanceof Error ? `Local Gemma error: ${err.message}` : 'Local engine error.',
        },
      ]);
    } finally {
      setIsChatting(false);
    }
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendEdgeChat(chatInput);
  };

  const myUid = isSandbox ? 'offline_operator' : auth.currentUser?.uid;
  const myCases = patients.filter(
    (p) => p.reporterId === myUid || (p as unknown as { userId?: string }).userId === myUid
  );

  const activeEngine = getActiveEngineSummary();
  const activeGemmaSpec = getModelSpec(engineSnap.activeModelId || engineSnap.selectedModelId);

  return (
    <div className="max-w-2xl mx-auto py-2 flex flex-col gap-6">
      <AnimatePresence mode="wait">
        {!sosActive ? (
          <motion.div
            key="sos-standby"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="flex flex-col items-center text-center pt-6 pb-4"
          >
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-[11px] font-mono uppercase tracking-widest mb-8">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              Emergency Triage Ready · {activeEngine.label}
            </div>

            <NeuCircleButton
              size={220}
              className="mb-8"
              onClick={() => setShowSosConfirm(true)}
              glow="red"
              aria-label="Activate Emergency SOS"
            >
              <span className="text-5xl font-display font-extrabold tracking-tight text-white">SOS</span>
              <span className="text-[11px] font-mono uppercase tracking-[0.22em] text-white/85 mt-1">
                Tap For Help
              </span>
            </NeuCircleButton>

            <p className="text-sm text-text-muted max-w-md leading-relaxed">
              Instantly evaluates symptoms with <span className="text-text font-semibold">ESI 1–5 AI Triage</span>,
              provides life-preserving first aid, and dispatches nearby responders — online or offline.
            </p>

            {/* Quick symptom launch chips */}
            <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-lg">
              {SYMPTOM_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setSymptoms(preset);
                    setSosActive(true);
                    setTriageResult(null);
                  }}
                  className="text-xs px-3 py-1.5 rounded-full bg-surface border border-border hover:border-red-500/50 hover:text-red-500 text-text-muted transition-colors cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>

            {onOpenToolkit && (
              <div className="mt-5">
                <NeuButton variant="neu-flat" className="px-4 py-2 text-[11px]" onClick={onOpenToolkit}>
                  <HeartPulse className="w-4 h-4 text-red-500" />
                  Offline CPR Metronome, Whistle &amp; Hotlines
                </NeuButton>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="sos-form"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -14 }}
            className="space-y-5"
          >
            <NeuCard glow="red" className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-text flex items-center gap-2">
                  <ShieldAlert className="text-red-500 w-5 h-5" /> {getLanguageSpec(preferredLang).sosTitle}
                </h2>
                <span className="text-[10px] font-mono uppercase tracking-wider px-2.5 py-1 rounded-full bg-surface-inset border border-border text-text-muted">
                  Strictness: {systemConfig.triageStrictness} · {preferredLang.toUpperCase()}
                </span>
              </div>

              {location ? (
                <div className="inline-flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/25 px-3 py-1.5 rounded-lg">
                  <MapPin className="w-3.5 h-3.5" />
                  GPS Locked: {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="citizen-manual-loc" className="block text-xs text-text-muted font-mono">
                    GPS unavailable — enter address, floor, or landmark:
                  </label>
                  <input
                    id="citizen-manual-loc"
                    type="text"
                    value={manualLocation}
                    onChange={(e) => setManualLocation(e.target.value)}
                    placeholder="e.g. Building 4, 2nd floor near East Stairwell"
                    className="glass-input text-sm"
                  />
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="relative">
                  <label htmlFor="citizen-symptoms" className="sr-only">Describe symptoms or immediate danger</label>
                  <textarea
                    id="citizen-symptoms"
                    value={symptoms}
                    onChange={(e) => setSymptoms(e.target.value)}
                    placeholder={getLanguageSpec(preferredLang).sosPromptPlaceholder}
                    className="glass-input h-32 resize-none text-sm pr-12"
                    required
                    minLength={4}
                  />
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={toggleVoiceDictation}
                      aria-label={isListening ? 'Stop voice dictation' : 'Dictate symptoms by voice'}
                      title={isListening ? 'Stop listening' : 'Speak symptoms'}
                      className={`absolute bottom-3 right-3 p-2 rounded-xl border transition-all cursor-pointer ${
                        isListening
                          ? 'bg-red-600 text-white border-red-500 animate-pulse'
                          : 'bg-surface border-border text-text-muted hover:text-accent hover:border-accent/50'
                      }`}
                    >
                      {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    </button>
                  )}
                </div>

                {/* Quick preset append chips */}
                <div className="flex flex-wrap gap-1.5">
                  {SYMPTOM_PRESETS.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSymptoms((prev) => (prev ? `${prev.trim()}. ${p}` : p))}
                      className="text-[11px] px-2.5 py-1 rounded-lg bg-surface-inset border border-border text-text-muted hover:text-text hover:border-border-strong transition-colors cursor-pointer"
                    >
                      + {p}
                    </button>
                  ))}
                </div>

                {/* Media attachment with auto compression */}
                <div className="space-y-2">
                  <label
                    htmlFor="mediaUpload"
                    className="flex items-center justify-center gap-2 p-3.5 border border-dashed border-border-strong rounded-xl bg-surface-inset/50 hover:border-accent/60 transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-accent" />
                    <span className="text-xs font-medium text-text-muted">
                      Attach Injury / Scene Photo or Short Video (Auto-compressed)
                    </span>
                  </label>
                  <input
                    id="mediaUpload"
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={handleMediaChange}
                  />
                  {mediaPreview && (
                    <div className="relative w-full h-36 rounded-xl border border-border overflow-hidden bg-black/20">
                      {mediaFile?.type.startsWith('image') ? (
                        <img src={mediaPreview} alt="Attached emergency context" className="w-full h-full object-contain" />
                      ) : (
                        <video src={mediaPreview} className="w-full h-full object-contain" controls />
                      )}
                      <button
                        type="button"
                        onClick={clearMedia}
                        aria-label="Remove attachment"
                        className="absolute top-2 right-2 bg-surface/90 text-text p-1.5 rounded-full border border-border hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {analyzing && streamingNote && (
                  <div className="p-3 rounded-xl bg-surface-inset border border-accent/30 text-xs font-mono text-text-muted max-h-24 overflow-y-auto">
                    <span className="text-accent font-bold">Live Edge Reasoning: </span>
                    {streamingNote}
                  </div>
                )}

                <div className="flex gap-3">
                  <NeuButton
                    variant="neu-flat"
                    className="flex-1"
                    onClick={() => {
                      setSosActive(false);
                      clearMedia();
                    }}
                  >
                    Cancel
                  </NeuButton>
                  <NeuButton type="submit" variant="danger" className="flex-1" disabled={analyzing}>
                    {analyzing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Evaluating...
                      </>
                    ) : (
                      'Dispatch SOS & Triage'
                    )}
                  </NeuButton>
                </div>
              </form>
            </NeuCard>

            {triageResult && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
                <NeuCard glow={triageResult.esiScore <= 2 ? 'red' : 'accent'} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-xs uppercase tracking-wider">
                      <CheckCircle2 className="w-4 h-4" /> Emergency Dispatched
                    </div>
                    <div className="flex items-center gap-2">
                      <NeuButton
                        variant="neu-flat"
                        className="px-2.5 py-1 text-[10px]"
                        onClick={() => setPacketRecord(triageResult)}
                      >
                        <QrCode className="w-3.5 h-3.5 text-accent" /> QR / 2G SMS Packet
                      </NeuButton>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-full bg-accent/12 text-accent border border-accent/30">
                        <Sparkles className="w-3 h-3" />
                        {triageResult.modelLabel || 'Citadel AI'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-surface-inset border border-border">
                      <span className="block text-[10px] font-mono uppercase text-text-muted">Priority</span>
                      <span
                        className={`text-lg font-display font-extrabold ${
                          triageResult.esiScore <= 2 ? 'text-red-500' : 'text-accent'
                        }`}
                      >
                        ESI Level {triageResult.esiScore}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-surface-inset border border-border">
                      <span className="block text-[10px] font-mono uppercase text-text-muted">Specialty</span>
                      <span className="text-sm font-bold text-text">{triageResult.specialty}</span>
                    </div>
                    <div className="p-3 rounded-xl bg-surface-inset border border-border col-span-2 sm:col-span-1">
                      <span className="block text-[10px] font-mono uppercase text-text-muted">Status</span>
                      <span className="text-sm font-bold text-amber-600 dark:text-amber-400">
                        {triageResult.autoDispatched ? 'Auto-Recon En Route' : 'Awaiting Responder'}
                      </span>
                    </div>
                  </div>

                  <details className="group rounded-xl border border-border bg-surface-inset/60 overflow-hidden" open>
                    <summary className="px-3.5 py-2.5 text-xs font-bold text-text cursor-pointer select-none flex items-center gap-2 hover:bg-surface-inset">
                      <AlertCircle className="w-4 h-4 text-accent" /> AI Clinical Reasoning
                    </summary>
                    <div className="px-3.5 pb-3.5 pt-1 text-sm text-text-muted leading-relaxed">
                      {triageResult.reasoning}
                    </div>
                  </details>

                  {/* Immediate First Aid */}
                  <div className="pt-2 border-t border-border">
                    <h3 className="text-sm font-display font-bold text-text mb-3">
                      Immediate First-Aid Steps
                    </h3>
                    <ol className="space-y-2.5">
                      {(triageResult.firstAidGuidance && triageResult.firstAidGuidance.length > 0
                        ? triageResult.firstAidGuidance
                        : [
                            'Move to a safe sheltered spot away from falling debris or hazards.',
                            'Keep breathing passages clear and apply firm direct pressure to bleeding.',
                            'Stay on the line and monitor alertness until responders arrive.',
                          ]
                      ).map((step, idx) => (
                        <li
                          key={idx}
                          className="flex gap-3 items-start text-sm text-text bg-surface-inset/50 border border-border rounded-xl p-3"
                        >
                          <span className="font-mono text-xs font-bold text-accent bg-accent/12 px-2 py-0.5 rounded-md shrink-0">
                            0{idx + 1}
                          </span>
                          <span className="leading-relaxed">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </NeuCard>
              </motion.div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Citizen's Live Submitted SOS Tracker */}
      {myCases.length > 0 && (
        <NeuCard className="space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h2 className="text-sm font-display font-bold text-text flex items-center gap-2">
              <Activity className="w-4 h-4 text-accent" /> My Active Dispatches ({myCases.length})
            </h2>
            <span className="text-[10px] font-mono uppercase text-text-muted">Live Updates</span>
          </div>
          <div className="space-y-2.5">
            {myCases.slice(0, 3).map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-surface-inset/60 border border-border flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-red-500">ESI {item.esiScore}</span>
                    <span className="text-xs font-semibold text-text truncate">{item.specialty}</span>
                    <span className="text-[10px] font-mono text-text-muted flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {formatRelativeTime(item.timestamp)}
                    </span>
                  </div>
                  <p className="text-xs text-text-muted truncate mt-0.5">{item.symptoms}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPacketRecord(item)}
                    title="Export Signed Offline QR / 2G SMS Packet"
                    aria-label="Export signed offline rescue packet"
                    className="p-1.5 rounded-lg bg-surface border border-border text-text-muted hover:text-accent hover:border-accent/50 transition-colors cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                  </button>
                  {item.eta && (
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                      ETA {item.eta}
                    </span>
                  )}
                  <span
                    className={`text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border ${
                      item.status === 'Resolved'
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                        : item.status === 'En Route'
                          ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 border-blue-500/30'
                          : item.status === 'Dispatched'
                            ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/30'
                            : 'bg-red-500/12 text-red-600 dark:text-red-400 border-red-500/30'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </NeuCard>
      )}

      {/* Local Gemma Edge AI Status & Quick Loader */}
      <NeuCard className="relative overflow-hidden space-y-3">
        {engineSnap.status === 'loading' && (
          <div className="absolute top-0 left-0 right-0 h-1 bg-surface-inset">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${Math.max(3, Math.min(100, engineSnap.progress * 100))}%` }}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2.5 rounded-xl border ${
                localChatAvailable
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                  : 'bg-accent/12 text-accent border-accent/30'
              }`}
            >
              {localChatAvailable ? <CheckCircle2 className="w-5 h-5" /> : <Cpu className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-display font-bold text-text">Local Gemma Edge AI</h2>
                <span
                  className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                    localChatAvailable
                      ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 font-bold'
                      : 'bg-surface-inset text-text-muted border-border'
                  }`}
                >
                  {isOfflineEngineReady()
                    ? activeGemmaSpec?.label || 'WebGPU Ready'
                    : engineSnap.localServerConnected
                      ? engineSnap.localServer.model
                      : engineSnap.status === 'loading'
                        ? `Loading ${Math.round(engineSnap.progress * 100)}%`
                        : 'Standby'}
                </span>
              </div>
              <p className="text-xs text-text-muted mt-0.5 truncate max-w-md">
                {engineSnap.status === 'loading'
                  ? engineSnap.progressText || 'Initializing WebGPU weights...'
                  : localChatAvailable
                    ? 'On-device private inference active — works with zero cellular or Wi-Fi signal.'
                    : `Ready to load ${activeGemmaSpec?.label || 'Gemma 3 1B'} (${activeGemmaSpec?.badge || '0.7 GB'}) or connect local Ollama.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!localChatAvailable && engineSnap.status !== 'loading' && (
              <NeuButton variant="primary" className="px-3 py-2 text-[11px]" onClick={handleQuickLoadGemma}>
                <Download className="w-3.5 h-3.5" /> Load Gemma
              </NeuButton>
            )}
            <NeuButton variant="neu-flat" className="px-3 py-2 text-[11px]" onClick={onOpenAIEngine}>
              Configure
            </NeuButton>
          </div>
        </div>
      </NeuCard>

      {/* Local Gemma Offline First-Aid Chat */}
      <NeuCard glow={localChatAvailable ? 'accent' : 'none'} className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="text-accent w-5 h-5" />
            <div>
              <h2 className="text-sm font-display font-bold text-text">Offline First-Aid Gemma Assistant</h2>
              <p className="text-[11px] text-text-muted">Streaming local guidance saved offline on your device</p>
            </div>
          </div>
          {chatMessages.length > 1 && (
            <button
              type="button"
              onClick={() => setChatMessages([DEFAULT_SYSTEM_CHAT])}
              className="text-xs text-text-muted hover:text-red-500 inline-flex items-center gap-1 cursor-pointer"
              title="Clear local chat history"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FIRST_AID_QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => sendEdgeChat(q)}
              disabled={isChatting}
              className="text-[11px] px-2.5 py-1 rounded-full bg-surface-inset border border-border hover:border-accent/50 hover:text-accent text-text-muted transition-colors cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        <div className="max-h-72 overflow-y-auto space-y-3 p-3 bg-surface-inset/50 rounded-xl border border-border">
          {chatMessages.filter((m) => m.role !== 'system').length === 0 ? (
            <p className="text-xs text-text-muted text-center py-6">
              {localChatAvailable
                ? 'Local Gemma is loaded. Ask any first-aid or emergency triage question.'
                : 'Load Local Gemma above (or connect Ollama) to start private offline first-aid chat.'}
            </p>
          ) : (
            chatMessages
              .filter((m) => m.role !== 'system')
              .map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[86%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-accent text-accent-fg rounded-br-sm font-medium'
                        : 'bg-surface border border-border text-text rounded-bl-sm prose prose-sm dark:prose-invert max-w-none prose-p:my-1 prose-ul:my-1 prose-ol:my-1'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      msg.content
                    ) : msg.content ? (
                      <Markdown>{msg.content}</Markdown>
                    ) : (
                      <Loader2 className="w-4 h-4 animate-spin text-accent" />
                    )}
                  </div>
                </div>
              ))
          )}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleChatSubmit} className="flex gap-2">
          <label htmlFor="offline-chat-input" className="sr-only">
            Ask Local Gemma about first aid or symptoms
          </label>
          <input
            id="offline-chat-input"
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={
              localChatAvailable
                ? 'Ask Local Gemma about symptoms or first aid...'
                : 'Load Local Gemma to enable offline chat...'
            }
            className="flex-1 glass-input text-sm"
            disabled={isChatting}
          />
          <NeuButton
            type="submit"
            variant="primary"
            disabled={isChatting || !chatInput.trim()}
            className="px-4"
            aria-label="Send message to Local Gemma"
          >
            {isChatting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </NeuButton>
        </form>
      </NeuCard>

      {/* Native <dialog> SOS Confirmation (autofocus on Cancel per Modern Web Guidance) */}
      <ModalDialog
        open={showSosConfirm}
        onClose={() => setShowSosConfirm(false)}
        title="Activate Emergency SOS?"
        subtitle="Acquires GPS & opens AI Triage"
        icon={<AlertCircle className="w-6 h-6 text-red-500" />}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-5">
          <p className="text-sm text-text-muted leading-relaxed">
            Proceeding will capture your location and open immediate emergency symptom triage to alert medical responders and NGOs.
          </p>
          <div className="flex gap-3">
            <NeuButton
              variant="neu-flat"
              className="flex-1"
              autoFocus
              onClick={() => setShowSosConfirm(false)}
            >
              Cancel
            </NeuButton>
            <NeuButton variant="danger" className="flex-1" onClick={confirmSos}>
              Confirm SOS
            </NeuButton>
          </div>
        </div>
      </ModalDialog>

      <RescuePacketModal
        open={Boolean(packetRecord)}
        onClose={() => setPacketRecord(null)}
        record={packetRecord}
        profile={userProfile}
      />
    </div>
  );
}
