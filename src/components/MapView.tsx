import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import {
  AlertCircle,
  Building2,
  ShieldPlus,
  LocateFixed,
  Layers,
  Crosshair,
  Radio,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, doc, onSnapshot, query } from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { subscribeTheme } from '../lib/theme';
import { buildDefaultMapAssets, subscribeSandbox } from '../lib/localDemoStore';
import { cn } from '../lib/utils';
import type { EmergencyBroadcast, MapAsset, PatientRecord } from '../types';

const getResponderIcon = () =>
  new L.DivIcon({
    html: `<div style="width:32px;height:32px;border-radius:9999px;border:2px solid #fff;background:#0284c7;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.4);font-weight:700;font-size:12px;">+</div>`,
    className: 'bg-transparent border-none',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });

const getIncidentIcon = (severity: string, type: string, esiScore?: number) => {
  let bg = '#2563eb';
  let fg = '#ffffff';
  let size = 32;
  let pulse = '';
  let label = severity.charAt(0);

  if (esiScore !== undefined) {
    label = String(esiScore);
    if (esiScore === 1) {
      bg = '#dc2626';
      size = 38;
      pulse = 'box-shadow:0 0 0 6px rgba(220,38,38,0.3),0 4px 12px rgba(0,0,0,0.45);';
    } else if (esiScore === 2) {
      bg = '#ea580c';
      size = 35;
    } else if (esiScore === 3) {
      bg = '#d97706';
      size = 32;
    } else if (esiScore === 4) {
      bg = '#eab308';
      fg = '#0f172a';
      size = 30;
    } else {
      bg = '#059669';
      size = 28;
    }
  } else {
    bg =
      severity === 'Critical'
        ? '#dc2626'
        : severity === 'High'
          ? '#ea580c'
          : severity === 'Medium'
            ? '#d97706'
            : '#2563eb';
    size = severity === 'Critical' ? 36 : 32;
  }

  return new L.DivIcon({
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;border:2px solid #fff;background:${bg};color:${fg};display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:800;font-size:11px;line-height:1;${pulse || 'box-shadow:0 4px 12px rgba(0,0,0,0.4);'}"><span style="font-size:8px;opacity:0.85;">${type.charAt(0).toUpperCase()}</span><span>${label}</span></div>`,
    className: 'bg-transparent border-none',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
};

const getDepotIcon = (category: string) =>
  new L.DivIcon({
    html: `<div style="width:32px;height:32px;border-radius:8px;border:2px solid #fff;background:#1d4ed8;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.4);font-weight:800;font-size:9px;text-transform:uppercase;letter-spacing:-0.03em;">${category.slice(0, 3)}</div>`,
    className: 'bg-transparent border-none',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });

const getSafeZoneIcon = () =>
  new L.DivIcon({
    html: `<div style="width:32px;height:32px;border-radius:9999px;border:2px solid #fff;background:#059669;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.4);font-weight:800;font-size:10px;">SZ</div>`,
    className: 'bg-transparent border-none',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });

function MapRecenterController({ center, trigger }: { center: [number, number]; trigger: number }) {
  const map = useMap();
  useEffect(() => {
    if (trigger > 0) {
      map.flyTo(center, 13, { duration: 0.7 });
    }
  }, [map, center, trigger]);
  return null;
}

export interface MapViewProps {
  onItemAction?: (id: string, itemType: 'incident' | 'broadcast' | 'asset') => void;
  actionLabel?: string;
  className?: string;
  userLocation?: { lat: number; lng: number } | null;
  isSandbox?: boolean;
}

export function MapView({
  onItemAction,
  actionLabel,
  className,
  userLocation,
  isSandbox = false,
}: MapViewProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [showIncidents, setShowIncidents] = useState(true);
  const [showDepots, setShowDepots] = useState(true);
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [showBroadcasts, setShowBroadcasts] = useState(true);
  const [incidentSeverityFilter, setIncidentSeverityFilter] = useState('All');
  const [depotTypeFilter, setDepotTypeFilter] = useState('All');
  const [isDark, setIsDark] = useState(true);
  const [recenterTick, setRecenterTick] = useState(0);

  const [incidents, setIncidents] = useState<Array<PatientRecord & { pos: [number, number]; severity: string; type: string }>>([]);
  const [broadcasts, setBroadcasts] = useState<Array<EmergencyBroadcast & { pos: [number, number] }>>([]);
  const [responderLocations, setResponderLocations] = useState<Record<string, { lat: number; lng: number }>>({});
  const [mapAssets, setMapAssets] = useState<MapAsset[]>(() =>
    buildDefaultMapAssets(userLocation?.lat, userLocation?.lng)
  );

  useEffect(() => {
    return subscribeTheme(({ resolved }) => setIsDark(resolved === 'dark'));
  }, []);

  useEffect(() => {
    if (isSandbox) {
      return subscribeSandbox((s) => {
        setIncidents(
          s.patients
            .filter((p) => p.location)
            .map((p) => ({
              ...p,
              pos: [p.location!.lat, p.location!.lng] as [number, number],
              type: p.specialty || 'General',
              severity:
                p.esiScore === 1 ? 'Critical' : p.esiScore === 2 ? 'High' : p.esiScore === 3 ? 'Medium' : 'Low',
            }))
        );
        setBroadcasts(
          s.broadcasts
            .filter((b) => b.location && typeof b.location === 'object' && typeof b.location.lat === 'number')
            .map((b) => ({
              ...b,
              pos: [(b.location as { lat: number; lng: number }).lat, (b.location as { lat: number; lng: number }).lng],
            }))
        );
        setResponderLocations(s.responderLocations);
        setMapAssets(s.mapAssets);
      });
    }

    const unsubInc = onSnapshot(
      query(collection(db, 'triage_records')),
      (snapshot) => {
        const records: Array<PatientRecord & { pos: [number, number]; severity: string; type: string }> = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as PatientRecord;
          if (data.location && typeof data.location.lat === 'number') {
            records.push({
              ...data,
              id: docSnap.id,
              pos: [data.location.lat, data.location.lng],
              type: data.specialty || 'General',
              severity:
                data.esiScore === 1
                  ? 'Critical'
                  : data.esiScore === 2
                    ? 'High'
                    : data.esiScore === 3
                      ? 'Medium'
                      : 'Low',
            });
          }
        });
        setIncidents(records);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'triage_records', { silent: true })
    );

    const unsubBdc = onSnapshot(
      query(collection(db, 'broadcasts')),
      (snapshot) => {
        const records: Array<EmergencyBroadcast & { pos: [number, number] }> = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as EmergencyBroadcast;
          if (data.location && typeof data.location === 'object' && typeof data.location.lat === 'number') {
            records.push({
              ...data,
              id: docSnap.id,
              pos: [data.location.lat, data.location.lng],
            });
          }
        });
        setBroadcasts(records);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'broadcasts', { silent: true })
    );

    const unsubResp = onSnapshot(
      query(collection(db, 'responder_locations')),
      (snapshot) => {
        const currentLocs: Record<string, { lat: number; lng: number }> = {};
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data.location && typeof data.location.lat === 'number') {
            currentLocs[docSnap.id] = data.location;
          }
        });
        setResponderLocations(currentLocs);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'responder_locations', { silent: true })
    );

    const unsubAssets = onSnapshot(
      doc(db, 'resources', 'map_assets'),
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data().assets) && snap.data().assets.length > 0) {
          setMapAssets(snap.data().assets as MapAsset[]);
        } else if (userLocation) {
          setMapAssets(buildDefaultMapAssets(userLocation.lat, userLocation.lng));
        }
      },
      () => {
        // gracefully keep local defaults
      }
    );

    return () => {
      unsubInc();
      unsubBdc();
      unsubResp();
      unsubAssets();
    };
  }, [isSandbox, userLocation?.lat, userLocation?.lng]);

  const mapCenter = useMemo<[number, number]>(() => {
    if (userLocation) return [userLocation.lat, userLocation.lng];
    if (incidents.length > 0) return incidents[0].pos;
    if (mapAssets.length > 0) return [mapAssets[0].lat, mapAssets[0].lng];
    return [18.5204, 73.8567];
  }, [userLocation, incidents, mapAssets]);

  const depots = mapAssets.filter((a) => a.kind === 'depot');
  const safeZones = mapAssets.filter((a) => a.kind === 'safezone');

  const tileUrl = isDark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
    : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

  return (
    <div
      className={cn(
        'relative w-full h-[460px] rounded-2xl overflow-hidden shadow-lg border border-border-strong bg-surface-inset',
        className
      )}
    >
      {/* Floating Tactical Controls */}
      <div className="absolute top-3 right-3 z-[400] flex flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRecenterTick((t) => t + 1)}
            aria-label="Recenter map"
            title="Recenter map on active sector"
            className="p-2 rounded-xl bg-surface-elevated/95 backdrop-blur-md border border-border-strong text-text hover:text-accent shadow-md transition-colors cursor-pointer"
          >
            <Crosshair className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="px-3 py-2 rounded-xl bg-surface-elevated/95 backdrop-blur-md border border-border-strong text-xs font-mono font-bold text-text hover:text-accent shadow-md inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4 text-accent" /> Layers
          </button>
        </div>

        {showFilters && (
          <div className="w-56 rounded-xl bg-surface-elevated/95 backdrop-blur-md border border-border-strong p-3 shadow-xl space-y-2.5 text-xs">
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-text">
                <input
                  type="checkbox"
                  checked={showIncidents}
                  onChange={(e) => setShowIncidents(e.target.checked)}
                  className="w-3.5 h-3.5"
                />
                <AlertCircle className="w-3.5 h-3.5 text-red-500" /> Incidents ({incidents.length})
              </label>
              {showIncidents && (
                <select
                  aria-label="Filter incidents by severity"
                  value={incidentSeverityFilter}
                  onChange={(e) => setIncidentSeverityFilter(e.target.value)}
                  className="w-full glass-input py-1 px-2 text-[11px]"
                >
                  <option value="All">All Severities</option>
                  <option value="Critical">ESI 1 · Critical</option>
                  <option value="High">ESI 2 · High</option>
                  <option value="Medium">ESI 3 · Medium</option>
                  <option value="Low">ESI 4–5 · Low</option>
                </select>
              )}
            </div>

            <label className="flex items-center gap-2 cursor-pointer font-semibold text-text pt-1 border-t border-border">
              <input
                type="checkbox"
                checked={showBroadcasts}
                onChange={(e) => setShowBroadcasts(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              <Radio className="w-3.5 h-3.5 text-amber-500" /> Broadcasts ({broadcasts.length})
            </label>

            <div className="space-y-1.5 pt-1 border-t border-border">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-text">
                <input
                  type="checkbox"
                  checked={showDepots}
                  onChange={(e) => setShowDepots(e.target.checked)}
                  className="w-3.5 h-3.5"
                />
                <Building2 className="w-3.5 h-3.5 text-blue-500" /> Depots ({depots.length})
              </label>
              {showDepots && (
                <select
                  aria-label="Filter depots by type"
                  value={depotTypeFilter}
                  onChange={(e) => setDepotTypeFilter(e.target.value)}
                  className="w-full glass-input py-1 px-2 text-[11px]"
                >
                  <option value="All">All Categories</option>
                  <option value="Medical">Medical</option>
                  <option value="Food">Food / Water</option>
                  <option value="Equipment">Equipment</option>
                </select>
              )}
            </div>

            <label className="flex items-center gap-2 cursor-pointer font-semibold text-text pt-1 border-t border-border">
              <input
                type="checkbox"
                checked={showSafeZones}
                onChange={(e) => setShowSafeZones(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              <ShieldPlus className="w-3.5 h-3.5 text-emerald-500" /> Safe Zones ({safeZones.length})
            </label>
          </div>
        )}
      </div>

      {/* Bottom Legend Pill */}
      <div className="absolute bottom-3 left-3 z-[400] hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-full bg-surface-elevated/90 backdrop-blur-md border border-border text-[10px] font-mono text-text-muted shadow-md">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-600" /> ESI 1</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" /> ESI 2</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-blue-600" /> Depot</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Safe Zone</span>
      </div>

      <MapContainer center={mapCenter} zoom={13} className="w-full h-full z-0 font-sans" attributionControl={false}>
        <TileLayer key={isDark ? 'dark-tiles' : 'light-tiles'} url={tileUrl} />
        <MapRecenterController center={mapCenter} trigger={recenterTick} />

        {showIncidents && (
          <MarkerClusterGroup chunkedLoading maxClusterRadius={48}>
            {incidents
              .filter((inc) => incidentSeverityFilter === 'All' || inc.severity === incidentSeverityFilter)
              .map((inc) => (
                <Marker key={inc.id} position={inc.pos} icon={getIncidentIcon(inc.severity, inc.type, inc.esiScore)}>
                  <Popup>
                    <div className="p-1 min-w-[165px] space-y-1">
                      <h3 className="font-bold text-red-500 text-xs uppercase flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5" /> ESI {inc.esiScore} · {inc.type}
                      </h3>
                      <p className="text-xs leading-snug line-clamp-2">{inc.symptoms}</p>
                      <p className="text-[11px] opacity-80">
                        Status: <strong>{inc.status}</strong>
                        {inc.eta ? ` · ETA ${inc.eta}` : ''}
                      </p>
                      {onItemAction && (
                        <button
                          type="button"
                          onClick={() => onItemAction(inc.id, 'incident')}
                          className="mt-2 w-full py-1.5 px-2.5 text-[11px] font-bold text-accent-fg bg-accent hover:brightness-110 rounded-lg transition-all cursor-pointer"
                        >
                          {actionLabel || 'Inspect Case'}
                        </button>
                      )}
                    </div>
                  </Popup>
                </Marker>
              ))}
          </MarkerClusterGroup>
        )}

        {showBroadcasts && (
          <MarkerClusterGroup chunkedLoading maxClusterRadius={48}>
            {broadcasts.map((b) => (
              <Marker key={b.id} position={b.pos} icon={getIncidentIcon(b.severity, 'B')}>
                <Popup>
                  <div className="p-1 min-w-[160px] space-y-1">
                    <h3 className="font-bold text-amber-500 text-xs uppercase flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5" /> {b.type}
                    </h3>
                    <p className="text-[11px]">Severity: <strong>{b.severity}</strong></p>
                    {b.message && <p className="text-xs opacity-85 line-clamp-3">{b.message}</p>}
                    {onItemAction && (
                      <button
                        type="button"
                        onClick={() => onItemAction(b.id, 'broadcast')}
                        className="mt-1.5 w-full py-1.5 px-2 text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
                      >
                        {actionLabel || 'View Broadcast'}
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            ))}
          </MarkerClusterGroup>
        )}

        {incidents.map((inc) => {
          if ((inc.status !== 'Dispatched' && inc.status !== 'En Route') || !inc.assignedResponderId) return null;
          const loc = responderLocations[inc.assignedResponderId];
          if (!loc) return null;
          return (
            <Marker key={`resp-${inc.assignedResponderId}-${inc.id}`} position={[loc.lat, loc.lng]} icon={getResponderIcon()}>
              <Popup>
                <div className="p-1 min-w-[140px] space-y-1">
                  <h3 className="font-bold text-sky-500 text-xs flex items-center gap-1.5">
                    <LocateFixed className="w-3.5 h-3.5" /> Responder En Route
                  </h3>
                  <p className="text-xs">{inc.assignedResponderName || inc.assignedResponderId}</p>
                  {inc.eta && <p className="text-xs font-bold text-amber-500">ETA: {inc.eta}</p>}
                </div>
              </Popup>
            </Marker>
          );
        })}

        {showDepots &&
          depots
            .filter((dep) => depotTypeFilter === 'All' || dep.category === depotTypeFilter)
            .map((dep) => (
              <Marker key={dep.id} position={[dep.lat, dep.lng]} icon={getDepotIcon(dep.category || 'MED')}>
                <Popup>
                  <div className="p-1 min-w-[155px] space-y-1">
                    <h3 className="font-bold text-blue-500 text-xs flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5" /> {dep.name}
                    </h3>
                    <p className="text-xs">Type: <strong>{dep.category || 'Supply'}</strong></p>
                    {dep.capacity && <p className="text-[11px] opacity-85">{dep.capacity}</p>}
                    {dep.contact && <p className="text-[10px] font-mono opacity-75">{dep.contact}</p>}
                    {onItemAction && (
                      <button
                        type="button"
                        onClick={() => onItemAction(dep.id, 'asset')}
                        className="mt-1.5 w-full py-1 px-2 text-[11px] font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                      >
                        Depot Details
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            ))}

        {showSafeZones &&
          safeZones.map((sz) => (
            <Marker key={sz.id} position={[sz.lat, sz.lng]} icon={getSafeZoneIcon()}>
              <Popup>
                <div className="p-1 min-w-[150px] space-y-1">
                  <h3 className="font-bold text-emerald-500 text-xs flex items-center gap-1.5">
                    <ShieldPlus className="w-3.5 h-3.5" /> {sz.name}
                  </h3>
                  {sz.capacity && <p className="text-xs">{sz.capacity}</p>}
                  {sz.contact && <p className="text-[10px] font-mono opacity-75">{sz.contact}</p>}
                </div>
              </Popup>
            </Marker>
          ))}
      </MapContainer>
    </div>
  );
}
