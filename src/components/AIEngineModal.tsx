import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Power,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { NeuButton } from './NeuButton';
import type { AIProviderPreference } from '@/src/types';
import {
  clearGemmaModelCache,
  detectWebGPUCapabilities,
  getOfflineEngineSnapshot,
  initOfflineModel,
  LOCAL_GEMMA_MODELS,
  probeLocalGemmaServer,
  refreshCachedModels,
  setSelectedGemmaModel,
  subscribeOfflineEngine,
  unloadOfflineModel,
  updateLocalServerConfig,
  type OfflineEngineSnapshot,
} from '@/src/services/offlineAiService';
import {
  getAIProviderPreference,
  setAIProviderPreference,
  subscribeAIProviderPreference,
} from '@/src/services/aiService';
import { showToast } from '@/src/lib/toast';

interface AIEngineModalProps {
  open: boolean;
  onClose: () => void;
}

const ROUTING_MODES: {
  id: AIProviderPreference;
  label: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'auto',
    label: 'Hybrid Auto',
    desc: 'Uses loaded Local Gemma first, falls back to Cloud Gemini & Offline Protocol.',
    icon: <Sparkles className="w-4 h-4" />,
  },
  {
    id: 'local-webgpu',
    label: 'Local Gemma (Browser)',
    desc: '100% private in-browser WebGPU inference. Works completely offline.',
    icon: <Cpu className="w-4 h-4" />,
  },
  {
    id: 'local-server',
    label: 'Local Gemma Server',
    desc: 'Connect to local Ollama / LM Studio running Gemma 3, Gemma 4, or MedGemma.',
    icon: <Server className="w-4 h-4" />,
  },
  {
    id: 'cloud',
    label: 'Cloud Gemini',
    desc: 'Server-proxied Gemini 4 Neon & Helium with automatic local fallback.',
    icon: <Cloud className="w-4 h-4" />,
  },
];

