import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline, Circle } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, MapPin, CheckCircle2, ShieldAlert, Route } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { calculateDistanceMeters, formatDistance } from '../lib/geo';
import { subscribeTheme } from '../lib/theme';
import { subscribeSandbox } from '../lib/localDemoStore';

const patientIcon = new L.DivIcon({
  html: `<div style="width:32px;height:32px;border-radius:9999px;border:3px solid #fff;background:#dc2626;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:11px;box-shadow:0 0 0 6px rgba(220,38,38,0.28),0 4px 12px rgba(0,0,0,0.4);">SOS</div>`,
  className: 'bg-transparent border-none',
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -16],
});

const responderIcon = new L.DivIcon({
  html: `<div style="width:32px;height:32px;border-radius:9999px;border:3px solid #fff;background:#0284c7;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,0.4);">+</div>`,
  className: 'bg-transparent border-none',
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -16],
});

interface GPSTrackerProps {
  patientLocation: { lat: number; lng: number };
  responderId?: string;
  showRoute?: boolean;
  isSandbox?: boolean;
}

function AutoBounds({
  patientPos,
  responderPos,
}: {
  patientPos: [number, number];
  responderPos: [number, number];
}) {
  const map = useMap();
  useEffect(() => {
    const bounds = L.latLngBounds([patientPos, responderPos]);
    map.fitBounds(bounds, { padding: [48, 48] });
  }, [map, patientPos, responderPos]);
  return null;
}

const GEOFENCE_RADIUS_METERS = 1000;
const ARRIVAL_RADIUS_METERS = 50;

