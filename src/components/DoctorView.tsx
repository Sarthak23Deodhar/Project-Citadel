import React, { useState, useEffect, useMemo } from 'react';
import type { PatientRecord, PatientStatus } from '@/src/types';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import { ModalDialog } from './ModalDialog';
import {
  Navigation,
  Clock,
  User,
  ShieldCheck,
  Loader2,
  MapPin,
  Activity,
  Camera,
  Search,
  Sparkles,
  Copy,
  Check,
  UserCheck,
  Stethoscope,
  QrCode,
  ShieldAlert,
  FileJson,
} from 'lucide-react';
import { motion } from 'motion/react';
import Markdown from 'react-markdown';
import { GPSTracker } from './GPSTracker';
import { MapView } from './MapView';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '@/src/lib/firebase';
import { handleFirestoreError, OperationType } from '@/src/lib/firestoreErrors';
import { showToast } from '@/src/lib/toast';
import { generateClinicalHandover } from '@/src/services/aiService';
import { updateSandbox } from '@/src/lib/localDemoStore';
import { formatRelativeTime } from '@/src/lib/geo';
import {
  packetToPatientRecord,
  parseAndVerifyRescuePacket,
  type VerifiedRescuePacket,
} from '@/src/lib/emergencyPacket';
import { buildFhirEmergencyBundle, downloadFhirJson } from '@/src/lib/fhirExport';
import { recordSecurityEvent } from '@/src/lib/auditLog';

interface DoctorViewProps {
  patients: PatientRecord[];
  canManage?: boolean;
  userLocation?: { lat: number; lng: number } | null;
  isSandbox?: boolean;
}

const VALID_STATUSES: PatientStatus[] = ['Critical', 'Dispatched', 'En Route', 'Resolved'];