export function AIEngineModal({ open, onClose }: AIEngineModalProps) {
  const [snap, setSnap] = useState<OfflineEngineSnapshot>(() => getOfflineEngineSnapshot());
  const [pref, setPref] = useState<AIProviderPreference>(() => getAIProviderPreference());
  const [probingServer, setProbingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clearingId, setClearingId] = useState<string | null>(null);

  useEffect(() => {
    const unsub1 = subscribeOfflineEngine(setSnap);
    const unsub2 = subscribeAIProviderPreference(setPref);
    return () => {
      unsub1();
      unsub2();
    };
  }, []);

  useEffect(() => {
    if (open) {
      detectWebGPUCapabilities();
      refreshCachedModels();
    }
  }, [open]);

  const handleLoadModel = async (modelId: string) => {
    try {
      await initOfflineModel(undefined, modelId);
      showToast({
        title: 'Local Gemma Loaded',
        description: 'In-browser WebGPU inference is active for triage and offline chat.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Could not load Local Gemma',
        description: err instanceof Error ? err.message : 'WebGPU initialization failed.',
        tone: 'error',
      });
    }
  };

  const handleUnload = async () => {
    await unloadOfflineModel();
    showToast({ title: 'Local Gemma Unloaded', description: 'GPU memory released.', tone: 'info' });
  };

  const handleClearCache = async (modelId: string) => {
    setClearingId(modelId);
    try {
      await clearGemmaModelCache(modelId);
      showToast({ title: 'Model Cache Cleared', description: `Removed cached weights for ${modelId}.`, tone: 'info' });
    } catch {
      showToast({ title: 'Cache Clear Failed', tone: 'error' });
    } finally {
      setClearingId(null);
    }
  };

  const handleProbeServer = async () => {
    setProbingServer(true);
    setServerError(null);
    const result = await probeLocalGemmaServer(snap.localServer.endpoint);
    setProbingServer(false);
    if (result.connected) {
      showToast({
        title: 'Local Gemma Server Connected',
        description: `Detected ${result.models.length} local model(s).`,
        tone: 'success',
      });
    } else {
      setServerError(result.error || 'Connection refused.');
    }
  };

  const caps = snap.capabilities;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Local Gemma & AI Engine Hub"
      subtitle="Configure on-device WebGPU Gemma, local Ollama/LM Studio, or Cloud Gemini"
      icon={<Cpu className="w-5 h-5 text-accent" />}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-6">
        {/* Routing Preference */}
        <section>
          <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted mb-2.5">
            Active Inference Routing
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {ROUTING_MODES.map((mode) => {
              const selected = pref === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setAIProviderPreference(mode.id)}
                  className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                    selected
                      ? 'bg-accent/12 border-accent text-text shadow-sm'
                      : 'bg-surface border-border hover:border-border-strong text-text-muted'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${selected ? 'text-accent' : 'text-text'}`}>
                      {mode.icon}
                      {mode.label}
                    </span>
                    {selected && (
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-accent text-accent-fg font-bold">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-text-muted">{mode.desc}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* WebGPU In-Browser Gemma */}
        <section className="rounded-xl border border-border bg-surface p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-text flex items-center gap-2">
                <Cpu className="w-4 h-4 text-accent" />
                On-Device Browser Gemma (WebGPU)
              </h2>
              <p className="text-xs text-text-muted mt-0.5">
                Weights cache in browser storage via WebLLM — zero cloud dependency after first download.
              </p>
            </div>
            {caps && (
              <span
                className={`text-[11px] font-mono px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5 ${
                  caps.supported
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                }`}
              >
                {caps.supported ? <ShieldCheck className="w-3.5 h-3.5" /> : <TriangleAlert className="w-3.5 h-3.5" />}
                {caps.supported
                  ? `WebGPU Ready${caps.hasF16 ? ' · f16' : ' · f32 only'}`
                  : 'WebGPU Unavailable'}
              </span>
            )}
          </div>

          {caps && !caps.supported && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
              {caps.reason}
            </div>
          )}

          {snap.status === 'loading' && (
            <div className="p-3.5 rounded-xl bg-accent/10 border border-accent/30 space-y-2">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="flex items-center gap-2 text-accent font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading {snap.selectedModelId}
                </span>
                <span className="font-bold text-text">{Math.round(snap.progress * 100)}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-surface-inset overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-300"
                  style={{ width: `${Math.max(2, Math.min(100, snap.progress * 100))}%` }}
                />
              </div>
              <p className="text-[11px] font-mono text-text-muted truncate">{snap.progressText}</p>
            </div>
          )}

          {snap.error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {snap.error}
            </div>
          )}

          <div className="space-y-2">
            {LOCAL_GEMMA_MODELS.map((model) => {
              const isSelected = snap.selectedModelId === model.id;
              const isActive = snap.activeModelId === model.id && snap.status === 'ready';
              const isCached = Boolean(snap.cachedModels[model.id]);
              const incompatible = Boolean(caps && (!caps.supported || (model.requiresF16 && !caps.hasF16)));

              return (
                <div
                  key={model.id}
                  onClick={() => !incompatible && setSelectedGemmaModel(model.id)}
                  className={`p-3 rounded-xl border transition-all ${
                    isActive
                      ? 'border-emerald-500/50 bg-emerald-500/8'
                      : isSelected
                        ? 'border-accent/60 bg-accent/8'
                        : 'border-border bg-surface-inset/40 hover:border-border-strong'
                  } ${incompatible ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-text">{model.label}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-surface border border-border text-text-muted">
                          {model.badge}
                        </span>
                        {isCached && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 inline-flex items-center gap-1">
                            <HardDrive className="w-3 h-3" /> Cached
                          </span>
                        )}
                        {isActive && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Loaded
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-text-muted mt-1">{model.description}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {isCached && (
                        <button
                          type="button"
                          onClick={() => handleClearCache(model.id)}
                          disabled={clearingId === model.id || snap.status === 'loading'}
                          title="Delete cached model weights"
                          className="p-2 rounded-lg border border-border text-text-muted hover:text-red-500 hover:border-red-500/40 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          {clearingId === model.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      )}
                      {isActive ? (
                        <NeuButton variant="neu-flat" onClick={handleUnload} className="px-3 py-1.5 text-[11px]">
                          <Power className="w-3.5 h-3.5" /> Unload
                        </NeuButton>
                      ) : (
                        <NeuButton
                          variant={isSelected ? 'primary' : 'neu-flat'}
                          disabled={incompatible || snap.status === 'loading' || (!navigator.onLine && !isCached)}
                          onClick={() => handleLoadModel(model.id)}
                          className="px-3 py-1.5 text-[11px]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {isCached ? 'Load Offline' : 'Download'}
                        </NeuButton>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Local Gemma Server (Ollama / LM Studio / llama.cpp) */}
        <section className="rounded-xl border border-border bg-surface p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-text flex items-center gap-2">
                <Server className="w-4 h-4 text-accent" />
                Local Gemma Server (Ollama / LM Studio / llama.cpp)
              </h2>
              <p className="text-xs text-text-muted mt-0.5">
                Connect any OpenAI-compatible local runtime for Gemma 3, Gemma 4, or MedGemma with vision support.
              </p>
            </div>
            <span
              className={`text-[11px] font-mono px-2.5 py-1 rounded-full border ${
                snap.localServerConnected
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                  : 'bg-surface-inset text-text-muted border-border'
              }`}
            >
              {snap.localServerConnected ? 'Connected' : 'Not Connected'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="citadel-local-endpoint" className="block text-[11px] font-mono uppercase tracking-wider text-text-muted mb-1">
                Base Endpoint (OpenAI API)
              </label>
              <input
                id="citadel-local-endpoint"
                type="url"
                value={snap.localServer.endpoint}
                onChange={(e) => updateLocalServerConfig({ endpoint: e.target.value })}
                placeholder="http://localhost:11434/v1"
                className="glass-input text-xs font-mono py-2"
              />
            </div>

            <div>
              <label htmlFor="citadel-local-model" className="block text-[11px] font-mono uppercase tracking-wider text-text-muted mb-1">
                Local Gemma Model ID
              </label>
              {snap.localServerModels.length > 0 ? (
                <select
                  id="citadel-local-model"
                  value={snap.localServer.model}
                  onChange={(e) => updateLocalServerConfig({ model: e.target.value })}
                  className="glass-input text-xs font-mono py-2"
                >
                  {snap.localServerModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="citadel-local-model"
                  type="text"
                  value={snap.localServer.model}
                  onChange={(e) => updateLocalServerConfig({ model: e.target.value })}
                  placeholder="gemma3:4b"
                  className="glass-input text-xs font-mono py-2"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2 text-[11px] text-text-muted">
              <button
                type="button"
                onClick={() => updateLocalServerConfig({ endpoint: 'http://localhost:11434/v1', model: 'gemma3:4b' })}
                className="underline hover:text-accent cursor-pointer"
              >
                Ollama Preset
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={() => updateLocalServerConfig({ endpoint: 'http://localhost:1234/v1', model: 'gemma-3-4b-it' })}
                className="underline hover:text-accent cursor-pointer"
              >
                LM Studio Preset
              </button>
            </div>
            <NeuButton
              variant="primary"
              onClick={handleProbeServer}
              disabled={probingServer}
              className="px-3.5 py-2 text-[11px]"
            >
              {probingServer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Test &amp; Detect Models
            </NeuButton>
          </div>

          {serverError && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
              {serverError}
            </div>
          )}

          <p className="text-[11px] font-mono text-text-muted bg-surface-inset rounded-lg px-3 py-2 border border-border">
            Tip: Run <span className="text-text font-semibold">OLLAMA_ORIGINS="*" ollama serve</span> &amp;{' '}
            <span className="text-text font-semibold">ollama pull gemma3:4b</span> to allow browser connections.
          </p>
        </section>
      </div>
    </ModalDialog>
  );
}
