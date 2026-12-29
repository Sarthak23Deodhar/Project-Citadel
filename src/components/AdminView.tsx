import React, { useState, useEffect } from 'react';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import { ModalDialog } from './ModalDialog';
import {
  ShieldAlert,
  Users,
  Activity,
  Settings,
  Database,
  ServerCrash,
  AlertTriangle,
  Send,
  CheckCircle2,
  Megaphone,
  Save,
  Trash2,
  X,
  Radio,
  Search,
  RotateCcw,
  Globe,
  Loader2,
  Upload,
} from 'lucide-react';
import { db, auth } from '../lib/firebase';
import {
  collection,
  query,
  where,
  onSnapshot,
  orderBy,
  setDoc,
  updateDoc,
  doc,
  deleteDoc,
} from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { showToast } from '../lib/toast';
import { MapView } from './MapView';
import { resetSandboxData, subscribeSandbox, updateSandbox } from '../lib/localDemoStore';
import { formatRelativeTime } from '../lib/geo';
import { recordSecurityEvent } from '../lib/auditLog';
import {
  capAlertToBroadcast,
  mapCapSeverityToBroadcast,
  parseCapXmlFeed,
  type CapParsedAlert,
} from '../lib/capProtocol';
import type { EmergencyBroadcast, PatientRecord, SystemConfig, TriageStrictness, UserProfile } from '../types';

interface BroadcastTemplate {
  id: string;
  name: string;
  type: string;
  severity: EmergencyBroadcast['severity'];
  defaultMessage: string;
  custom?: boolean;
}

const DEFAULT_TEMPLATES: BroadcastTemplate[] = [
  {
    id: 'evac',
    name: 'Evacuation Warning',
    type: 'Evacuation',
    severity: 'Critical',
    defaultMessage: 'Evacuate the affected sector immediately using designated safe corridors.',
  },
  {
    id: 'shelter',
    name: 'Shelter Open',
    type: 'Shelter',
    severity: 'Low',
    defaultMessage: 'An emergency shelter is now open with clean water, rations, and charging.',
  },
  {
    id: 'medical',
    name: 'Medical Surge Needed',
    type: 'Medical',
    severity: 'High',
    defaultMessage: 'Verified medical responders are requested at the central triage staging point.',
  },
  {
    id: 'supplies',
    name: 'Supplies Distribution',
    type: 'Supplies',
    severity: 'Medium',
    defaultMessage: 'Emergency medical and water supplies are being distributed at the main depot.',
  },
];

interface AdminViewProps {
  systemConfig: SystemConfig;
  userLocation?: { lat: number; lng: number } | null;
  isSandbox?: boolean;
}