export function DoctorView({
  patients,
  canManage = true,
  userLocation,
  isSandbox = false,
}: DoctorViewProps) {
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [showRoute, setShowRoute] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'critical' | 'unassigned' | 'resolved'>('all');

  const [responderIdInput, setResponderIdInput] = useState('');
  const [etaInput, setEtaInput] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  const [handoverBrief, setHandoverBrief] = useState<string>('');
  const [handoverSource, setHandoverSource] = useState<string>('');
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  // Offline Relay Packet Importer
  const [showRelayModal, setShowRelayModal] = useState(false);
  const [relayInput, setRelayInput] = useState('');
  const [verifiedPacket, setVerifiedPacket] = useState<VerifiedRescuePacket | null>(null);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [importingPacket, setImportingPacket] = useState(false);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === selectedPatientId) || null,
    [patients, selectedPatientId]
  );

  // Sync controlled inputs whenever the selected patient changes
  useEffect(() => {
    if (selectedPatient) {
      setResponderIdInput(selectedPatient.assignedResponderId || '');
      setEtaInput(selectedPatient.eta || '');
      setHandoverBrief('');
      setHandoverSource('');
      setIsTracking(false);
      setShowRoute(false);
    }
  }, [selectedPatient?.id]);

  const filteredPatients = useMemo(() => {
    return [...patients]
      .filter((p) => {
        if (filterTab === 'critical') return p.esiScore <= 2 && p.status !== 'Resolved';
        if (filterTab === 'unassigned') return !p.assignedResponderId && p.status !== 'Resolved';
        if (filterTab === 'resolved') return p.status === 'Resolved';
        return true;
      })
      .filter((p) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          p.symptoms.toLowerCase().includes(q) ||
          (p.specialty || '').toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          (p.reporterName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Put active high-priority cases first, resolved at bottom
        if (a.status === 'Resolved' && b.status !== 'Resolved') return 1;
        if (b.status === 'Resolved' && a.status !== 'Resolved') return -1;
        return a.esiScore - b.esiScore || b.timestamp - a.timestamp;
      });
  }, [patients, filterTab, searchQuery]);

  const updatePatientRecord = async (
    patientId: string,
    patch: Partial<PatientRecord>,
    successMsg: string
  ) => {
    if (!canManage) {
      showToast({
        title: 'Verification required',
        description: 'An admin must verify your Medical Responder account before editing dispatch records.',
        tone: 'warning',
      });
      return;
    }

    const stampedPatch = { ...patch, lastUpdatedAt: Date.now() };
    setSavingUpdate(true);
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          patients: prev.patients.map((p) => (p.id === patientId ? { ...p, ...stampedPatch } : p)),
          operationLogs: [
            {
              id: `log_${Date.now()}`,
              code: 'MED-UPD',
              category: 'DISPATCH',
              message: `Case #${patientId.slice(0, 8)} updated (${stampedPatch.status || 'dispatch details'}).`,
              timestamp: Date.now(),
              actor: 'Medical Responder',
            },
            ...prev.operationLogs,
          ],
        }));
      } else {
        await setDoc(doc(db, 'triage_records', patientId), stampedPatch, { merge: true });
      }
      showToast({ title: successMsg, tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.UPDATE, `triage_records/${patientId}`);
      showToast({ title: 'Update failed', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleAssignToSelf = async () => {
    if (!selectedPatient) return;
    const myId = isSandbox ? 'med_unit_04' : auth.currentUser?.uid || 'doctor_on_call';
    const myName = isSandbox
      ? 'Dr. Meera Nair (Unit 04)'
      : auth.currentUser?.displayName || auth.currentUser?.email || 'Verified Doctor';
    setResponderIdInput(myId);
    await updatePatientRecord(
      selectedPatient.id,
      {
        assignedResponderId: myId,
        assignedResponderName: myName,
        status: 'Dispatched',
      },
      `Assigned case #${selectedPatient.id.slice(0, 8)} to you`
    );
  };

  const handleDispatchResponder = async () => {
    if (!selectedPatient) return;
    const id = responderIdInput.trim();
    if (!id) {
      showToast({ title: 'Enter a Responder ID first', tone: 'warning' });
      return;
    }
    await updatePatientRecord(
      selectedPatient.id,
      {
        assignedResponderId: id,
        status: 'Dispatched',
      },
      `Responder ${id} dispatched`
    );
  };

  const handleUpdateEta = async () => {
    if (!selectedPatient) return;
    const eta = etaInput.trim();
    if (!eta) {
      showToast({ title: 'Enter an ETA (e.g. 6 mins)', tone: 'warning' });
      return;
    }
    await updatePatientRecord(
      selectedPatient.id,
      { eta, status: 'En Route' },
      `ETA updated to ${eta}`
    );
  };

  const handleGenerateBrief = async () => {
    if (!selectedPatient || generatingBrief) return;
    setGeneratingBrief(true);
    setHandoverBrief('');
    try {
      const res = await generateClinicalHandover(selectedPatient, (partial) => {
        setHandoverBrief(partial);
      });
      setHandoverBrief(res.brief);
      setHandoverSource(res.modelLabel);
    } catch {
      showToast({ title: 'Could not generate SBAR brief', tone: 'error' });
    } finally {
      setGeneratingBrief(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!handoverBrief) return;
    try {
      await navigator.clipboard.writeText(handoverBrief);
      setCopiedBrief(true);
      setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      showToast({ title: 'Clipboard unavailable', tone: 'warning' });
    }
  };

  const handleVerifyRelayInput = async (raw: string) => {
    setRelayInput(raw);
    setRelayError(null);
    setVerifiedPacket(null);
    if (!raw.includes('CITADEL1:')) return;
    try {
      const verified = await parseAndVerifyRescuePacket(raw);
      setVerifiedPacket(verified);
    } catch (err) {
      setRelayError(err instanceof Error ? err.message : 'Invalid relay packet.');
    }
  };

  const handleIngestRelayPacket = async () => {
    if (!verifiedPacket) return;
    if (!verifiedPacket.integrityValid) {
      showToast({
        title: 'Integrity check failed',
        description: 'Packet SHA-256 digest does not match payload — possible tampering or truncation.',
        tone: 'error',
      });
      return;
    }

    setImportingPacket(true);
    const record = packetToPatientRecord(verifiedPacket);
    const actorUid = isSandbox ? 'med_unit_04' : auth.currentUser?.uid || 'doctor';

    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          patients: [record, ...prev.patients],
        }));
      } else {
        const cleanRecord = Object.fromEntries(
          Object.entries({ ...record, reporterId: actorUid }).filter(([, v]) => v !== undefined)
        );
        await setDoc(doc(db, 'triage_records', record.id), cleanRecord);
      }

      await recordSecurityEvent({
        action: 'RELAY_PACKET_INGESTED',
        detail: `Imported verified offline SOS packet #${record.id} (ESI ${record.esiScore}, ECDSA=${verifiedPacket.signatureValid}).`,
        severity: 'info',
        isSandbox,
      });

      setShowRelayModal(false);
      setRelayInput('');
      setVerifiedPacket(null);
      setSelectedPatientId(record.id);
      showToast({
        title: 'Offline Rescue Packet Ingested',
        description: `Case #${record.id.slice(0, 8)} added to triage feed.`,
        tone: 'success',
      });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.CREATE, `triage_records/${record.id}`);
      showToast({ title: 'Packet import failed', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setImportingPacket(false);
    }
  };

  const criticalCount = patients.filter((p) => p.esiScore <= 2 && p.status !== 'Resolved').length;
  const activeCount = patients.filter((p) => p.status !== 'Resolved').length;
  const resolvedCount = patients.filter((p) => p.status === 'Resolved').length;

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6">
      {/* Header & KPI Strip */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display text-text font-bold tracking-tight flex items-center gap-3">
            <Stethoscope className="w-7 h-7 text-accent" /> Clinical Triage Command
          </h1>
          <p className="text-xs text-text-muted mt-1">
            Prioritized by Emergency Severity Index (ESI 1 → 5) with live GPS responder telemetry.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <NeuButton
            variant="neu-flat"
            className="px-3 py-1.5 text-[11px]"
            onClick={() => setShowRelayModal(true)}
          >
            <QrCode className="w-3.5 h-3.5 text-accent" /> Ingest Relay Packet
          </NeuButton>
          <span className="px-2.5 py-1 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 border border-red-500/25 font-bold">
            {criticalCount} Critical
          </span>
          <span className="px-2.5 py-1 rounded-full bg-accent/12 text-accent border border-accent/25 font-bold">
            {activeCount} Active
          </span>
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 font-bold">
            {resolvedCount} Resolved
          </span>
        </div>
      </div>

      {/* Main 2-Column Command Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Live Triage Queue */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <label htmlFor="doc-search" className="sr-only">Search triage records</label>
              <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                id="doc-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search symptoms, specialty, case ID..."
                className="glass-input pl-9 py-2 text-xs"
              />
            </div>
            <div className="flex gap-1 bg-surface-inset p-1 rounded-xl border border-border">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'critical', label: 'ESI 1-2' },
                  { id: 'unassigned', label: 'Open' },
                  { id: 'resolved', label: 'Resolved' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    filterTab === tab.id
                      ? 'bg-accent text-accent-fg shadow-xs'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 max-h-[540px] overflow-y-auto pr-1">
            {filteredPatients.length === 0 ? (
              <NeuCard className="text-center py-12 border-dashed">
                <p className="text-xs font-mono uppercase tracking-wider text-text-muted">
                  No matching triage beacons in this filter.
                </p>
              </NeuCard>
            ) : (
              filteredPatients.map((p) => (
                <motion.div key={p.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                  <NeuCard
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedPatientId(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedPatientId(p.id);
                      }
                    }}
                    glow={p.status === 'Resolved' ? 'none' : p.esiScore === 1 ? 'red' : p.esiScore === 2 ? 'yellow' : 'none'}
                    className="cursor-pointer hover:border-accent/60 transition-all p-4"
                  >
                    <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-mono font-extrabold px-2 py-0.5 rounded-md ${
                            p.esiScore === 1
                              ? 'bg-red-600 text-white'
                              : p.esiScore === 2
                                ? 'bg-orange-500 text-white'
                                : p.esiScore === 3
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                                  : 'bg-surface-inset text-text'
                          }`}
                        >
                          ESI {p.esiScore}
                        </span>
                        <span className="text-xs font-bold text-text">{p.specialty || 'Emergency'}</span>
                      </div>

                      <div className="flex items-center gap-2">
                        {p.hasPendingWrites && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-orange-500/12 text-orange-500 border border-orange-500/30">
                            Syncing
                          </span>
                        )}
                        {p.eta && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                            ETA {p.eta}
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded border ${
                            p.status === 'Critical'
                              ? 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/10'
                              : p.status === 'Dispatched'
                                ? 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10'
                                : p.status === 'En Route'
                                  ? 'text-sky-600 dark:text-sky-400 border-sky-500/30 bg-sky-500/10'
                                  : 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm text-text-muted line-clamp-2 leading-relaxed">{p.symptoms}</p>

                    <div className="mt-3 pt-3 border-t border-border flex flex-wrap justify-between items-center gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2.5 text-text-muted font-mono">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {formatRelativeTime(p.timestamp)}
                        </span>
                        {p.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-accent" />
                            {p.location.lat.toFixed(2)}, {p.location.lng.toFixed(2)}
                          </span>
                        )}
                        {p.modelLabel && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-inset border border-border">
                            {p.modelLabel}
                          </span>
                        )}
                      </div>
                      <span className="text-accent font-bold inline-flex items-center gap-1">
                        Review <Navigation className="w-3 h-3" />
                      </span>
                    </div>
                  </NeuCard>
                </motion.div>
              ))
            )}
          </div>
        </div>

        {/* Right: Tactical Incident Map */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-text flex items-center gap-2">
              <MapPin className="w-4 h-4 text-accent" /> Tactical Response Map
            </h2>
            <span className="text-[11px] font-mono text-text-muted">Click any beacon to inspect</span>
          </div>
          <MapView
            className="h-[540px]"
            userLocation={userLocation}
            isSandbox={isSandbox}
            onItemAction={(id, type) => {
              if (type === 'incident') setSelectedPatientId(id);
            }}
            actionLabel="Review Patient"
          />
        </div>
      </div>

      {/* Native <dialog> Patient Clinical Inspector */}
      <ModalDialog
        open={Boolean(selectedPatient)}
        onClose={() => setSelectedPatientId(null)}
        title={selectedPatient ? `Patient Case #${selectedPatient.id.slice(0, 8)}` : 'Patient Details'}
        subtitle={
          selectedPatient
            ? `ESI Level ${selectedPatient.esiScore} · ${selectedPatient.specialty || 'Emergency Medicine'} · ${selectedPatient.status}`
            : undefined
        }
        icon={<User className="w-5 h-5 text-accent" />}
        maxWidthClass="max-w-3xl"
      >
        {selectedPatient && (
          <div className="space-y-5">
            {/* Key Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-surface-inset border border-border space-y-1 font-mono">
                <p className="text-text-muted">
                  Reported: <strong className="text-text">{new Date(selectedPatient.timestamp).toLocaleString()}</strong>
                </p>
                {selectedPatient.lastUpdatedAt && (
                  <p className="text-text-muted">
                    Updated: <strong className="text-text">{new Date(selectedPatient.lastUpdatedAt).toLocaleTimeString()}</strong>
                  </p>
                )}
                <p className="text-text-muted">
                  Reporter: <strong className="text-text">{selectedPatient.reporterName || selectedPatient.reporterId || 'Citizen'}</strong>
                </p>
                {selectedPatient.modelLabel && (
                  <p className="text-text-muted">
                    AI Engine: <strong className="text-accent">{selectedPatient.modelLabel}</strong>
                  </p>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-surface-inset border border-border space-y-1 font-mono">
                <p className="text-text-muted">
                  Assigned:{' '}
                  <strong className={selectedPatient.assignedResponderId ? 'text-emerald-500' : 'text-red-500'}>
                    {selectedPatient.assignedResponderName || selectedPatient.assignedResponderId || 'Unassigned'}
                  </strong>
                </p>
                <p className="text-text-muted">
                  ETA: <strong className="text-text">{selectedPatient.eta || 'Not set'}</strong>
                </p>
                <p className="text-text-muted">
                  Location:{' '}
                  <strong className="text-text">
                    {selectedPatient.location
                      ? `${selectedPatient.location.lat.toFixed(4)}, ${selectedPatient.location.lng.toFixed(4)}`
                      : selectedPatient.manualAddress || 'Unavailable'}
                  </strong>
                </p>
              </div>
            </div>

            {/* Symptoms Narrative */}
            <div className="p-4 rounded-xl bg-surface border border-border space-y-1.5">
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-accent" /> Symptoms &amp; Patient Context
              </h2>
              <p className="text-sm text-text whitespace-pre-wrap leading-relaxed">{selectedPatient.symptoms}</p>
            </div>

            {/* Attached Media */}
            {selectedPatient.mediaBase64 && selectedPatient.mediaMimeType && (
              <div className="p-4 rounded-xl bg-surface border border-border space-y-2">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-accent" /> Attached Scene / Injury Media
                </h2>
                <div className="w-full max-h-64 rounded-xl overflow-hidden bg-black/25 border border-border">
                  {selectedPatient.mediaMimeType.startsWith('image') ? (
                    <img
                      src={`data:${selectedPatient.mediaMimeType};base64,${selectedPatient.mediaBase64}`}
                      alt="Emergency context"
                      className="w-full h-full max-h-64 object-contain"
                    />
                  ) : (
                    <video
                      src={`data:${selectedPatient.mediaMimeType};base64,${selectedPatient.mediaBase64}`}
                      controls
                      className="w-full max-h-64 object-contain"
                    />
                  )}
                </div>
              </div>
            )}

            {/* AI Clinical Reasoning */}
            <div className="p-4 rounded-xl bg-surface border border-border space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-accent" /> AI Clinical Reasoning
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <NeuButton
                    variant="neu-flat"
                    className="px-3 py-1.5 text-[11px]"
                    onClick={() => {
                      const bundle = buildFhirEmergencyBundle(selectedPatient);
                      downloadFhirJson(
                        `citadel-fhir-${selectedPatient.id.slice(0, 8)}.json`,
                        bundle
                      );
                      showToast({
                        title: 'Exported HL7 FHIR R4 Bundle',
                        description: `${bundle.total} clinical resource(s) ready for EHR intake.`,
                        tone: 'success',
                      });
                    }}
                  >
                    <FileJson className="w-3.5 h-3.5 text-emerald-500" />
                    Export HL7 FHIR R4
                  </NeuButton>
                  <NeuButton
                    variant="neu-flat"
                    className="px-3 py-1.5 text-[11px]"
                    onClick={handleGenerateBrief}
                    disabled={generatingBrief}
                  >
                    {generatingBrief ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-accent" />}
                    Generate SBAR Handover
                  </NeuButton>
                </div>
              </div>
              <div className="prose prose-sm dark:prose-invert max-w-none text-text leading-relaxed">
                <Markdown>{selectedPatient.reasoning}</Markdown>
              </div>

              {handoverBrief && (
                <div className="mt-3 p-3.5 rounded-xl bg-accent/8 border border-accent/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold text-accent">
                      SBAR Clinical Handover · {handoverSource || 'Citadel AI'}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyBrief}
                      className="text-xs inline-flex items-center gap-1 text-text-muted hover:text-text cursor-pointer"
                    >
                      {copiedBrief ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedBrief ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="prose prose-sm dark:prose-invert max-w-none text-text">
                    <Markdown>{handoverBrief}</Markdown>
                  </div>
                </div>
              )}
            </div>

            {/* Dispatch & Status Controls */}
            <div className="p-4 rounded-xl bg-surface-inset/70 border border-border space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-accent" /> Status &amp; Dispatch Controls
                </h2>
                <NeuButton
                  variant="primary"
                  className="px-3 py-1.5 text-[11px]"
                  disabled={!canManage || savingUpdate}
                  onClick={handleAssignToSelf}
                >
                  <UserCheck className="w-3.5 h-3.5" /> Assign to Me
                </NeuButton>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {VALID_STATUSES.map((status) => (
                  <NeuButton
                    key={status}
                    active={selectedPatient.status === status}
                    disabled={!canManage || savingUpdate}
                    onClick={() =>
                      updatePatientRecord(selectedPatient.id, { status }, `Case marked as ${status}`)
                    }
                    className="py-2 text-[11px]"
                  >
                    {status}
                  </NeuButton>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="flex gap-2">
                  <label htmlFor="doc-responder-id" className="sr-only">Responder ID</label>
                  <input
                    id="doc-responder-id"
                    type="text"
                    value={responderIdInput}
                    onChange={(e) => setResponderIdInput(e.target.value)}
                    placeholder="Responder UID / Callsign"
                    disabled={!canManage}
                    className="glass-input py-2 text-xs font-mono flex-1"
                  />
                  <NeuButton
                    variant="neu-flat"
                    disabled={!canManage || savingUpdate}
                    onClick={handleDispatchResponder}
                    className="px-3 py-2 text-[11px]"
                  >
                    Dispatch
                  </NeuButton>
                </div>

                <div className="flex gap-2">
                  <label htmlFor="doc-eta" className="sr-only">Estimated Time of Arrival</label>
                  <input
                    id="doc-eta"
                    type="text"
                    value={etaInput}
                    onChange={(e) => setEtaInput(e.target.value)}
                    placeholder="ETA (e.g. 6 mins)"
                    disabled={!canManage}
                    className="glass-input py-2 text-xs font-mono flex-1"
                  />
                  <NeuButton
                    variant="neu-flat"
                    disabled={!canManage || savingUpdate}
                    onClick={handleUpdateEta}
                    className="px-3 py-2 text-[11px] whitespace-nowrap"
                  >
                    Set ETA
                  </NeuButton>
                </div>
              </div>
            </div>

            {/* GPS Tracker & OSRM Route */}
            {!isTracking ? (
              <div className="flex flex-wrap gap-2.5 pt-2 border-t border-border">
                <NeuButton
                  variant="primary"
                  className="flex-1"
                  disabled={!selectedPatient.location}
                  onClick={() => setIsTracking(true)}
                >
                  <Navigation className="w-4 h-4" />
                  {selectedPatient.location ? 'Launch Live GPS Tracker' : 'Patient GPS Unavailable'}
                </NeuButton>
                {selectedPatient.location && selectedPatient.assignedResponderId && (
                  <NeuButton
                    variant="neu-flat"
                    className="flex-1"
                    onClick={() => {
                      setIsTracking(true);
                      setShowRoute(true);
                    }}
                  >
                    <Navigation className="w-4 h-4 text-accent" /> Display Driving Route
                  </NeuButton>
                )}
              </div>
            ) : (
              <div className="space-y-3 pt-2 border-t border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm text-text flex items-center gap-2">
                    <Navigation className="w-4 h-4 text-accent" /> Live GPS &amp; Geofence Tracker
                  </h3>
                  <div className="flex gap-2">
                    {selectedPatient.assignedResponderId && (
                      <NeuButton
                        variant="neu-flat"
                        className="px-3 py-1.5 text-[11px]"
                        onClick={() => setShowRoute((v) => !v)}
                      >
                        {showRoute ? 'Hide Route' : 'Show OSRM Route'}
                      </NeuButton>
                    )}
                    <NeuButton
                      variant="neu-flat"
                      className="px-3 py-1.5 text-[11px]"
                      onClick={() => {
                        setIsTracking(false);
                        setShowRoute(false);
                      }}
                    >
                      Close Tracker
                    </NeuButton>
                  </div>
                </div>
                {selectedPatient.location && (
                  <GPSTracker
                    patientLocation={selectedPatient.location}
                    responderId={selectedPatient.assignedResponderId}
                    showRoute={showRoute}
                    isSandbox={isSandbox}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </ModalDialog>

      {/* Signed Offline Relay Packet Ingest Modal */}
      <ModalDialog
        open={showRelayModal}
        onClose={() => {
          setShowRelayModal(false);
          setRelayError(null);
        }}
        title="Ingest Signed Offline Relay Packet"
        subtitle="Cryptographically verify & import CITADEL1 packets received via SMS, QR, or radio"
        icon={<QrCode className="w-5 h-5 text-accent" />}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="doc-relay-input" className="block text-xs font-mono uppercase text-text-muted mb-1.5">
              Paste SMS Text or CITADEL1:... Code
            </label>
            <textarea
              id="doc-relay-input"
              value={relayInput}
              onChange={(e) => handleVerifyRelayInput(e.target.value)}
              placeholder="Paste entire SOS SMS message or CITADEL1:... payload here..."
              className="glass-input h-28 text-xs font-mono resize-none"
            />
          </div>

          {relayError && (
            <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-500 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{relayError}</span>
            </div>
          )}

          {verifiedPacket && (
            <div className="p-3.5 rounded-xl bg-surface-inset border border-border space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-mono">
                <span
                  className={`px-2 py-0.5 rounded-full font-bold ${
                    verifiedPacket.integrityValid
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-red-500/15 text-red-500'
                  }`}
                >
                  {verifiedPacket.integrityValid ? 'SHA-256 Valid' : 'SHA-256 TAMPERED'}
                </span>
                {verifiedPacket.signatureValid && (
                  <span className="px-2 py-0.5 rounded-full bg-accent/15 text-accent font-bold">
                    ECDSA P-256 Verified · {verifiedPacket.signerFingerprint?.slice(0, 8)}
                  </span>
                )}
              </div>
              <p className="text-text font-bold">
                ESI {verifiedPacket.payload.esi} · {verifiedPacket.payload.sp}
              </p>
              <p className="text-text-muted">{verifiedPacket.payload.sym}</p>
              {(verifiedPacket.payload.bt || verifiedPacket.payload.alg) && (
                <p className="font-mono text-[11px] text-red-500">
                  Medical ID: {verifiedPacket.payload.bt || 'Unknown Blood'}
                  {verifiedPacket.payload.alg ? ` · Allergies: ${verifiedPacket.payload.alg}` : ''}
                </p>
              )}
            </div>
          )}

          <NeuButton
            variant="primary"
            className="w-full"
            disabled={!verifiedPacket || !verifiedPacket.integrityValid || importingPacket}
            onClick={handleIngestRelayPacket}
          >
            {importingPacket ? 'Importing...' : 'Verify & Import into Triage Queue'}
          </NeuButton>
        </div>
      </ModalDialog>
    </div>
  );
}
