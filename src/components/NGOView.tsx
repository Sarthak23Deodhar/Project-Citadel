import React, { useState, useEffect } from 'react';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import { ModalDialog } from './ModalDialog';
import {
  CloudUpload,
  Activity,
  Package,
  CheckCircle2,
  Map as MapIcon,
  History,
  RefreshCcw,
  AlertTriangle,
  Radio,
  Download,
  Plus,
  Trash2,
  Copy,
  Check,
  MapPin,
} from 'lucide-react';
import { motion } from 'motion/react';
import { doc, onSnapshot, setDoc, collection, query, where, orderBy, limit } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { showToast } from '../lib/toast';
import { MapView } from './MapView';
import { buildDefaultMapAssets, subscribeSandbox, updateSandbox } from '../lib/localDemoStore';
import { formatRelativeTime } from '../lib/geo';
import { buildFhirBatchBundle, downloadFhirJson } from '../lib/fhirExport';
import type { EmergencyBroadcast, MapAsset, OperationLogEntry, PatientRecord } from '../types';

interface NGOViewProps {
  patients: PatientRecord[];
  canManage?: boolean;
  userLocation?: { lat: number; lng: number } | null;
  isSandbox?: boolean;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function NGOView({
  patients,
  canManage = true,
  userLocation,
  isSandbox = false,
}: NGOViewProps) {
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastPacket, setLastPacket] = useState<{ json: string; bytes: number } | null>(null);
  const [copiedPacket, setCopiedPacket] = useState(false);

  const [bloodLevel, setBloodLevel] = useState(22);
  const [oxygenLevel, setOxygenLevel] = useState(64);
  const [rationsLevel, setRationsLevel] = useState(84);

  const [dbSyncStatus, setDbSyncStatus] = useState<'synced' | 'syncing' | 'error'>('synced');
  const [operationLogs, setOperationLogs] = useState<OperationLogEntry[]>([]);
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [mapAssets, setMapAssets] = useState<MapAsset[]>(() =>
    buildDefaultMapAssets(userLocation?.lat, userLocation?.lng)
  );
  const [selectedAsset, setSelectedAsset] = useState<MapAsset | null>(null);
  const [resourceDetail, setResourceDetail] = useState<{ name: string; value: number } | null>(null);