export function AdminView({ systemConfig, userLocation, isSandbox = false }: AdminViewProps) {
  const [activeIncidents, setActiveIncidents] = useState<PatientRecord[]>([]);
  const [activeBroadcasts, setActiveBroadcasts] = useState<EmergencyBroadcast[]>([]);
  const [dbStatus, setDbStatus] = useState<'online' | 'offline'>('online');
  const [totalUsersCount, setTotalUsersCount] = useState(0);
  const [responderUsers, setResponderUsers] = useState<Array<UserProfile & { id: string }>>([]);
  const [responderFilter, setResponderFilter] = useState<'all' | 'pending' | 'verified'>('all');
  const [responderSearch, setResponderSearch] = useState('');
  const [verifyingUserId, setVerifyingUserId] = useState<string | null>(null);

  // Broadcast Composer
  const [customTemplates, setCustomTemplates] = useState<BroadcastTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('evac');
  const [bType, setBType] = useState<string>('Evacuation');
  const [bSeverity, setBSeverity] = useState<EmergencyBroadcast['severity']>('Critical');
  const [bMessage, setBMessage] = useState<string>(DEFAULT_TEMPLATES[0].defaultMessage);
  const [attachGps, setAttachGps] = useState<boolean>(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [hasExplicitlyConfirmed, setHasExplicitlyConfirmed] = useState(false);
  const [isConfirmingClearAll, setIsConfirmingClearAll] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');

  // Monitoring & Assignment
  const [monitoringAlertId, setMonitoringAlertId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState<string | null>(null);
  const [assigningResponderFor, setAssigningResponderFor] = useState<string | null>(null);
  const [responderIdInput, setResponderIdInput] = useState('');

  // OASIS CAP 1.2 Agency Alert Import Modal
  const [showCapModal, setShowCapModal] = useState(false);
  const [capLoading, setCapLoading] = useState(false);
  const [capXmlInput, setCapXmlInput] = useState('');
  const [capAlerts, setCapAlerts] = useState<CapParsedAlert[]>([]);
  const [capError, setCapError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('customBroadcastTemplates');
      if (saved) setCustomTemplates(JSON.parse(saved));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (isSandbox) {
      return subscribeSandbox((s) => {
        setTotalUsersCount(s.responders.length + 14);
        setResponderUsers(
          [...s.responders].sort((a, b) => Number(a.verified) - Number(b.verified))
        );
        setActiveIncidents(s.patients.filter((p) => p.esiScore <= 2 && p.status !== 'Resolved'));
        setActiveBroadcasts(s.broadcasts);
        setDbStatus('online');
      });
    }

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snapshot) => {
        setDbStatus('online');
        setTotalUsersCount(snapshot.size);
        const responders: Array<UserProfile & { id: string }> = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as UserProfile;
          if (data.role === 'Doctor' || data.role === 'NGO') {
            responders.push({ ...data, id: docSnap.id });
          }
        });
        responders.sort((a, b) => Number(a.verified === true) - Number(b.verified === true));
        setResponderUsers(responders);
      },
      (error) => {
        setDbStatus('offline');
        handleFirestoreError(error, OperationType.LIST, 'users', { silent: true });
      }
    );

    const qIncidents = query(collection(db, 'triage_records'), where('esiScore', '<=', 2));
    const unsubIncidents = onSnapshot(
      qIncidents,
      (snapshot) => {
        const incidents: PatientRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as PatientRecord;
          if (data.status !== 'Resolved') {
            incidents.push({ ...data, id: docSnap.id });
          }
        });
        incidents.sort((a, b) => a.esiScore - b.esiScore || b.timestamp - a.timestamp);
        setActiveIncidents(incidents);
      },
      (error) => {
        setDbStatus('offline');
        handleFirestoreError(error, OperationType.LIST, 'triage_records', { silent: true });
      }
    );

    const qBroadcasts = query(collection(db, 'broadcasts'), orderBy('timestamp', 'desc'));
    const unsubBroadcasts = onSnapshot(
      qBroadcasts,
      (snapshot) => {
        const broadcasts: EmergencyBroadcast[] = [];
        snapshot.forEach((docSnap) => {
          broadcasts.push({ ...(docSnap.data() as EmergencyBroadcast), id: docSnap.id });
        });
        setActiveBroadcasts(broadcasts);
      },
      (error) => {
        setDbStatus('offline');
        handleFirestoreError(error, OperationType.LIST, 'broadcasts', { silent: true });
      }
    );

    return () => {
      unsubUsers();
      unsubIncidents();
      unsubBroadcasts();
    };
  }, [isSandbox]);

  const allTemplates: BroadcastTemplate[] = [
    ...DEFAULT_TEMPLATES,
    ...customTemplates,
    { id: 'custom_new', name: '+ Custom Broadcast...', type: 'Custom', severity: 'Medium', defaultMessage: '' },
  ];

  const handleTemplateChange = (templateId: string) => {
    setSelectedTemplate(templateId);
    if (templateId === 'custom_new') {
      setBType('');
      setBSeverity('Medium');
      setBMessage('');
      return;
    }
    const tmpl = allTemplates.find((t) => t.id === templateId);
    if (tmpl) {
      setBType(tmpl.type);
      setBSeverity(tmpl.severity);
      setBMessage(tmpl.defaultMessage);
    }
  };

  const saveCustomTemplate = () => {
    if (!newTemplateName.trim() || !bType.trim()) return;
    const newTmpl: BroadcastTemplate = {
      id: `tmpl_${Date.now()}`,
      name: newTemplateName.trim(),
      type: bType.trim(),
      severity: bSeverity,
      defaultMessage: bMessage.trim(),
      custom: true,
    };
    const updated = [...customTemplates, newTmpl];
    setCustomTemplates(updated);
    localStorage.setItem('customBroadcastTemplates', JSON.stringify(updated));
    setIsSavingTemplate(false);
    setNewTemplateName('');
    setSelectedTemplate(newTmpl.id);
    showToast({ title: `Template "${newTmpl.name}" saved`, tone: 'success' });
  };

  const deleteCustomTemplate = (id: string) => {
    const updated = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(updated);
    localStorage.setItem('customBroadcastTemplates', JSON.stringify(updated));
    handleTemplateChange('evac');
    showToast({ title: 'Custom template deleted', tone: 'info' });
  };

  const handleSendBroadcast = async () => {
    if (!bType.trim()) return;
    setIsSending(true);
    const id = `bdc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const payload: EmergencyBroadcast = {
      id,
      type: bType.trim(),
      severity: bSeverity,
      message: bMessage.trim(),
      timestamp: Date.now(),
      senderId: isSandbox ? 'admin_cmd' : auth.currentUser?.uid || 'Admin',
      senderName: 'Global Command Center',
      ...(attachGps && userLocation ? { location: userLocation } : {}),
    };

    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          broadcasts: [payload, ...prev.broadcasts],
          operationLogs: [
            {
              id: `log_${Date.now()}`,
              code: 'CMD-TX',
              category: 'BROADCAST',
              message: `Global ${bSeverity} broadcast dispatched: ${payload.type}`,
              timestamp: Date.now(),
              actor: 'Command Admin',
            },
            ...prev.operationLogs,
          ],
        }));
      } else {
        await setDoc(doc(collection(db, 'broadcasts'), id), payload);
      }
      setIsConfirming(false);
      setHasExplicitlyConfirmed(false);
      handleTemplateChange('evac');
      recordSecurityEvent({
        action: 'GLOBAL_BROADCAST',
        detail: `Dispatched ${payload.severity} broadcast: ${payload.type}`,
        severity: payload.severity === 'Critical' ? 'critical' : 'warning',
        isSandbox,
      });
      showToast({ title: 'Global Emergency Broadcast Dispatched', tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, 'broadcasts');
      showToast({ title: 'Broadcast failed', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setIsSending(false);
    }
  };

  const persistSystemConfig = async (patch: Partial<SystemConfig>, key: string) => {
    setSavingConfig(key);
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          systemConfig: { ...prev.systemConfig, ...patch },
        }));
      } else {
        await setDoc(doc(db, 'resources', 'system_config'), patch, { merge: true });
      }
      setTimeout(() => setSavingConfig(null), 900);
    } catch (err) {
      setSavingConfig(null);
      const info = handleFirestoreError(err, OperationType.WRITE, 'resources/system_config');
      showToast({ title: 'Config update failed', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleClearAlert = async (id: string) => {
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          broadcasts: prev.broadcasts.filter((b) => b.id !== id),
        }));
      } else {
        await deleteDoc(doc(db, 'broadcasts', id));
      }
      if (monitoringAlertId === id) setMonitoringAlertId(null);
      showToast({ title: 'Broadcast cleared', tone: 'info' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.DELETE, `broadcasts/${id}`);
      showToast({ title: 'Failed to clear alert', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleClearIncident = async (id: string) => {
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          patients: prev.patients.filter((p) => p.id !== id),
        }));
      } else {
        await deleteDoc(doc(db, 'triage_records', id));
      }
      showToast({ title: 'Incident removed', tone: 'info' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.DELETE, `triage_records/${id}`);
      showToast({ title: 'Failed to remove incident', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleClearAllAlerts = async () => {
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({ ...prev, broadcasts: [] }));
      } else {
        await Promise.all(activeBroadcasts.map((a) => deleteDoc(doc(db, 'broadcasts', a.id))));
      }
      setMonitoringAlertId(null);
      setIsConfirmingClearAll(false);
      showToast({ title: 'All active broadcasts cleared', tone: 'info' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.DELETE, 'broadcasts');
      showToast({ title: 'Failed to clear all broadcasts', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleAssignResponderSubmit = async (incidentId: string) => {
    const rid = responderIdInput.trim();
    if (!rid) return;
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          patients: prev.patients.map((p) =>
            p.id === incidentId
              ? { ...p, assignedResponderId: rid, status: 'Dispatched', lastUpdatedAt: Date.now() }
              : p
          ),
        }));
      } else {
        await setDoc(
          doc(db, 'triage_records', incidentId),
          { assignedResponderId: rid, status: 'Dispatched', lastUpdatedAt: Date.now() },
          { merge: true }
        );
      }
      setAssigningResponderFor(null);
      setResponderIdInput('');
      showToast({ title: `Dispatched ${rid}`, tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, `triage_records/${incidentId}`);
      showToast({ title: 'Dispatch failed', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleSetUserVerified = async (userId: string, verified: boolean) => {
    setVerifyingUserId(userId);
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          responders: prev.responders.map((u) => (u.id === userId ? { ...u, verified } : u)),
        }));
      } else {
        await updateDoc(doc(db, 'users', userId), { verified });
      }
      recordSecurityEvent({
        action: verified ? 'RESPONDER_VERIFIED' : 'RESPONDER_REVOKED',
        detail: `Admin set verified=${verified} for responder UID ${userId}.`,
        severity: verified ? 'info' : 'warning',
        isSandbox,
      });
      showToast({
        title: verified ? 'Responder Verified' : 'Responder Privileges Revoked',
        tone: verified ? 'success' : 'warning',
      });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
      showToast({ title: 'Verification update failed', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setVerifyingUserId(null);
    }
  };

  const filteredResponders = responderUsers.filter((u) => {
    if (responderFilter === 'pending' && u.verified) return false;
    if (responderFilter === 'verified' && !u.verified) return false;
    if (!responderSearch.trim()) return true;
    const q = responderSearch.toLowerCase();
    return (
      (u.fullName || '').toLowerCase().includes(q) ||
      (u.accessKey || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  const selectedCustomTemplate = customTemplates.find((t) => t.id === selectedTemplate);
  const pendingCount = responderUsers.filter((u) => !u.verified).length;

  const handleFetchCapFeed = async (source: 'noaa' | 'ndma') => {
    setCapLoading(true);
    setCapError(null);
    setCapAlerts([]);
    try {
      const res = await fetch(`/api/cap-feed?source=${source}`);
      const data = (await res.json()) as { ok?: boolean; alerts?: CapParsedAlert[]; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Feed returned HTTP ${res.status}`);
      }
      setCapAlerts(data.alerts || []);
      if ((data.alerts || []).length === 0) {
        setCapError('No active alerts returned by this agency feed.');
      }
    } catch (err) {
      setCapError(err instanceof Error ? err.message : 'Unable to reach agency CAP feed.');
    } finally {
      setCapLoading(false);
    }
  };

  const handleParseCapXml = () => {
    setCapError(null);
    try {
      const parsed = parseCapXmlFeed(capXmlInput);
      setCapAlerts(parsed);
      showToast({
        title: `Parsed ${parsed.length} CAP 1.2 alert(s)`,
        tone: 'success',
      });
    } catch (err) {
      setCapAlerts([]);
      setCapError(err instanceof Error ? err.message : 'Invalid CAP XML.');
    }
  };

  const handleLoadCapIntoComposer = (alert: CapParsedAlert) => {
    setSelectedTemplate('custom_new');
    setBType(alert.event.slice(0, 100));
    setBSeverity(mapCapSeverityToBroadcast(alert.severity));
    setBMessage(
      [
        alert.headline !== alert.event ? alert.headline : '',
        alert.areaDesc ? `Area: ${alert.areaDesc}` : '',
        alert.instruction || alert.description,
      ]
        .filter(Boolean)
        .join(' — ')
        .slice(0, 600)
    );
    setShowCapModal(false);
    showToast({ title: 'CAP alert loaded into Broadcast Composer', tone: 'info' });
  };

  const handlePublishCapDirectly = async (alert: CapParsedAlert) => {
    const broadcast = capAlertToBroadcast(alert);
    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          broadcasts: [broadcast, ...prev.broadcasts],
        }));
      } else {
        await setDoc(doc(collection(db, 'broadcasts'), broadcast.id), {
          ...broadcast,
          senderId: auth.currentUser?.uid || 'Admin',
        });
      }
      await recordSecurityEvent({
        action: 'CAP_ALERT_IMPORTED',
        detail: `Published official CAP 1.2 alert "${alert.event}" (${alert.severity}) from ${alert.sender}.`,
        severity: broadcast.severity === 'Critical' ? 'critical' : 'warning',
        isSandbox,
      });
      setShowCapModal(false);
      showToast({ title: `Published CAP Alert: ${alert.event}`, tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, 'broadcasts');
      showToast({ title: 'CAP publish failed', description: info.friendlyMessage, tone: 'error' });
    }
  };

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-text flex items-center gap-3">
            <ShieldAlert className="w-7 h-7 text-accent" />
            Global Command Center
          </h1>
          <p className="text-xs text-text-muted mt-1">
            Responder verification, global emergency dispatch, AI strictness governance, and tactical oversight.
          </p>
        </div>
        {isSandbox && (
          <NeuButton
            variant="neu-flat"
            className="px-3 py-2 text-[11px]"
            onClick={() => {
              resetSandboxData(userLocation || undefined);
              showToast({ title: 'Sandbox data reset to baseline scenario', tone: 'info' });
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Sandbox Data
          </NeuButton>
        )}
      </header>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <NeuCard className="p-4 flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-accent/12 text-accent border border-accent/25">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-2xl font-display font-extrabold text-text">{totalUsersCount}</p>
            <p className="text-[11px] font-mono uppercase text-text-muted">Registered Users</p>
          </div>
        </NeuCard>

        <NeuCard className="p-4 flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-red-500/12 text-red-500 border border-red-500/25">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <p className="text-2xl font-display font-extrabold text-text">{activeIncidents.length}</p>
            <p className="text-[11px] font-mono uppercase text-text-muted">Critical ESI 1–2</p>
          </div>
        </NeuCard>

        <NeuCard className="p-4 flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-amber-500/12 text-amber-500 border border-amber-500/25">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <p className="text-2xl font-display font-extrabold text-text">{activeBroadcasts.length}</p>
            <p className="text-[11px] font-mono uppercase text-text-muted">Active Broadcasts</p>
          </div>
        </NeuCard>

        <NeuCard className="p-4 flex items-center gap-3.5">
          <div
            className={`p-2.5 rounded-xl border ${
              dbStatus === 'online'
                ? 'bg-emerald-500/12 text-emerald-500 border-emerald-500/25'
                : 'bg-red-500/12 text-red-500 border-red-500/25'
            }`}
          >
            {dbStatus === 'online' ? <Database className="w-5 h-5" /> : <ServerCrash className="w-5 h-5 animate-pulse" />}
          </div>
          <div>
            <p className={`text-2xl font-display font-extrabold ${dbStatus === 'online' ? 'text-text' : 'text-red-500'}`}>
              {isSandbox ? 'LOCAL' : dbStatus === 'online' ? 'ONLINE' : 'OFFLINE'}
            </p>
            <p className="text-[11px] font-mono uppercase text-text-muted">
              {pendingCount > 0 ? `${pendingCount} Pending Verify` : 'All Verified'}
            </p>
          </div>
        </NeuCard>
      </div>

      {/* Main Command Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Broadcast Composer + System Config */}
        <div className="lg:col-span-5 space-y-6">
          <NeuCard className="space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-base font-display font-bold text-text flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-accent" /> Emergency Broadcast Composer
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCapError(null);
                    setShowCapModal(true);
                  }}
                  className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer font-semibold"
                >
                  <Globe className="w-3.5 h-3.5" /> Import CAP 1.2
                </button>
                {selectedCustomTemplate && (
                  <button
                    type="button"
                    onClick={() => deleteCustomTemplate(selectedCustomTemplate.id)}
                    className="text-xs text-red-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                )}
                {!isSavingTemplate && (
                  <button
                    type="button"
                    onClick={() => setIsSavingTemplate(true)}
                    className="text-xs text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Save Template
                  </button>
                )}
              </div>
            </div>

            {isSavingTemplate && (
              <div className="p-3 rounded-xl bg-accent/10 border border-accent/25 flex gap-2">
                <input
                  type="text"
                  placeholder="Template name..."
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  className="glass-input py-1.5 text-xs flex-1"
                />
                <NeuButton variant="primary" onClick={saveCustomTemplate} className="px-3 py-1.5 text-[11px]">
                  Save
                </NeuButton>
                <NeuButton variant="neu-flat" onClick={() => setIsSavingTemplate(false)} className="px-2.5 py-1.5 text-[11px]">
                  Cancel
                </NeuButton>
              </div>
            )}

            <div>
              <label htmlFor="admin-tmpl" className="block text-[11px] font-mono uppercase text-text-muted mb-1">
                Template
              </label>
              <select
                id="admin-tmpl"
                value={selectedTemplate}
                onChange={(e) => handleTemplateChange(e.target.value)}
                className="glass-input text-sm py-2"
              >
                {allTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="admin-btype" className="block text-[11px] font-mono uppercase text-text-muted mb-1">
                  Category
                </label>
                <input
                  id="admin-btype"
                  type="text"
                  value={bType}
                  onChange={(e) => setBType(e.target.value)}
                  placeholder="e.g. Evacuation"
                  className="glass-input text-sm py-2"
                />
              </div>
              <div>
                <label htmlFor="admin-bsev" className="block text-[11px] font-mono uppercase text-text-muted mb-1">
                  Severity
                </label>
                <select
                  id="admin-bsev"
                  value={bSeverity}
                  onChange={(e) => setBSeverity(e.target.value as EmergencyBroadcast['severity'])}
                  className="glass-input text-sm py-2"
                >
                  <option value="Low">Low (Advisory)</option>
                  <option value="Medium">Medium (Caution)</option>
                  <option value="High">High (Immediate)</option>
                  <option value="Critical">Critical (Catastrophic)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="admin-bmsg" className="block text-[11px] font-mono uppercase text-text-muted mb-1">
                Public Instructions
              </label>
              <textarea
                id="admin-bmsg"
                value={bMessage}
                onChange={(e) => setBMessage(e.target.value)}
                placeholder="Enter authoritative guidance for citizens and responders..."
                className="glass-input text-sm h-24 resize-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={attachGps}
                onChange={(e) => setAttachGps(e.target.checked)}
                className="w-4 h-4"
              />
              Tag with command GPS coordinates (triggers 5 km proximity highlight)
            </label>

            <NeuButton
              variant="danger"
              className="w-full"
              disabled={!bType.trim() || !bMessage.trim()}
              onClick={() => setIsConfirming(true)}
            >
              <Send className="w-4 h-4" /> Review &amp; Dispatch Broadcast
            </NeuButton>
          </NeuCard>

          {/* System Governance Config */}
          <NeuCard className="space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-base font-display font-bold text-text flex items-center gap-2">
                <Settings className="w-5 h-5 text-accent" /> AI &amp; Dispatch Governance
              </h2>
              {savingConfig && (
                <span className="text-xs text-emerald-500 font-mono flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Saved
                </span>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-text">AI Triage Strictness</p>
                  <p className="text-xs text-text-muted">Applies live to both Local Gemma &amp; Cloud Gemini triage</p>
                </div>
                <span className="text-xs font-mono font-bold text-accent uppercase">
                  {systemConfig.triageStrictness}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                {(['Lenient', 'Standard', 'Strict'] as TriageStrictness[]).map((level) => (
                  <NeuButton
                    key={level}
                    active={systemConfig.triageStrictness === level}
                    onClick={() => persistSystemConfig({ triageStrictness: level }, 'strictness')}
                    className="py-2 text-[11px]"
                  >
                    {level}
                  </NeuButton>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-3 border-t border-border">
              <div>
                <p className="text-sm font-bold text-text">Auto-Dispatch Recon on ESI 1</p>
                <p className="text-xs text-text-muted">Immediately flags ESI Level 1 SOS cases as Dispatched (Recon)</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={systemConfig.autoDispatch}
                onClick={() =>
                  persistSystemConfig({ autoDispatch: !systemConfig.autoDispatch }, 'autodispatch')
                }
                className={`w-12 h-6 rounded-full relative transition-colors cursor-pointer shrink-0 border ${
                  systemConfig.autoDispatch
                    ? 'bg-accent border-accent'
                    : 'bg-surface-inset border-border-strong'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    systemConfig.autoDispatch ? 'left-[26px]' : 'left-[3px]'
                  }`}
                />
              </button>
            </div>
          </NeuCard>
        </div>

        {/* Right: Active Broadcasts & Critical Incidents + Responder Verification */}
        <div className="lg:col-span-7 space-y-6">
          <NeuCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <h2 className="text-base font-display font-bold text-text">
                Active Broadcasts &amp; Critical Incidents
              </h2>
              {activeBroadcasts.length > 0 &&
                (isConfirmingClearAll ? (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={handleClearAllAlerts}
                      className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold cursor-pointer"
                    >
                      Confirm Clear All ({activeBroadcasts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsConfirmingClearAll(false)}
                      className="text-text-muted hover:text-text cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsConfirmingClearAll(true)}
                    className="text-xs font-mono font-bold text-red-500 hover:underline cursor-pointer"
                  >
                    Clear All Broadcasts
                  </button>
                ))}
            </div>

            {activeBroadcasts.length === 0 && activeIncidents.length === 0 ? (
              <p className="text-sm text-text-muted italic py-4 text-center">
                No active broadcasts or critical ESI 1–2 incidents.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                {activeBroadcasts.map((b) => {
                  const isMon = monitoringAlertId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`p-3 rounded-xl border transition-all ${
                        isMon ? 'border-accent bg-accent/8' : 'border-border bg-surface-inset/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              b.severity === 'Critical'
                                ? 'bg-red-500'
                                : b.severity === 'High'
                                  ? 'bg-orange-500'
                                  : b.severity === 'Medium'
                                    ? 'bg-amber-500'
                                    : 'bg-sky-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-text truncate">{b.type} · Broadcast</p>
                            <p className="text-[11px] font-mono text-text-muted">
                              {b.severity} · {formatRelativeTime(b.timestamp)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setMonitoringAlertId(isMon ? null : b.id)}
                            className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                              isMon
                                ? 'bg-accent text-accent-fg border-accent'
                                : 'bg-surface border-border text-text-muted hover:text-text'
                            }`}
                          >
                            {isMon ? 'Hide' : 'Inspect'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleClearAlert(b.id)}
                            aria-label={`Clear broadcast ${b.type}`}
                            className="p-1.5 text-text-muted hover:text-red-500 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      {b.message && (
                        <p className={`text-xs text-text-muted mt-2 pl-5 ${isMon ? '' : 'line-clamp-1'}`}>
                          {b.message}
                        </p>
                      )}
                    </div>
                  );
                })}

                {activeIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="p-3 rounded-xl border border-red-500/25 bg-red-500/5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded bg-red-600 text-white">
                          ESI {inc.esiScore}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-text truncate">{inc.specialty || 'Emergency'}</p>
                          <p className="text-[11px] font-mono text-text-muted">
                            #{inc.id.slice(0, 8)} · {formatRelativeTime(inc.timestamp)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {inc.assignedResponderId ? (
                          <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                            {inc.assignedResponderName || inc.assignedResponderId}
                          </span>
                        ) : assigningResponderFor === inc.id ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={responderIdInput}
                              onChange={(e) => setResponderIdInput(e.target.value)}
                              placeholder="Unit / UID"
                              className="glass-input py-1 px-2 text-xs w-28 font-mono"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleAssignResponderSubmit(inc.id);
                                if (e.key === 'Escape') setAssigningResponderFor(null);
                              }}
                            />
                            <NeuButton
                              variant="primary"
                              className="px-2.5 py-1 text-[10px]"
                              onClick={() => handleAssignResponderSubmit(inc.id)}
                            >
                              Send
                            </NeuButton>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAssigningResponderFor(inc.id);
                              setResponderIdInput('');
                            }}
                            className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-accent/15 text-accent border border-accent/30 hover:bg-accent hover:text-accent-fg transition-colors cursor-pointer"
                          >
                            Assign Unit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleClearIncident(inc.id)}
                          aria-label={`Remove incident ${inc.id}`}
                          className="p-1.5 text-text-muted hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-text-muted line-clamp-2">{inc.symptoms}</p>
                  </div>
                ))}
              </div>
            )}
          </NeuCard>

          {/* Responder Verification Queue */}
          <NeuCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
              <h2 className="text-base font-display font-bold text-text flex items-center gap-2">
                <Users className="w-5 h-5 text-accent" /> Responder Verification Queue
              </h2>
              <div className="flex gap-1 bg-surface-inset p-1 rounded-xl border border-border">
                {(['all', 'pending', 'verified'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setResponderFilter(tab)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize cursor-pointer ${
                      responderFilter === tab ? 'bg-accent text-accent-fg' : 'text-text-muted hover:text-text'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <label htmlFor="admin-resp-search" className="sr-only">Search responders</label>
              <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                id="admin-resp-search"
                type="search"
                value={responderSearch}
                onChange={(e) => setResponderSearch(e.target.value)}
                placeholder="Search by name, license/key, or role..."
                className="glass-input pl-9 py-2 text-xs"
              />
            </div>

            {filteredResponders.length === 0 ? (
              <p className="text-xs text-text-muted italic py-3 text-center">
                No responder accounts match this filter.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredResponders.map((u) => {
                  const verified = u.verified === true;
                  return (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-border bg-surface-inset/50"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-text">
                          {u.fullName || 'Unnamed Responder'}{' '}
                          <span className="text-xs font-mono text-accent">({u.role})</span>
                        </p>
                        <p className="text-xs font-mono text-text-muted truncate">
                          Credential: <strong className="text-text">{u.accessKey || 'None'}</strong>
                          {u.email ? ` · ${u.email}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[10px] font-mono font-bold uppercase px-2 py-1 rounded border ${
                            verified
                              ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                              : 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/30'
                          }`}
                        >
                          {verified ? 'Verified' : 'Pending'}
                        </span>
                        <NeuButton
                          variant={verified ? 'neu-flat' : 'primary'}
                          disabled={verifyingUserId === u.id}
                          onClick={() => handleSetUserVerified(u.id, !verified)}
                          className={`px-3 py-1.5 text-[11px] ${
                            verified ? 'text-red-500 border-red-500/30 hover:bg-red-500/10' : ''
                          }`}
                        >
                          {verifyingUserId === u.id ? 'Saving...' : verified ? 'Revoke' : 'Verify'}
                        </NeuButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </NeuCard>
        </div>
      </div>

      {/* Tactical Action Map */}
      <NeuCard className="space-y-3">
        <h2 className="text-base font-display font-bold text-text flex items-center gap-2">
          <Activity className="w-5 h-5 text-accent" /> Global Tactical Action Map
        </h2>
        <MapView
          className="h-[420px]"
          userLocation={userLocation}
          isSandbox={isSandbox}
          onItemAction={(id, type) => {
            if (type === 'incident') {
              setAssigningResponderFor(id);
              setResponderIdInput('');
              showToast({
                title: `Ready to assign unit to #${id.slice(0, 8)}`,
                description: 'Enter Responder Unit ID in the Critical Incidents list above.',
                tone: 'info',
              });
            }
          }}
          actionLabel="Dispatch Unit"
        />
      </NeuCard>

      {/* Native <dialog> Broadcast Dispatch Confirmation */}
      <ModalDialog
        open={isConfirming}
        onClose={() => {
          setIsConfirming(false);
          setHasExplicitlyConfirmed(false);
        }}
        title="Confirm Global Emergency Broadcast"
        subtitle="Interrupts all active connected operators"
        icon={<AlertTriangle className="w-6 h-6 text-red-500" />}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-surface-inset border border-border text-sm space-y-1.5">
            <p>
              <strong>Category:</strong> {bType}
            </p>
            <p>
              <strong>Severity:</strong>{' '}
              <span className={bSeverity === 'Critical' ? 'text-red-500 font-bold' : 'font-semibold'}>
                {bSeverity}
              </span>
            </p>
            <p className="text-text-muted pt-1 border-t border-border">{bMessage}</p>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-text cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hasExplicitlyConfirmed}
              onChange={(e) => setHasExplicitlyConfirmed(e.target.checked)}
              className="w-4 h-4 mt-0.5"
            />
            <span>I explicitly authorize transmitting this emergency broadcast to active operators.</span>
          </label>

          <div className="flex gap-3 pt-1">
            <NeuButton
              variant="neu-flat"
              className="flex-1"
              autoFocus
              onClick={() => {
                setIsConfirming(false);
                setHasExplicitlyConfirmed(false);
              }}
            >
              Cancel
            </NeuButton>
            <NeuButton
              variant="danger"
              className="flex-1"
              disabled={isSending || !hasExplicitlyConfirmed}
              onClick={handleSendBroadcast}
            >
              {isSending ? 'Transmitting...' : 'Dispatch Now'}
            </NeuButton>
          </div>
        </div>
      </ModalDialog>

      {/* OASIS CAP 1.2 Agency Alert Import Modal */}
      <ModalDialog
        open={showCapModal}
        onClose={() => setShowCapModal(false)}
        title="Import Official CAP 1.2 Agency Alert"
        subtitle="Pull live NOAA/NWS or India NDMA Sachet feeds, or paste XXE-safe CAP XML"
        icon={<Globe className="w-5 h-5 text-emerald-500" />}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <NeuButton
              variant="primary"
              className="px-3.5 py-2 text-[11px]"
              disabled={capLoading}
              onClick={() => handleFetchCapFeed('noaa')}
            >
              {capLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
              Fetch NOAA / NWS Alerts
            </NeuButton>
            <NeuButton
              variant="neu-flat"
              className="px-3.5 py-2 text-[11px]"
              disabled={capLoading}
              onClick={() => handleFetchCapFeed('ndma')}
            >
              {capLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5 text-amber-500" />}
              Fetch India NDMA Sachet
            </NeuButton>
          </div>

          <div className="space-y-2 pt-2 border-t border-border">
            <label htmlFor="admin-cap-xml" className="block text-[11px] font-mono uppercase text-text-muted">
              Or Paste Raw OASIS CAP 1.2 XML (Works Offline · XXE Protected)
            </label>
            <textarea
              id="admin-cap-xml"
              value={capXmlInput}
              onChange={(e) => setCapXmlInput(e.target.value)}
              placeholder="<alert><identifier>...</identifier><info><event>Flash Flood Warning</event><severity>Extreme</severity>...</info></alert>"
              className="glass-input h-28 text-xs font-mono resize-none"
            />
            <NeuButton
              variant="neu-flat"
              className="px-3 py-1.5 text-[11px]"
              disabled={!capXmlInput.trim()}
              onClick={handleParseCapXml}
            >
              <Upload className="w-3.5 h-3.5 text-accent" /> Parse CAP XML
            </NeuButton>
          </div>

          {capError && (
            <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-500">
              {capError}
            </div>
          )}

          {capAlerts.length > 0 && (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1 pt-2 border-t border-border">
              {capAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="p-3 rounded-xl border border-border bg-surface-inset/60 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full ${
                          alert.severity === 'Extreme'
                            ? 'bg-red-600 text-white'
                            : alert.severity === 'Severe'
                              ? 'bg-orange-500 text-white'
                              : alert.severity === 'Moderate'
                                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                                : 'bg-sky-500/20 text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {alert.severity}
                      </span>
                      <span className="font-bold text-text truncate">{alert.event}</span>
                    </div>
                    <span className="text-[10px] font-mono text-text-muted">{alert.sender}</span>
                  </div>
                  <p className="text-text-muted line-clamp-2">{alert.headline || alert.description}</p>
                  {alert.areaDesc && (
                    <p className="text-[10px] font-mono text-text-muted truncate">Area: {alert.areaDesc}</p>
                  )}
                  <div className="flex gap-2 pt-1">
                    <NeuButton
                      variant="neu-flat"
                      className="px-2.5 py-1 text-[10px]"
                      onClick={() => handleLoadCapIntoComposer(alert)}
                    >
                      Load into Composer
                    </NeuButton>
                    <NeuButton
                      variant="danger"
                      className="px-2.5 py-1 text-[10px]"
                      onClick={() => handlePublishCapDirectly(alert)}
                    >
                      Publish Broadcast
                    </NeuButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ModalDialog>
    </div>
  );
}