export function GPSTracker({
  patientLocation,
  responderId,
  showRoute,
  isSandbox = false,
}: GPSTrackerProps) {
  const [responderLocation, setResponderLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [arrived, setArrived] = useState(false);
  const [routePath, setRoutePath] = useState<[number, number][]>([]);
  const [routeMeta, setRouteMeta] = useState<{ distanceKm: number; durationMin: number } | null>(null);
  const [isDark, setIsDark] = useState(true);

  const [isInGeofence, setIsInGeofence] = useState(false);
  const [geofenceAlert, setGeofenceAlert] = useState<{
    type: 'enter' | 'exit';
    message: string;
    id: number;
  } | null>(null);

  const responderRef = useRef(responderLocation);

  useEffect(() => {
    return subscribeTheme(({ resolved }) => setIsDark(resolved === 'dark'));
  }, []);

  useEffect(() => {
    responderRef.current = responderLocation;
    if (!responderLocation) return;

    const distMeters = calculateDistanceMeters(
      patientLocation.lat,
      patientLocation.lng,
      responderLocation.lat,
      responderLocation.lng
    );

    setArrived(distMeters <= ARRIVAL_RADIUS_METERS);

    const currentlyInGeofence = distMeters <= GEOFENCE_RADIUS_METERS;
    if (currentlyInGeofence && !isInGeofence) {
      setIsInGeofence(true);
      setGeofenceAlert({
        type: 'enter',
        message: 'Responder entered 1 km incident geofence.',
        id: Date.now(),
      });
    } else if (!currentlyInGeofence && isInGeofence) {
      setIsInGeofence(false);
      setGeofenceAlert({
        type: 'exit',
        message: 'Responder exited 1 km incident geofence.',
        id: Date.now(),
      });
    }
  }, [responderLocation, patientLocation, isInGeofence]);

  useEffect(() => {
    if (!geofenceAlert) return;
    const timer = setTimeout(() => setGeofenceAlert(null), 5000);
    return () => clearTimeout(timer);
  }, [geofenceAlert]);

  useEffect(() => {
    if (!responderId) {
      setResponderLocation(null);
      return;
    }

    if (isSandbox) {
      return subscribeSandbox((s) => {
        const loc = s.responderLocations[responderId];
        if (loc) setResponderLocation(loc);
      });
    }

    const unsubscribe = onSnapshot(
      doc(db, 'responder_locations', responderId),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.location && typeof data.location.lat === 'number') {
            setResponderLocation(data.location);
          }
        }
      },
      (err) => console.error('Error fetching responder location:', err)
    );

    return () => unsubscribe();
  }, [responderId, isSandbox]);

  useEffect(() => {
    if (!showRoute || arrived || !responderLocation) {
      setRoutePath([]);
      setRouteMeta(null);
      return;
    }

    let cancelled = false;
    const fetchRoute = async () => {
      if (!navigator.onLine) return;
      const loc = responderRef.current;
      if (!loc) return;
      try {
        const res = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${loc.lng},${loc.lat};${patientLocation.lng},${patientLocation.lat}?overview=full&geometries=geojson`
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.routes?.[0]) {
          const r = data.routes[0];
          const coordinates = r.geometry.coordinates.map((coord: number[]) => [coord[1], coord[0]] as [number, number]);
          setRoutePath(coordinates);
          setRouteMeta({
            distanceKm: r.distance / 1000,
            durationMin: Math.max(1, Math.round(r.duration / 60)),
          });
        }
      } catch (e) {
        console.error('Failed to fetch route:', e);
      }
    };

    fetchRoute();
    const iv = setInterval(fetchRoute, 10000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [showRoute, patientLocation, arrived, responderLocation]);

  const directDistanceKm = responderLocation
    ? calculateDistanceMeters(
        patientLocation.lat,
        patientLocation.lng,
        responderLocation.lat,
        responderLocation.lng
      ) / 1000
    : null;

  const tileUrl = isDark
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
    : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

  return (
    <div className="space-y-2.5">
      {/* Live Telemetry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-inset border border-border text-xs font-mono">
        <span className="text-text-muted">
          Patient:{' '}
          <strong className="text-text">
            {patientLocation.lat.toFixed(4)}, {patientLocation.lng.toFixed(4)}
          </strong>
        </span>
        {directDistanceKm !== null ? (
          <span className="inline-flex items-center gap-2 text-accent font-bold">
            <Route className="w-3.5 h-3.5" />
            {routeMeta
              ? `${routeMeta.distanceKm.toFixed(1)} km drive · ~${routeMeta.durationMin} min`
              : `${formatDistance(directDistanceKm)} direct`}
          </span>
        ) : (
          <span className="text-text-muted">Awaiting responder GPS beacon...</span>
        )}
      </div>

      <div className="w-full h-[360px] rounded-xl overflow-hidden shadow-lg border border-border-strong relative">
        <AnimatePresence>
          {geofenceAlert && (
            <motion.div
              key={geofenceAlert.id}
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              className={`absolute top-14 left-1/2 -translate-x-1/2 z-[400] px-4 py-2 text-xs font-bold rounded-full shadow-lg flex items-center gap-2 ${
                geofenceAlert.type === 'enter'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-800 text-white'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              {geofenceAlert.message}
            </motion.div>
          )}
        </AnimatePresence>

        {arrived && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] bg-emerald-600 text-white px-4 py-1.5 text-xs font-bold rounded-full shadow-lg flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            Responder Arrived (&lt;50 m)
          </motion.div>
        )}

        <MapContainer
          center={[patientLocation.lat, patientLocation.lng]}
          zoom={13}
          className="w-full h-full z-0 font-sans"
          attributionControl={false}
        >
          <TileLayer key={isDark ? 'dark' : 'light'} url={tileUrl} />
          {responderLocation && (
            <AutoBounds
              patientPos={[patientLocation.lat, patientLocation.lng]}
              responderPos={[responderLocation.lat, responderLocation.lng]}
            />
          )}

          <Circle
            center={[patientLocation.lat, patientLocation.lng]}
            radius={GEOFENCE_RADIUS_METERS}
            pathOptions={{
              fillColor: '#f59e0b',
              fillOpacity: 0.08,
              color: '#f59e0b',
              weight: 2,
              dashArray: '6, 6',
            }}
          />

          {showRoute && routePath.length > 0 && (
            <Polyline positions={routePath} color="#38bdf8" weight={5} opacity={0.85} />
          )}

          <Marker position={[patientLocation.lat, patientLocation.lng]} icon={patientIcon}>
            <Popup>
              <div className="font-bold text-red-500 flex items-center gap-1.5 text-xs">
                <MapPin className="w-3.5 h-3.5" /> Patient SOS Beacon
              </div>
            </Popup>
          </Marker>

          {responderLocation && (
            <Marker position={[responderLocation.lat, responderLocation.lng]} icon={responderIcon}>
              <Popup>
                <div className="font-bold text-sky-500 flex flex-col gap-0.5 text-xs">
                  <div className="flex items-center gap-1">
                    <LocateFixed className="w-3.5 h-3.5" /> Assigned Responder
                  </div>
                  {responderId && <div className="text-[11px] font-mono opacity-80">{responderId}</div>}
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>
      </div>
    </div>
  );
}