  // Broadcast Modal state
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastType, setBroadcastType] = useState('Medical Supply Drop');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastSeverity, setBroadcastSeverity] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('High');
  const [attachGps, setAttachGps] = useState(true);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [criticalIncidents, setCriticalIncidents] = useState<EmergencyBroadcast[]>([]);

  // Add Map Asset Modal state
  const [showAddAssetModal, setShowAddAssetModal] = useState(false);
  const [assetKind, setAssetKind] = useState<'depot' | 'safezone'>('depot');
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<'Medical' | 'Food' | 'Equipment' | 'Shelter'>('Medical');
  const [assetCapacity, setAssetCapacity] = useState('');
  const [assetContact, setAssetContact] = useState('');

  useEffect(() => {
    if (isSandbox) {
      return subscribeSandbox((s) => {
        setBloodLevel(s.resources.bloodLevel);
        setOxygenLevel(s.resources.oxygenLevel);
        setRationsLevel(s.resources.rationsLevel);
        setOperationLogs(s.operationLogs);
        setMapAssets(s.mapAssets);
        setCriticalIncidents(s.broadcasts.filter((b) => b.severity === 'Critical').slice(0, 3));
        setDbSyncStatus('synced');
      });
    }

    const unsubRes = onSnapshot(
      doc(db, 'resources', 'ngo_hq'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (typeof data.bloodLevel === 'number') setBloodLevel(data.bloodLevel);
          if (typeof data.oxygenLevel === 'number') setOxygenLevel(data.oxygenLevel);
          if (typeof data.rationsLevel === 'number') setRationsLevel(data.rationsLevel);
          if (Array.isArray(data.operationLogs)) setOperationLogs(data.operationLogs as OperationLogEntry[]);
          setDbSyncStatus('synced');
        }
      },
      (error) => {
        setDbSyncStatus('error');
        handleFirestoreError(error, OperationType.GET, 'resources/ngo_hq', { silent: true });
      }
    );

    const unsubAssets = onSnapshot(
      doc(db, 'resources', 'map_assets'),
      (docSnap) => {
        if (docSnap.exists() && Array.isArray(docSnap.data().assets)) {
          setMapAssets(docSnap.data().assets as MapAsset[]);
        }
      },
      () => {
        // fallback defaults
      }
    );

    const q = query(
      collection(db, 'broadcasts'),
      where('severity', '==', 'Critical'),
      orderBy('timestamp', 'desc'),
      limit(3)
    );
    const unsubBroadcasts = onSnapshot(
      q,
      (snapshot) => {
        const list: EmergencyBroadcast[] = [];
        snapshot.forEach((docSnap) => {
          list.push({ ...(docSnap.data() as EmergencyBroadcast), id: docSnap.id });
        });
        setCriticalIncidents(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'broadcasts', { silent: true })
    );

    return () => {
      unsubRes();
      unsubAssets();
      unsubBroadcasts();
    };
  }, [isSandbox]);

  const appendLog = async (entry: Omit<OperationLogEntry, 'id' | 'timestamp'>) => {
    const newEntry: OperationLogEntry = {
      ...entry,
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      timestamp: Date.now(),
    };
    const nextLogs = [newEntry, ...operationLogs].slice(0, 25);
    setOperationLogs(nextLogs);

    if (isSandbox) {
      updateSandbox((prev) => ({ ...prev, operationLogs: [newEntry, ...prev.operationLogs].slice(0, 25) }));
      return;
    }

    if (canManage) {
      await setDoc(doc(db, 'resources', 'ngo_hq'), { operationLogs: nextLogs }, { merge: true }).catch(() => {});
    }
  };

  const handleResourceChange = (key: 'bloodLevel' | 'oxygenLevel' | 'rationsLevel', val: number) => {
    if (!canManage) {
      showToast({
        title: 'Verification required',
        description: 'Admin verification is required to modify NGO supply levels.',
        tone: 'warning',
      });
      return;
    }

    const clamped = Math.min(100, Math.max(0, Math.round(val)));
    if (key === 'bloodLevel') setBloodLevel(clamped);
    if (key === 'oxygenLevel') setOxygenLevel(clamped);
    if (key === 'rationsLevel') setRationsLevel(clamped);

    if (isSandbox) {
      updateSandbox((prev) => ({
        ...prev,
        resources: { ...prev.resources, [key]: clamped },
      }));
      return;
    }

    setDbSyncStatus('syncing');
    setDoc(doc(db, 'resources', 'ngo_hq'), { [key]: clamped }, { merge: true })
      .then(() => setDbSyncStatus('synced'))
      .catch((error) => {
        setDbSyncStatus('error');
        const info = handleFirestoreError(error, OperationType.WRITE, 'resources/ngo_hq');
        showToast({ title: 'Inventory update failed', description: info.friendlyMessage, tone: 'error' });
      });
  };

  const runSatelliteFailoverSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(15);

    // Build an authentic <= 1 KB compressed emergency telemetry packet
    const criticalList = patients
      .filter((p) => p.esiScore <= 2 && p.status !== 'Resolved')
      .slice(0, 5)
      .map((p) => ({
        i: p.id.slice(0, 6),
        e: p.esiScore,
        s: p.status[0],
        g: p.location ? [Number(p.location.lat.toFixed(3)), Number(p.location.lng.toFixed(3))] : null,
      }));

    const packetObj = {
      v: 2,
      ts: Math.floor(Date.now() / 1000),
      inv: { b: bloodLevel, o: oxygenLevel, r: rationsLevel },
      tot: patients.length,
      crit: criticalList,
    };

    const json = JSON.stringify(packetObj);
    const bytes = new TextEncoder().encode(json).length;

    await new Promise((r) => setTimeout(r, 350));
    setSyncProgress(65);
    await new Promise((r) => setTimeout(r, 350));
    setSyncProgress(100);
    setLastPacket({ json, bytes });

    await appendLog({
      code: `SAT-${String(operationLogs.length + 1).padStart(2, '0')}`,
      category: 'SYNC',
      message: `Satellite failover packet compiled (${bytes} B / 1024 B) — ${criticalList.length} critical beacons.`,
      actor: 'NGO HQ',
    });

    showToast({
      title: '1KB Satellite Packet Ready',
      description: `Serialized ${bytes} bytes (${Math.round((bytes / 1024) * 100)}% of 1KB burst budget).`,
      tone: 'success',
    });

    setTimeout(() => {
      setSyncing(false);
      setSyncProgress(0);
    }, 1200);
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastType.trim()) return;
    setSendingBroadcast(true);

    const id = `ngo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: EmergencyBroadcast = {
      id,
      type: broadcastType.trim(),
      message: broadcastMessage.trim() || `${broadcastType} alert issued by NGO Logistics.`,
      severity: broadcastSeverity,
      timestamp: Date.now(),
      senderId: isSandbox ? 'ngo_hq' : auth.currentUser?.uid || 'NGO',
      senderName: 'NGO Relief Command',
      ...(attachGps && userLocation ? { location: userLocation } : {}),
    };

    try {
      if (isSandbox) {
        updateSandbox((prev) => ({
          ...prev,
          broadcasts: [payload, ...prev.broadcasts],
        }));
      } else {
        await setDoc(doc(collection(db, 'broadcasts'), id), payload);
      }

      await appendLog({
        code: 'BDC-TX',
        category: 'BROADCAST',
        message: `Issued ${broadcastSeverity} broadcast: ${payload.type}`,
        actor: 'NGO Command',
      });

      setShowBroadcastModal(false);
      setBroadcastMessage('');
      showToast({ title: 'Emergency Broadcast Transmitted', tone: 'success' });
    } catch (error) {
      const info = handleFirestoreError(error, OperationType.WRITE, 'broadcasts');
      showToast({ title: 'Broadcast failed', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setSendingBroadcast(false);
    }
  };

  const handleAddMapAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !assetName.trim()) return;

    const baseLat = userLocation?.lat ?? 18.5204;
    const baseLng = userLocation?.lng ?? 73.8567;
    const newAsset: MapAsset = {
      id: `${assetKind}_${Date.now().toString(36)}`,
      kind: assetKind,
      name: assetName.trim(),
      category: assetKind === 'safezone' ? 'Shelter' : assetCategory,
      lat: Number((baseLat + (Math.random() - 0.5) * 0.014).toFixed(5)),
      lng: Number((baseLng + (Math.random() - 0.5) * 0.014).toFixed(5)),
      capacity: assetCapacity.trim() || 'Operational',
      status: 'Operational',
      contact: assetContact.trim() || 'VHF Channel 4',
      updatedAt: Date.now(),
    };

    const nextAssets = [...mapAssets, newAsset];
    setMapAssets(nextAssets);

    try {
      if (isSandbox) {
        updateSandbox((prev) => ({ ...prev, mapAssets: nextAssets }));
      } else {
        await setDoc(doc(db, 'resources', 'map_assets'), { assets: nextAssets }, { merge: true });
      }
      await appendLog({
        code: 'MAP-ADD',
        category: 'RESOURCE',
        message: `Registered ${assetKind === 'depot' ? 'Supply Depot' : 'Safe Zone'}: ${newAsset.name}.`,
        actor: 'NGO Logistics',
      });
      setAssetName('');
      setAssetCapacity('');
      setAssetContact('');
      setShowAddAssetModal(false);
      showToast({ title: `${newAsset.name} pinned on tactical map`, tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, 'resources/map_assets');
      showToast({ title: 'Could not save map asset', description: info.friendlyMessage, tone: 'error' });
    }
  };

  const handleRemoveAsset = async (assetId: string) => {
    if (!canManage) return;
    const nextAssets = mapAssets.filter((a) => a.id !== assetId);
    setMapAssets(nextAssets);
    setSelectedAsset(null);
    if (isSandbox) {
      updateSandbox((prev) => ({ ...prev, mapAssets: nextAssets }));
    } else {
      await setDoc(doc(db, 'resources', 'map_assets'), { assets: nextAssets }, { merge: true }).catch(() => {});
    }
    showToast({ title: 'Map asset removed', tone: 'info' });
  };

  const handleExportCsv = () => {
    const header = ['ID', 'Timestamp', 'ESI', 'Specialty', 'Status', 'Latitude', 'Longitude', 'Symptoms'];
    const rows = patients.map((p) => [
      p.id,
      new Date(p.timestamp).toISOString(),
      p.esiScore,
      `"${(p.specialty || '').replace(/"/g, '""')}"`,
      p.status,
      p.location?.lat ?? '',
      p.location?.lng ?? '',
      `"${p.symptoms.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`,
    ]);
    downloadFile(
      `citadel-incidents-${new Date().toISOString().slice(0, 10)}.csv`,
      [header.join(','), ...rows.map((r) => r.join(','))].join('\n'),
      'text/csv;charset=utf-8;'
    );
    showToast({ title: 'Exported Incidents CSV', description: `${patients.length} record(s) exported.`, tone: 'success' });
  };

  const handleExportGeoJson = () => {
    const features = [
      ...patients
        .filter((p) => p.location)
        .map((p) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.location!.lng, p.location!.lat] },
          properties: {
            kind: 'incident',
            id: p.id,
            esiScore: p.esiScore,
            specialty: p.specialty,
            status: p.status,
            symptoms: p.symptoms,
          },
        })),
      ...mapAssets.map((a) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [a.lng, a.lat] },
        properties: {
          kind: a.kind,
          id: a.id,
          name: a.name,
          category: a.category,
          capacity: a.capacity,
        },
      })),
    ];

    downloadFile(
      `citadel-tactical-${new Date().toISOString().slice(0, 10)}.geojson`,
      JSON.stringify({ type: 'FeatureCollection', features }, null, 2),
      'application/geo+json;charset=utf-8;'
    );
    showToast({ title: 'Exported GeoJSON Layer', description: `${features.length} map feature(s) exported.`, tone: 'success' });
  };

  const handleExportFhirBatch = () => {
    const bundle = buildFhirBatchBundle(patients);
    downloadFhirJson(
      `citadel-fhir-batch-${new Date().toISOString().slice(0, 10)}.json`,
      bundle
    );
    showToast({
      title: 'Exported HL7 FHIR R4 Batch',
      description: `${patients.length} case(s) / ${bundle.total} FHIR resource(s) exported.`,
      tone: 'success',
    });
  };

  const getResourceStatus = (level: number) => {
    if (level < 25) return { text: 'Critical', color: 'text-red-500', bg: 'bg-red-500' };
    if (level < 70) return { text: 'Moderate', color: 'text-amber-500', bg: 'bg-amber-500' };
    return { text: 'Optimal', color: 'text-emerald-500', bg: 'bg-emerald-500' };
  };

  const criticalResources: string[] = [];
  if (bloodLevel < 25) criticalResources.push('Universal Blood (O-)');
  if (oxygenLevel < 25) criticalResources.push('Oxygen Cylinders');
  if (rationsLevel < 25) criticalResources.push('Field Rations & Water');

  const visibleLogs = showAllLogs ? operationLogs : operationLogs.slice(0, 5);

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6">
      {/* Critical Depletion Banner */}
      {criticalResources.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl bg-red-600/12 border border-red-500/45 p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5 animate-pulse" />
            <div>
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                Critical Supply Depletion (&lt;25%)
              </h2>
              <p className="text-sm text-text mt-0.5">
                Immediate resupply required for: <strong>{criticalResources.join(', ')}</strong>.
              </p>
            </div>
          </div>
          <NeuButton variant="danger" className="px-3.5 py-2 text-[11px]" onClick={() => setShowBroadcastModal(true)}>
            <Radio className="w-3.5 h-3.5" /> Request Resupply Alert
          </NeuButton>
        </motion.div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display text-text font-bold tracking-tight flex items-center gap-3">
            <Activity className="text-accent w-7 h-7" /> NGO Relief &amp; Logistics Hub
          </h1>
          <p className="text-xs text-text-muted mt-1">
            Real-time inventory tracking, 1KB satellite failover packetization, and shelter coordination.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <NeuButton variant="neu-flat" className="px-3 py-2 text-[11px]" onClick={handleExportCsv}>
            <Download className="w-3.5 h-3.5" /> CSV
          </NeuButton>
          <NeuButton variant="neu-flat" className="px-3 py-2 text-[11px]" onClick={handleExportGeoJson}>
            <Download className="w-3.5 h-3.5" /> GeoJSON
          </NeuButton>
          <NeuButton variant="neu-flat" className="px-3 py-2 text-[11px]" onClick={handleExportFhirBatch}>
            <Download className="w-3.5 h-3.5 text-emerald-500" /> FHIR R4
          </NeuButton>
          <NeuButton variant="primary" className="px-3.5 py-2 text-[11px]" onClick={() => setShowBroadcastModal(true)}>
            <Radio className="w-3.5 h-3.5" /> Broadcast
          </NeuButton>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Inventory + Satellite Sync */}
        <div className="lg:col-span-5 space-y-6">
          <NeuCard className="space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="font-display text-lg font-bold text-text flex items-center gap-2">
                <Package className="text-accent w-5 h-5" /> Relief Supply Levels
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border ${
                  dbSyncStatus === 'synced'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                    : dbSyncStatus === 'syncing'
                      ? 'bg-accent/10 text-accent border-accent/25'
                      : 'bg-red-500/10 text-red-500 border-red-500/25'
                }`}
              >
                {dbSyncStatus === 'synced' && <CheckCircle2 className="w-3 h-3" />}
                {dbSyncStatus === 'syncing' && <RefreshCcw className="w-3 h-3 animate-spin" />}
                {dbSyncStatus === 'error' && <AlertTriangle className="w-3 h-3" />}
                {dbSyncStatus}
              </span>
            </div>

            {(
              [
                { key: 'bloodLevel', name: 'Universal Blood (O-)', val: bloodLevel },
                { key: 'oxygenLevel', name: 'Oxygen Cylinders', val: oxygenLevel },
                { key: 'rationsLevel', name: 'Field Rations & Water', val: rationsLevel },
              ] as const
            ).map((res) => {
              const status = getResourceStatus(res.val);
              return (
                <div key={res.key} className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => setResourceDetail({ name: res.name, value: res.val })}
                      className="font-bold text-text hover:text-accent transition-colors cursor-pointer"
                    >
                      {res.name}
                    </button>
                    <span className={`font-mono font-bold uppercase text-[11px] ${status.color}`}>
                      {status.text} · {res.val}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-surface-inset overflow-hidden border border-border">
                    <div
                      className={`h-full ${status.bg} transition-all duration-300`}
                      style={{ width: `${res.val}%` }}
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={res.val}
                      disabled={!canManage}
                      aria-label={`${res.name} percentage slider`}
                      onChange={(e) => handleResourceChange(res.key, Number(e.target.value))}
                      className="flex-1 cursor-pointer disabled:opacity-50"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={res.val}
                      disabled={!canManage}
                      aria-label={`${res.name} exact percentage`}
                      onChange={(e) => handleResourceChange(res.key, Number(e.target.value) || 0)}
                      className="w-16 glass-input py-1 px-2 text-center text-xs font-mono"
                    />
                  </div>
                </div>
              );
            })}
          </NeuCard>

          {/* 1KB Satellite Failover Sync */}
          <NeuCard className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-text flex items-center gap-2">
                <CloudUpload className="text-accent w-5 h-5" /> Satellite 1KB Failover
              </h2>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-surface-inset border border-border text-text-muted">
                LoRa / SatCom
              </span>
            </div>

            <div className="h-2 w-full rounded-full bg-surface-inset overflow-hidden border border-border">
              <motion.div
                className="h-full bg-accent"
                initial={{ width: 0 }}
                animate={{ width: `${syncProgress}%` }}
              />
            </div>

            <div className="flex justify-between text-[11px] font-mono text-text-muted">
              <span>{syncing ? `Encoding ${syncProgress}%` : lastPacket ? `Last burst: ${lastPacket.bytes} B` : 'Standby'}</span>
              <span>Budget: 1,024 B max</span>
            </div>

            <NeuButton
              variant="primary"
              className="w-full"
              onClick={runSatelliteFailoverSync}
              disabled={syncing}
            >
              {syncing ? 'Compiling 1KB Telemetry Burst...' : 'Generate & Sync 1KB Satellite Packet'}
            </NeuButton>

            {lastPacket && (
              <div className="p-3 rounded-xl bg-surface-inset border border-border space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    Payload ({lastPacket.bytes} B / 1024 B)
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(lastPacket.json).catch(() => {});
                      setCopiedPacket(true);
                      setTimeout(() => setCopiedPacket(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 text-text-muted hover:text-text cursor-pointer"
                  >
                    {copiedPacket ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedPacket ? 'Copied' : 'Copy Packet'}
                  </button>
                </div>
                <pre className="text-[10px] font-mono text-text-muted overflow-x-auto whitespace-pre-wrap break-all">
                  {lastPacket.json}
                </pre>
              </div>
            )}
          </NeuCard>
        </div>

        {/* Right Column: Tactical Map + Depots + Live Operation Log */}
        <div className="lg:col-span-7 space-y-6">
          <NeuCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-text flex items-center gap-2">
                <MapIcon className="text-accent w-5 h-5" /> Relief Map &amp; Field Assets
              </h2>
              <NeuButton
                variant="neu-flat"
                className="px-3 py-1.5 text-[11px]"
                disabled={!canManage}
                onClick={() => setShowAddAssetModal(true)}
              >
                <Plus className="w-3.5 h-3.5 text-accent" /> Pin Depot / Safe Zone
              </NeuButton>
            </div>

            <MapView
              className="h-[380px]"
              userLocation={userLocation}
              isSandbox={isSandbox}
              onItemAction={(id, type) => {
                if (type === 'asset') {
                  const found = mapAssets.find((a) => a.id === id);
                  if (found) setSelectedAsset(found);
                }
              }}
              actionLabel="Inspect"
            />

            {criticalIncidents.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-border">
                <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-red-500">
                  Recent Critical Broadcasts
                </h3>
                {criticalIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="p-3 rounded-xl bg-red-500/8 border border-red-500/25 flex items-start justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-text">{inc.type}</p>
                      {inc.message && <p className="text-text-muted mt-0.5">{inc.message}</p>}
                    </div>
                    <span className="font-mono text-[10px] text-text-muted shrink-0">
                      {formatRelativeTime(inc.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </NeuCard>

          {/* Real Operation Log */}
          <NeuCard className="space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="font-display text-lg font-bold text-text flex items-center gap-2">
                <History className="text-accent w-5 h-5" /> Live Operation Log
              </h2>
              {operationLogs.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllLogs((v) => !v)}
                  className="text-xs font-mono font-bold text-accent hover:underline cursor-pointer"
                >
                  {showAllLogs ? 'Show Recent' : `View All (${operationLogs.length})`}
                </button>
              )}
            </div>

            {visibleLogs.length === 0 ? (
              <p className="text-xs text-text-muted italic py-3">
                No logged relief operations yet. Run a Satellite Sync or send a broadcast to populate the ledger.
              </p>
            ) : (
              <div className="space-y-2.5">
                {visibleLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-3 p-3 rounded-xl bg-surface-inset/50 border border-border text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="font-mono font-bold text-[10px] px-2 py-0.5 rounded bg-accent/12 text-accent border border-accent/25 shrink-0">
                        {entry.code}
                      </span>
                      <span className="text-text leading-relaxed">{entry.message}</span>
                    </div>
                    <span className="font-mono text-[10px] text-text-muted shrink-0">
                      {formatRelativeTime(entry.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </NeuCard>
        </div>
      </div>

      {/* Resource Detail Dialog */}
      <ModalDialog
        open={Boolean(resourceDetail)}
        onClose={() => setResourceDetail(null)}
        title={resourceDetail?.name || 'Supply Status'}
        maxWidthClass="max-w-sm"
      >
        {resourceDetail && (
          <div className="space-y-4">
            <p className="text-sm text-text-muted leading-relaxed">
              Current operational stock stands at <strong className="text-text">{resourceDetail.value}%</strong>.{' '}
              {resourceDetail.value < 25
                ? 'Stock is critically depleted — issue a resupply broadcast and prioritize allocation to ESI 1–2 incidents.'
                : 'Stock levels are currently stable for ongoing field relief operations.'}
            </p>
            <NeuButton variant="primary" className="w-full" onClick={() => setResourceDetail(null)}>
              Acknowledge
            </NeuButton>
          </div>
        )}
      </ModalDialog>

      {/* Asset Detail Dialog */}
      <ModalDialog
        open={Boolean(selectedAsset)}
        onClose={() => setSelectedAsset(null)}
        title={selectedAsset?.name || 'Field Asset'}
        subtitle={selectedAsset ? `${selectedAsset.kind.toUpperCase()} · ${selectedAsset.category || 'Relief'}` : undefined}
        maxWidthClass="max-w-sm"
      >
        {selectedAsset && (
          <div className="space-y-4 text-sm">
            <div className="p-3 rounded-xl bg-surface-inset border border-border font-mono text-xs space-y-1.5">
              <p>Capacity: <strong>{selectedAsset.capacity || 'Nominal'}</strong></p>
              <p>Contact: <strong>{selectedAsset.contact || 'VHF Default'}</strong></p>
              <p>Coordinates: <strong>{selectedAsset.lat.toFixed(4)}, {selectedAsset.lng.toFixed(4)}</strong></p>
            </div>
            <div className="flex gap-2">
              {canManage && (
                <NeuButton
                  variant="danger"
                  className="flex-1"
                  onClick={() => handleRemoveAsset(selectedAsset.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Pin
                </NeuButton>
              )}
              <NeuButton variant="neu-flat" className="flex-1" onClick={() => setSelectedAsset(null)}>
                Close
              </NeuButton>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Add Depot / Safe Zone Dialog */}
      <ModalDialog
        open={showAddAssetModal}
        onClose={() => setShowAddAssetModal(false)}
        title="Register Supply Depot or Safe Zone"
        subtitle="Places a live tactical marker near your current sector"
        icon={<MapPin className="w-5 h-5 text-accent" />}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAddMapAsset} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <NeuButton
              active={assetKind === 'depot'}
              onClick={() => setAssetKind('depot')}
              className="py-2"
            >
              Supply Depot
            </NeuButton>
            <NeuButton
              active={assetKind === 'safezone'}
              onClick={() => setAssetKind('safezone')}
              className="py-2"
            >
              Safe Zone
            </NeuButton>
          </div>
          <div>
            <label htmlFor="asset-name" className="block text-xs font-mono uppercase text-text-muted mb-1">
              Site Name
            </label>
            <input
              id="asset-name"
              type="text"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder={assetKind === 'depot' ? 'e.g. West Wing Medical Cache' : 'e.g. Community High School Shelter'}
              className="glass-input text-sm"
              required
            />
          </div>
          {assetKind === 'depot' && (
            <div>
              <label htmlFor="asset-cat" className="block text-xs font-mono uppercase text-text-muted mb-1">
                Depot Category
              </label>
              <select
                id="asset-cat"
                value={assetCategory}
                onChange={(e) => setAssetCategory(e.target.value as 'Medical' | 'Food' | 'Equipment')}
                className="glass-input text-sm"
              >
                <option value="Medical">Medical Supplies</option>
                <option value="Food">Food &amp; Clean Water</option>
                <option value="Equipment">Rescue Equipment</option>
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="asset-cap" className="block text-xs font-mono uppercase text-text-muted mb-1">
                Capacity / Notes
              </label>
              <input
                id="asset-cap"
                type="text"
                value={assetCapacity}
                onChange={(e) => setAssetCapacity(e.target.value)}
                placeholder="e.g. 200 beds / O2 ready"
                className="glass-input text-xs"
              />
            </div>
            <div>
              <label htmlFor="asset-contact" className="block text-xs font-mono uppercase text-text-muted mb-1">
                Radio / Contact
              </label>
              <input
                id="asset-contact"
                type="text"
                value={assetContact}
                onChange={(e) => setAssetContact(e.target.value)}
                placeholder="e.g. 144.5 MHz"
                className="glass-input text-xs"
              />
            </div>
          </div>
          <NeuButton type="submit" variant="primary" className="w-full">
            Save Tactical Asset
          </NeuButton>
        </form>
      </ModalDialog>

      {/* NGO Emergency Broadcast Modal */}
      <ModalDialog
        open={showBroadcastModal}
        onClose={() => setShowBroadcastModal(false)}
        title="Dispatch Relief Broadcast"
        subtitle="Alerts connected responders and citizens"
        icon={<Radio className="w-5 h-5 text-red-500" />}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleBroadcast} className="space-y-4">
          <div>
            <label htmlFor="ngo-b-type" className="block text-xs font-mono uppercase text-text-muted mb-1">
              Incident / Notice Type
            </label>
            <select
              id="ngo-b-type"
              value={broadcastType}
              onChange={(e) => setBroadcastType(e.target.value)}
              className="glass-input text-sm"
              required
            >
              <option value="Medical Supply Drop">Medical Supply Drop</option>
              <option value="Shelter Capacity Open">Shelter Capacity Open</option>
              <option value="Evacuation Route Update">Evacuation Route Update</option>
              <option value="Water & Ration Distribution">Water &amp; Ration Distribution</option>
              <option value="Hazard / Road Closure">Hazard / Road Closure</option>
              <option value="Critical Resupply Needed">Critical Resupply Needed</option>
            </select>
          </div>
          <div>
            <label htmlFor="ngo-b-sev" className="block text-xs font-mono uppercase text-text-muted mb-1">
              Severity Level
            </label>
            <select
              id="ngo-b-sev"
              value={broadcastSeverity}
              onChange={(e) => setBroadcastSeverity(e.target.value as EmergencyBroadcast['severity'])}
              className="glass-input text-sm"
              required
            >
              <option value="Low">Low (Advisory)</option>
              <option value="Medium">Medium (Caution)</option>
              <option value="High">High (Immediate Action)</option>
              <option value="Critical">Critical (Catastrophic)</option>
            </select>
          </div>
          <div>
            <label htmlFor="ngo-b-msg" className="block text-xs font-mono uppercase text-text-muted mb-1">
              Instructions / Details
            </label>
            <textarea
              id="ngo-b-msg"
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
              placeholder="Provide clear coordinates, safe corridors, or supply drop instructions..."
              className="glass-input text-sm h-24 resize-none"
              required
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={attachGps}
              onChange={(e) => setAttachGps(e.target.checked)}
              className="w-4 h-4"
            />
            Attach my GPS coordinates ({userLocation ? 'GPS available' : 'will send as global broadcast'})
          </label>
          <NeuButton type="submit" variant="danger" className="w-full" disabled={sendingBroadcast}>
            {sendingBroadcast ? 'Transmitting...' : 'Transmit Broadcast'}
          </NeuButton>
        </form>
      </ModalDialog>
    </div>
  );
}
