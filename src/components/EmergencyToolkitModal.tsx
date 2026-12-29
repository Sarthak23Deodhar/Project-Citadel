import React, { useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  BookOpen,
  Globe,
  HeartPulse,
  PhoneCall,
  ShieldAlert,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { NeuButton } from './NeuButton';
import {
  EMERGENCY_HOTLINES,
  getPreferredLanguage,
  OFFLINE_FIRST_AID_MANUAL,
  setPreferredLanguage,
  subscribeLanguage,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from '@/src/lib/firstAidManual';

interface EmergencyToolkitModalProps {
  open: boolean;
  onClose: () => void;
  batterySaver: boolean;
  onToggleBatterySaver: () => void;
  batteryLevel: number | null;
}

export function EmergencyToolkitModal({
  open,
  onClose,
  batterySaver,
  onToggleBatterySaver,
  batteryLevel,
}: EmergencyToolkitModalProps) {
  const [tab, setTab] = useState<'tools' | 'manual' | 'settings'>('tools');
  const [cprActive, setCprActive] = useState(false);
  const [cprCount, setCprCount] = useState(0);
  const [cprBeatFlash, setCprBeatFlash] = useState(false);
  const [whistleActive, setWhistleActive] = useState(false);
  const [strobeOn, setStrobeOn] = useState(false);
  const [lang, setLang] = useState<SupportedLanguage>(() => getPreferredLanguage());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const whistleOscRef = useRef<OscillatorNode | null>(null);
  const whistleTimerRef = useRef<number | null>(null);
  const cprTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return subscribeLanguage(setLang);
  }, []);

  const ensureAudioCtx = () => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  const stopAllAudio = () => {
    if (cprTimerRef.current) {
      window.clearInterval(cprTimerRef.current);
      cprTimerRef.current = null;
    }
    setCprActive(false);
    setCprBeatFlash(false);

    if (whistleTimerRef.current) {
      window.clearInterval(whistleTimerRef.current);
      whistleTimerRef.current = null;
    }
    if (whistleOscRef.current) {
      try {
        whistleOscRef.current.stop();
        whistleOscRef.current.disconnect();
      } catch {
        // ignore
      }
      whistleOscRef.current = null;
    }
    setWhistleActive(false);
    setStrobeOn(false);
  };

  // Automatically silence audio when modal closes or unmounts
  useEffect(() => {
    if (!open) stopAllAudio();
    return () => stopAllAudio();
  }, [open]);

  const toggleCprMetronome = () => {
    if (cprActive) {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    const ctx = ensureAudioCtx();
    setCprActive(true);
    setCprCount(0);

    const playTick = (step: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      // Accent beat on compression 1 and 30
      osc.frequency.value = step % 30 === 1 ? 1120 : 820;
      gain.gain.setValueAtTime(0.28, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.085);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.09);

      setCprBeatFlash(true);
      window.setTimeout(() => setCprBeatFlash(false), 120);
    };

    let count = 1;
    setCprCount(1);
    playTick(1);

    // 110 BPM => ~545 ms per compression (AHA optimal 100-120 BPM)
    cprTimerRef.current = window.setInterval(() => {
      count = (count % 30) + 1;
      setCprCount(count);
      playTick(count);
    }, 545);
  };

  const toggleRescueWhistle = () => {
    if (whistleActive) {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    const ctx = ensureAudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 3150; // High-carry rescue whistle frequency
    gain.gain.value = 0.35;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();

    whistleOscRef.current = osc;
    setWhistleActive(true);

    // Alternate 3150 Hz / 2750 Hz + SOS visual pulse
    let phase = 0;
    whistleTimerRef.current = window.setInterval(() => {
      phase = (phase + 1) % 6;
      const on = phase !== 5;
      gain.gain.setValueAtTime(on ? 0.35 : 0.0, ctx.currentTime);
      osc.frequency.setValueAtTime(phase % 2 === 0 ? 3150 : 2750, ctx.currentTime);
      setStrobeOn(on);
    }, 320);
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Offline Emergency Toolkit"
      subtitle="Zero-network survival tools, 110 BPM CPR guide, rescue whistle & regional hotlines"
      icon={<HeartPulse className="w-5 h-5 text-red-500" />}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5">
        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1.5 bg-surface-inset p-1 rounded-xl border border-border">
          {(
            [
              { id: 'tools', label: 'Survival Tools', icon: <Zap className="w-3.5 h-3.5" /> },
              { id: 'manual', label: 'First-Aid Manual', icon: <BookOpen className="w-3.5 h-3.5" /> },
              { id: 'settings', label: 'Language & Power', icon: <Globe className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-2 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                tab === t.id ? 'bg-accent text-accent-fg shadow-xs' : 'text-text-muted hover:text-text'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: Survival Tools */}
        {tab === 'tools' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* 110 BPM CPR Metronome */}
              <div
                className={`p-4 rounded-xl border transition-all space-y-3 ${
                  cprActive
                    ? 'bg-red-500/12 border-red-500/50'
                    : 'bg-surface border-border'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-red-500">
                    110 BPM CPR Pacer
                  </span>
                  <span
                    className={`w-3.5 h-3.5 rounded-full transition-transform ${
                      cprBeatFlash ? 'bg-red-500 scale-125' : 'bg-surface-inset border border-border-strong'
                    }`}
                  />
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-3xl font-display font-extrabold text-text font-mono">
                    {cprActive ? `${cprCount} / 30` : '110 BPM'}
                  </span>
                  <span className="text-[11px] text-text-muted">Push hard &amp; fast</span>
                </div>
                <NeuButton
                  variant={cprActive ? 'danger' : 'primary'}
                  className="w-full py-2"
                  onClick={toggleCprMetronome}
                >
                  <HeartPulse className="w-4 h-4" />
                  {cprActive ? 'Stop CPR Metronome' : 'Start CPR Metronome'}
                </NeuButton>
              </div>

              {/* Acoustic Rescue Whistle & Visual Beacon */}
              <div
                className={`p-4 rounded-xl border transition-all space-y-3 ${
                  whistleActive
                    ? strobeOn
                      ? 'bg-amber-500 text-slate-950 border-amber-300'
                      : 'bg-amber-500/20 border-amber-500/50'
                    : 'bg-surface border-border'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-mono font-bold uppercase tracking-wider ${
                      whistleActive && strobeOn ? 'text-slate-950' : 'text-amber-500'
                    }`}
                  >
                    Rescue Whistle · 3.1 kHz
                  </span>
                  {whistleActive ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-text-muted" />}
                </div>
                <p
                  className={`text-xs leading-relaxed ${
                    whistleActive && strobeOn ? 'text-slate-900 font-semibold' : 'text-text-muted'
                  }`}
                >
                  Emits a piercing alternating distress tone + strobe to alert rescuers under debris without exhausting your voice.
                </p>
                <NeuButton
                  variant={whistleActive ? 'danger' : 'neu-flat'}
                  className="w-full py-2"
                  onClick={toggleRescueWhistle}
                >
                  {whistleActive ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-amber-500" />}
                  {whistleActive ? 'Silence Whistle' : 'Activate Distress Whistle'}
                </NeuButton>
              </div>
            </div>

            {/* Emergency Hotlines */}
            <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                <PhoneCall className="w-3.5 h-3.5 text-emerald-500" /> One-Tap Emergency Hotlines (Works via 2G Voice)
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {EMERGENCY_HOTLINES.map((h) => (
                  <a
                    key={`${h.region}-${h.number}`}
                    href={`tel:${h.number}`}
                    className="p-2.5 rounded-xl bg-surface-inset border border-border hover:border-emerald-500/50 transition-colors flex flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-base font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                        {h.number}
                      </span>
                      <span className="text-[9px] font-mono uppercase text-text-muted">{h.region}</span>
                    </div>
                    <span className="text-xs font-bold text-text leading-tight">{h.label}</span>
                    <span className="text-[10px] text-text-muted truncate">{h.note}</span>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Offline First-Aid Field Manual */}
        {tab === 'manual' && (
          <div className="space-y-2.5">
            {OFFLINE_FIRST_AID_MANUAL.map((card, idx) => (
              <details
                key={card.id}
                open={idx === 0}
                className="rounded-xl border border-border bg-surface overflow-hidden"
              >
                <summary className="px-4 py-3 cursor-pointer select-none flex items-center justify-between gap-2 hover:bg-surface-inset/60">
                  <div>
                    <span className="text-sm font-bold text-text">{card.title}</span>
                    <p className="text-[11px] text-text-muted">{card.summary}</p>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                      card.severity === 'ESI 1'
                        ? 'bg-red-500/12 text-red-500 border-red-500/30'
                        : card.severity === 'ESI 2'
                          ? 'bg-amber-500/12 text-amber-500 border-amber-500/30'
                          : 'bg-accent/12 text-accent border-accent/30'
                    }`}
                  >
                    {card.severity}
                  </span>
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-border space-y-3 text-xs">
                  <ol className="space-y-1.5 list-decimal list-inside text-text leading-relaxed">
                    {card.steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                  <div className="p-2.5 rounded-lg bg-red-500/8 border border-red-500/25 space-y-1">
                    <p className="font-mono font-bold uppercase text-[10px] text-red-500 flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> Critical Do-Nots
                    </p>
                    <ul className="list-disc list-inside text-text-muted space-y-0.5">
                      {card.donts.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}

        {/* TAB 3: Multilingual AI & Battery Saver */}
        {tab === 'settings' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-border bg-surface space-y-3">
              <h2 className="text-sm font-bold text-text flex items-center gap-2">
                <Globe className="w-4 h-4 text-accent" /> AI Triage &amp; First-Aid Response Language
              </h2>
              <p className="text-xs text-text-muted">
                Both Local Gemma and Cloud Gemini will deliver first-aid guidance and triage explanations in your selected language.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {SUPPORTED_LANGUAGES.map((l) => (
                  <button
                    key={l.code}
                    type="button"
                    onClick={() => setPreferredLanguage(l.code)}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      lang === l.code
                        ? 'bg-accent/15 border-accent text-accent'
                        : 'bg-surface-inset/50 border-border text-text hover:border-border-strong'
                    }`}
                  >
                    <span className="block text-sm font-bold">{l.nativeLabel}</span>
                    <span className="block text-[10px] font-mono text-text-muted">{l.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-border bg-surface flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="text-sm font-bold text-text flex items-center gap-2">
                  <BatteryCharging className="w-4 h-4 text-emerald-500" />
                  Battery-Saver Crisis Mode
                  {batteryLevel !== null && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-surface-inset border border-border text-text-muted">
                      {Math.round(batteryLevel * 100)}% Battery
                    </span>
                  )}
                </h2>
                <p className="text-xs text-text-muted">
                  Reduces motion effects and switches GPS tracking to low-power coarse polling to preserve battery during blackouts.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={batterySaver}
                onClick={onToggleBatterySaver}
                className={`w-12 h-6 rounded-full relative transition-colors cursor-pointer shrink-0 border ${
                  batterySaver ? 'bg-emerald-600 border-emerald-500' : 'bg-surface-inset border-border-strong'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    batterySaver ? 'left-[26px]' : 'left-[3px]'
                  }`}
                />
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
