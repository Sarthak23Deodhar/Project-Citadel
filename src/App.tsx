import React, { useState, useEffect, useRef } from 'react';
import type {
  AppRole,
  PatientRecord,
  EmergencyBroadcast,
  SystemConfig,
  UserProfile,
} from '@/src/types';
import { CitizenView } from '@/src/components/CitizenView';
import { DoctorView } from '@/src/components/DoctorView';
import { NGOView } from '@/src/components/NGOView';
import { AuthView } from '@/src/components/AuthView';
import { ProfileView } from '@/src/components/ProfileView';
import { AdminView } from '@/src/components/AdminView';
import { SupportChatbot } from '@/src/components/SupportChatbot';
import { AIEngineModal } from '@/src/components/AIEngineModal';
import { EmergencyToolkitModal } from '@/src/components/EmergencyToolkitModal';
import { SecurityModal } from '@/src/components/SecurityModal';
import { VaultLockScreen } from '@/src/components/VaultLockScreen';
import { ToastRegion } from '@/src/components/ToastRegion';
import { NeuButton } from '@/src/components/NeuButton';
import { getVaultStatus } from '@/src/lib/cryptoVault';
import { auth, db } from '@/src/lib/firebase';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  doc,
  setDoc,
  updateDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import {
  handleFirestoreError,
  OperationType,
  subscribeFirestoreErrors,
} from '@/src/lib/firestoreErrors';
import { calculateDistanceKm, formatDistance } from '@/src/lib/geo';
import { subscribeTheme, toggleThemeQuick } from '@/src/lib/theme';
import { showToast } from '@/src/lib/toast';
import {
  getActiveEngineSummary,
  subscribeAIProviderPreference,
} from '@/src/services/aiService';
import { subscribeOfflineEngine } from '@/src/services/offlineAiService';
import {
  enterSandboxMode,
  getSandboxState,
  subscribeSandbox,
  updateSandbox,
  type SandboxState,
} from '@/src/lib/localDemoStore';
import {
  Sun,
  Moon,
  UserCircle,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  X,
  Cpu,
  WifiOff,
  Radio,
  HeartPulse,
  Lock,
  BatteryCharging,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  triageStrictness: 'Standard',
  autoDispatch: true,
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [userRole, setUserRole] = useState<AppRole>('Citizen');
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [currentView, setCurrentView] = useState<AppRole | 'Profile'>('Citizen');

  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');
  const [activeBroadcast, setActiveBroadcast] = useState<EmergencyBroadcast | null>(null);
  const [dismissedBroadcastIds, setDismissedBroadcastIds] = useState<Set<string>>(() => new Set());
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [systemConfig, setSystemConfig] = useState<SystemConfig>(DEFAULT_SYSTEM_CONFIG);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [toolkitOpen, setToolkitOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [vaultLocked, setVaultLocked] = useState(() => getVaultStatus().locked);
  const [batterySaver, setBatterySaver] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [engineSummary, setEngineSummary] = useState(() => getActiveEngineSummary());
  const [sandbox, setSandbox] = useState<SandboxState>(() => getSandboxState());

  const userLocationRef = useRef<{ lat: number; lng: number } | null>(null);
  const meshNotifRef = useRef<boolean>(true);
  const dismissedRef = useRef<Set<string>>(dismissedBroadcastIds);

  useEffect(() => {
    userLocationRef.current = userLocation;
  }, [userLocation]);

  useEffect(() => {
    meshNotifRef.current = userProfile?.meshNotifications ?? true;
  }, [userProfile?.meshNotifications]);

  useEffect(() => {
    dismissedRef.current = dismissedBroadcastIds;
  }, [dismissedBroadcastIds]);

  // Sync theme, sandbox, AI engine pill, and Firestore error toasts
  useEffect(() => {
    const unsubTheme = subscribeTheme(({ resolved }) => setResolvedTheme(resolved));
    const unsubSandbox = subscribeSandbox(setSandbox);
    const unsubEngine = subscribeOfflineEngine(() => setEngineSummary(getActiveEngineSummary()));
    const unsubPref = subscribeAIProviderPreference(() => setEngineSummary(getActiveEngineSummary()));
    const unsubFsErrors = subscribeFirestoreErrors((err) => {
      showToast({
        title: 'Sync notice',
        description: err.friendlyMessage,
        tone: 'error',
      });
    });

    const handleOnline = () => {
      setIsOffline(false);
      setEngineSummary(getActiveEngineSummary());
      showToast({ title: 'Connection restored', description: 'Cloud sync resumed.', tone: 'success' });
    };
    const handleOffline = () => {
      setIsOffline(true);
      setEngineSummary(getActiveEngineSummary());
      showToast({
        title: 'Offline Mode Active',
        description: 'Local Gemma & Offline Clinical Protocol remain ready.',
        tone: 'warning',
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unsubTheme();
      unsubSandbox();
      unsubEngine();
      unsubPref();
      unsubFsErrors();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isSandboxMode = !user && sandbox.active;
  const effectiveRole: AppRole = isSandboxMode ? sandbox.role : userRole;
  const effectivePatients: PatientRecord[] = isSandboxMode ? sandbox.patients : patients;
  const effectiveConfig: SystemConfig = isSandboxMode ? sandbox.systemConfig : systemConfig;
  const effectiveProfile: UserProfile | null = isSandboxMode ? sandbox.profile : userProfile;
  const effectiveIsAdmin = isSandboxMode ? sandbox.role === 'Admin' : isAdmin;
  const effectiveIsVerified = isSandboxMode ? true : isVerified;

  // Apply role theme class on :root
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('theme-citizen', 'theme-doctor', 'theme-ngo', 'theme-admin');
    const activeTheme = currentView === 'Profile' ? effectiveRole : currentView;
    if (activeTheme === 'Doctor') root.classList.add('theme-doctor');
    else if (activeTheme === 'NGO') root.classList.add('theme-ngo');
    else if (activeTheme === 'Admin') root.classList.add('theme-admin');
    else root.classList.add('theme-citizen');
  }, [currentView, effectiveRole]);

  useEffect(() => {
    document.documentElement.dataset.powerSave = batterySaver ? 'true' : 'false';
  }, [batterySaver]);

  // Monitor battery level via Battery Status API (when supported) and suggest power-save <20%
  useEffect(() => {
    const nav = navigator as unknown as {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
        removeEventListener: (ev: string, fn: () => void) => void;
      }>;
    };
    if (!nav.getBattery) return;

    let batteryObj: Awaited<ReturnType<NonNullable<typeof nav.getBattery>>> | null = null;
    const handleBatteryChange = () => {
      if (!batteryObj) return;
      setBatteryLevel(batteryObj.level);
      if (batteryObj.level <= 0.2 && !batteryObj.charging) {
        setBatterySaver(true);
      }
    };

    nav
      .getBattery()
      .then((b) => {
        batteryObj = b;
        handleBatteryChange();
        b.addEventListener('levelchange', handleBatteryChange);
        b.addEventListener('chargingchange', handleBatteryChange);
      })
      .catch(() => {});

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', handleBatteryChange);
        batteryObj.removeEventListener('chargingchange', handleBatteryChange);
      }
    };
  }, []);

  // Geolocation watcher (adapts accuracy & interval in Battery-Saver Crisis Mode)
  useEffect(() => {
    if (!('geolocation' in navigator) || (!user && !isSandboxMode)) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const newLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(newLoc);

        if (user && (isAdmin || ((userRole === 'Doctor' || userRole === 'NGO') && isVerified))) {
          setDoc(
            doc(db, 'responder_locations', user.uid),
            {
              location: newLoc,
              role: userRole,
              timestamp: Date.now(),
            },
            { merge: true }
          ).catch((err) => {
            console.error('Failed to update responder location:', err);
          });
        }
      },
      () => {
        // user denied or unavailable
      },
      {
        enableHighAccuracy: !batterySaver,
        maximumAge: batterySaver ? 60000 : 15000,
        timeout: 6000,
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [user, userRole, isAdmin, isVerified, isSandboxMode, batterySaver]);

  // Firebase Auth & real-time user profile listener (fixes sign-up race condition)
  useEffect(() => {
    let unsubUserDoc: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }

      if (!currentUser) {
        setUser(null);
        setUserProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        setNeedsSetup(false);
        setLoading(false);
        return;
      }

      setUser(currentUser);
      let hasAdminClaim = false;
      try {
        const tokenResult = await currentUser.getIdTokenResult();
        hasAdminClaim = tokenResult.claims.admin === true;
      } catch (e) {
        console.error('Error reading auth token claims:', e);
      }

      if (hasAdminClaim) {
        setIsAdmin(true);
        setIsVerified(true);
        setUserRole('Admin');
        setCurrentView('Admin');
        setNeedsSetup(false);
      } else {
        setIsAdmin(false);
      }

      unsubUserDoc = onSnapshot(
        doc(db, 'users', currentUser.uid),
        async (userSnap) => {
          if (hasAdminClaim) {
            if (!userSnap.exists() || userSnap.data()?.role !== 'Admin' || userSnap.data()?.verified !== true) {
              await setDoc(
                doc(db, 'users', currentUser.uid),
                {
                  role: 'Admin',
                  verified: true,
                  createdAt: userSnap.exists() ? userSnap.data().createdAt : Date.now(),
                },
                { merge: true }
              ).catch(() => {});
            }
            if (userSnap.exists()) {
              setUserProfile({ ...(userSnap.data() as UserProfile), uid: currentUser.uid });
            }
            setLoading(false);
            return;
          }

          if (userSnap.exists() && userSnap.data()?.role) {
            const data = userSnap.data() as UserProfile;
            const effective: AppRole = data.role === 'Admin' ? 'Citizen' : data.role;
            setUserProfile({ ...data, uid: currentUser.uid });
            setUserRole(effective);
            setIsVerified(data.verified === true);
            setNeedsSetup(false);
            setCurrentView((prev) => (prev === 'Profile' ? prev : effective));
          } else {
            setIsVerified(false);
            setNeedsSetup(true);
          }
          setLoading(false);
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`, { silent: true });
          setLoading(false);
        }
      );
    });

    return () => {
      unsubAuth();
      if (unsubUserDoc) unsubUserDoc();
    };
  }, []);

  // Live Firestore triage_records & system_config subscriptions
  useEffect(() => {
    if (!user) return;

    const q = query(collection(db, 'triage_records'), orderBy('timestamp', 'desc'));
    const unsubPatients = onSnapshot(
      q,
      (snapshot) => {
        const records: PatientRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as PatientRecord;
          records.push({
            ...data,
            id: docSnap.id,
            hasPendingWrites: docSnap.metadata.hasPendingWrites,
          });
        });
        setPatients(records);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'triage_records', { silent: true })
    );

    const unsubConfig = onSnapshot(
      doc(db, 'resources', 'system_config'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setSystemConfig({
            triageStrictness:
              data.triageStrictness === 'Strict' || data.triageStrictness === 'Lenient'
                ? data.triageStrictness
                : 'Standard',
            autoDispatch: data.autoDispatch !== false,
          });
        }
      },
      () => {
        // retain defaults
      }
    );

    return () => {
      unsubPatients();
      unsubConfig();
    };
  }, [user]);

  const computeBroadcastDistanceKm = (broadcast: EmergencyBroadcast): number | null => {
    const loc = userLocationRef.current;
    if (!loc || !broadcast.location || typeof broadcast.location === 'string') return null;
    if (typeof broadcast.location.lat !== 'number' || typeof broadcast.location.lng !== 'number') return null;
    return calculateDistanceKm(loc.lat, loc.lng, broadcast.location.lat, broadcast.location.lng);
  };

  // Live Broadcast listener (decoupled from userLocation updates to prevent spam!)
  useEffect(() => {
    if (!user) return;

    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    const q = query(collection(db, 'broadcasts'), orderBy('timestamp', 'desc'), limit(1));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added' || change.type === 'modified') {
            const broadcast = { ...(change.doc.data() as EmergencyBroadcast), id: change.doc.id };
            const isRecent = Date.now() - broadcast.timestamp < 1000 * 60 * 60;
            if (!isRecent || dismissedRef.current.has(broadcast.id)) return;

            const distKm = computeBroadcastDistanceKm(broadcast);
            const isNearby = distKm !== null && distKm < 5;
            const isGlobalOrUrgent =
              distKm === null || broadcast.severity === 'Critical' || broadcast.severity === 'High';

            if (isNearby || (isGlobalOrUrgent && (meshNotifRef.current || broadcast.severity === 'Critical'))) {
              setActiveBroadcast(broadcast);
            }

            if (
              change.type === 'added' &&
              meshNotifRef.current &&
              'Notification' in window &&
              Notification.permission === 'granted'
            ) {
              new Notification(
                isNearby ? `NEARBY EMERGENCY (${formatDistance(distKm!)})` : `Citadel Alert: ${broadcast.severity}`,
                {
                  body: `${broadcast.type}${broadcast.message ? `\n${broadcast.message}` : ''}`,
                  icon: '/pwa-192x192.png',
                }
              );
            }
          }
        });
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'broadcasts', { silent: true })
    );

    return () => unsubscribe();
  }, [user]);

  // Surface latest recent broadcast in Sandbox Mode too
  useEffect(() => {
    if (!isSandboxMode || sandbox.broadcasts.length === 0) return;
    const latest = sandbox.broadcasts[0];
    if (Date.now() - latest.timestamp < 1000 * 60 * 5 && !dismissedRef.current.has(latest.id)) {
      setActiveBroadcast(latest);
    }
  }, [isSandboxMode, sandbox.broadcasts[0]?.id]);

  if (vaultLocked) {
    return <VaultLockScreen onUnlocked={() => setVaultLocked(false)} />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-3 text-accent font-display">
        <ShieldCheck className="w-12 h-12 animate-pulse" />
        <p className="text-sm font-mono uppercase tracking-widest text-text-muted">Initializing Citadel...</p>
      </div>
    );
  }

  if ((!user || needsSetup) && !isSandboxMode) {
    return (
      <div className="min-h-screen bg-background text-text font-sans selection:bg-accent/25">
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2">
          <NeuButton
            variant="glass"
            onClick={() => setToolkitOpen(true)}
            aria-label="Open Offline Emergency Toolkit"
            className="px-3 py-2 text-[11px] rounded-full"
          >
            <HeartPulse className="w-3.5 h-3.5 text-red-500" />
            <span className="hidden sm:inline">Toolkit</span>
          </NeuButton>
          <NeuButton
            variant="glass"
            onClick={() => setAiModalOpen(true)}
            className="px-3 py-2 text-[11px] rounded-full"
          >
            <Cpu className="w-3.5 h-3.5 text-accent" /> {engineSummary.label}
          </NeuButton>
          <NeuButton
            variant="glass"
            onClick={() => toggleThemeQuick()}
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-10 h-10 p-0 rounded-full"
          >
            {resolvedTheme === 'dark' ? <Sun className="w-4 h-4 text-accent" /> : <Moon className="w-4 h-4 text-text" />}
          </NeuButton>
        </div>

        <AuthView
          user={user}
          onSetupComplete={(role) => {
            setUserRole(role);
            setIsVerified(false);
            setCurrentView(role);
            setNeedsSetup(false);
          }}
          onEnterOfflineSandbox={(role) => {
            enterSandboxMode(role, userLocation || undefined);
            setCurrentView(role);
            showToast({
              title: 'Offline Emergency Sandbox Active',
              description: 'All data stays on-device. Switch roles freely or load Local Gemma.',
              tone: 'info',
            });
          }}
          onOpenAIEngine={() => setAiModalOpen(true)}
        />

        <AIEngineModal open={aiModalOpen} onClose={() => setAiModalOpen(false)} />
        <EmergencyToolkitModal
          open={toolkitOpen}
          onClose={() => setToolkitOpen(false)}
          batterySaver={batterySaver}
          onToggleBatterySaver={() => setBatterySaver((v) => !v)}
          batteryLevel={batteryLevel}
        />
        <ToastRegion />
      </div>
    );
  }

  const broadcastDistKm = activeBroadcast ? computeBroadcastDistanceKm(activeBroadcast) : null;
  const isNearbyIncident = broadcastDistKm !== null && broadcastDistKm < 5;
  const pendingWritesCount = effectivePatients.filter((p) => p.hasPendingWrites).length;
  const canManageOps = effectiveIsAdmin || ((effectiveRole === 'Doctor' || effectiveRole === 'NGO') && effectiveIsVerified);

  const handleToggleAcceptBroadcast = async (broadcast: EmergencyBroadcast) => {
    const uid = isSandboxMode ? 'med_unit_04' : user?.uid;
    if (!uid) return;
    const alreadyAccepted = Boolean(broadcast.acceptedBy?.includes(uid));

    if (isSandboxMode) {
      updateSandbox((prev) => ({
        ...prev,
        broadcasts: prev.broadcasts.map((b) => {
          if (b.id !== broadcast.id) return b;
          const set = new Set(b.acceptedBy || []);
          if (alreadyAccepted) set.delete(uid);
          else set.add(uid);
          return { ...b, acceptedBy: Array.from(set) };
        }),
      }));
      setActiveBroadcast((prev) => {
        if (!prev) return null;
        const set = new Set(prev.acceptedBy || []);
        if (alreadyAccepted) set.delete(uid);
        else set.add(uid);
        return { ...prev, acceptedBy: Array.from(set) };
      });
      return;
    }

    try {
      await updateDoc(doc(db, 'broadcasts', broadcast.id), {
        acceptedBy: alreadyAccepted ? arrayRemove(uid) : arrayUnion(uid),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `broadcasts/${broadcast.id}`);
    }
  };

  return (
    <div className="min-h-screen bg-background text-text pb-20 font-sans selection:bg-accent/25">
      {/* Top Sticky Command Header */}
      <header className="sticky top-0 z-50 bg-background/85 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setCurrentView(effectiveRole)}
              className="flex items-center gap-2 font-display font-extrabold text-lg text-text hover:text-accent transition-colors cursor-pointer shrink-0"
            >
              <span className="w-8 h-8 rounded-xl bg-accent text-accent-fg flex items-center justify-center shadow-sm">
                {currentView === 'Admin' ? <ShieldAlert className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
              </span>
              <span>Citadel</span>
            </button>

            <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-mono bg-surface px-2.5 py-1 rounded-full border border-border text-text-muted">
              Role: <strong className="text-accent">{effectiveRole}</strong>
            </span>

            {isSandboxMode ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono bg-amber-500/12 text-amber-600 dark:text-amber-400 px-2.5 py-1 rounded-full border border-amber-500/30">
                <WifiOff className="w-3 h-3" /> Offline Sandbox
              </span>
            ) : isOffline ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono bg-orange-500/12 text-orange-600 dark:text-orange-400 px-2.5 py-1 rounded-full border border-orange-500/30">
                <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                Offline ({pendingWritesCount} queued)
              </span>
            ) : pendingWritesCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono bg-sky-500/12 text-sky-600 dark:text-sky-400 px-2.5 py-1 rounded-full border border-sky-500/30">
                <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse" />
                Syncing...
              </span>
            ) : null}
          </div>

          {/* Sandbox Role Switcher */}
          {isSandboxMode && (
            <nav aria-label="Sandbox role switcher" className="flex items-center gap-1 bg-surface-inset p-1 rounded-xl border border-border order-3 sm:order-2 w-full sm:w-auto justify-center">
              {(['Citizen', 'Doctor', 'NGO', 'Admin'] as AppRole[]).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => {
                    updateSandbox((prev) => ({
                      ...prev,
                      role,
                      profile: { ...prev.profile, role },
                    }));
                    setCurrentView(role);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    currentView === role
                      ? 'bg-accent text-accent-fg shadow-xs'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  {role}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2 order-2 sm:order-3">
            {/* Offline Emergency Toolkit Button */}
            <button
              type="button"
              onClick={() => setToolkitOpen(true)}
              title="Offline Emergency Toolkit (CPR Metronome, Whistle, Hotlines, Language)"
              aria-label="Open Offline Emergency Toolkit"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                batterySaver
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-600 dark:text-emerald-400'
                  : 'bg-surface border-border hover:border-red-500/50 text-text'
              }`}
            >
              {batterySaver ? (
                <BatteryCharging className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <HeartPulse className="w-3.5 h-3.5 text-red-500" />
              )}
              <span className="hidden lg:inline">{batterySaver ? 'Eco' : 'Toolkit'}</span>
            </button>

            {/* Local Gemma / AI Engine Pill */}
            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              title="Open Local Gemma & AI Engine Hub"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono font-semibold bg-surface border border-border hover:border-accent/60 text-text transition-colors cursor-pointer shadow-xs"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  engineSummary.source === 'local-gemma-webgpu' || engineSummary.source === 'local-gemma-server'
                    ? 'bg-emerald-500'
                    : engineSummary.source === 'cloud-gemini'
                      ? 'bg-sky-500'
                      : 'bg-amber-500'
                }`}
              />
              <Cpu className="w-3.5 h-3.5 text-accent" />
              <span className="hidden sm:inline max-w-[130px] truncate">{engineSummary.label}</span>
            </button>

            {/* Cybersecurity & Vault Center */}
            <button
              type="button"
              onClick={() => setSecurityOpen(true)}
              title="Cybersecurity Center & AES-256-GCM Vault"
              aria-label="Open Cybersecurity and Vault Center"
              className="p-2 rounded-full border bg-surface border-border text-text-muted hover:text-emerald-500 hover:border-emerald-500/50 transition-colors cursor-pointer"
            >
              <Lock className="w-4 h-4" />
            </button>

            {currentView !== 'Citizen' && !isSandboxMode && (
              <button
                type="button"
                onClick={() => setCurrentView('Citizen')}
                className="bg-red-600/12 border border-red-500/35 text-red-600 dark:text-red-400 font-bold px-3 py-1.5 rounded-full text-xs font-mono hover:bg-red-600 hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> SOS
              </button>
            )}

            <button
              type="button"
              onClick={() => setCurrentView(currentView === 'Profile' ? effectiveRole : 'Profile')}
              aria-label="Toggle operator profile"
              className={`p-2 rounded-full border transition-colors cursor-pointer ${
                currentView === 'Profile'
                  ? 'bg-accent/15 border-accent text-accent'
                  : 'bg-surface border-border text-text-muted hover:text-text'
              }`}
            >
              <UserCircle className="w-5 h-5" />
            </button>

            <NeuButton
              variant="glass"
              onClick={() => toggleThemeQuick()}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="w-9 h-9 p-0 rounded-full shrink-0"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4 text-accent" /> : <Moon className="w-4 h-4 text-text" />}
            </NeuButton>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="px-4 pt-5">
        {!isSandboxMode && !effectiveIsAdmin && !effectiveIsVerified && (effectiveRole === 'Doctor' || effectiveRole === 'NGO') && (
          <div className="max-w-6xl mx-auto mb-5 p-3.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-medium flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Your <strong>{effectiveRole}</strong> account is pending admin verification. Read-only monitoring is active; privileged dispatch, inventory, and broadcast edits unlock once verified.
            </span>
          </div>
        )}

        {currentView === 'Citizen' && (
          <CitizenView
            patients={effectivePatients}
            systemConfig={effectiveConfig}
            userProfile={effectiveProfile}
            isSandbox={isSandboxMode}
            onOpenAIEngine={() => setAiModalOpen(true)}
            onOpenToolkit={() => setToolkitOpen(true)}
          />
        )}
        {currentView === 'Doctor' && (
          <DoctorView
            patients={effectivePatients}
            canManage={canManageOps}
            userLocation={userLocation}
            isSandbox={isSandboxMode}
          />
        )}
        {currentView === 'NGO' && (
          <NGOView
            patients={effectivePatients}
            canManage={canManageOps}
            userLocation={userLocation}
            isSandbox={isSandboxMode}
          />
        )}
        {currentView === 'Admin' && effectiveIsAdmin && (
          <AdminView
            systemConfig={effectiveConfig}
            userLocation={userLocation}
            isSandbox={isSandboxMode}
          />
        )}
        {currentView === 'Profile' && (
          <ProfileView
            isSandbox={isSandboxMode}
            onOpenAIEngine={() => setAiModalOpen(true)}
          />
        )}
      </main>

      {/* Global Emergency Broadcast Alert Banner */}
      <AnimatePresence>
        {activeBroadcast && (
          <motion.div
            initial={{ opacity: 0, y: -36, x: '-50%', scale: 0.96 }}
            animate={{ opacity: 1, y: 0, x: '-50%', scale: 1 }}
            exit={{ opacity: 0, y: -24, x: '-50%', scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            role="alert"
            className={`fixed top-18 left-1/2 z-[1200] w-[92%] max-w-lg text-white px-5 py-4 rounded-2xl shadow-2xl border flex items-start gap-3.5 backdrop-blur-md ${
              isNearbyIncident || activeBroadcast.severity === 'Critical'
                ? 'bg-red-700/95 border-red-300/60'
                : activeBroadcast.severity === 'High'
                  ? 'bg-orange-700/95 border-orange-300/50'
                  : activeBroadcast.severity === 'Medium'
                    ? 'bg-amber-700/95 border-amber-300/50'
                    : 'bg-slate-800/95 border-sky-400/50'
            }`}
          >
            <Radio className="w-5 h-5 shrink-0 mt-0.5 animate-pulse" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <div className="flex justify-between items-start gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-wider font-bold">
                  {isNearbyIncident ? (
                    <span className="bg-white text-red-700 px-2 py-0.5 rounded font-extrabold">
                      NEARBY · {formatDistance(broadcastDistKm!)}
                    </span>
                  ) : (
                    <span className="bg-black/25 px-2 py-0.5 rounded">
                      {activeBroadcast.severity} Severity Alert
                    </span>
                  )}
                  <span className="opacity-80">{new Date(activeBroadcast.timestamp).toLocaleTimeString()}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDismissedBroadcastIds((prev) => new Set(prev).add(activeBroadcast.id));
                    setActiveBroadcast(null);
                  }}
                  aria-label="Dismiss emergency broadcast"
                  className="bg-black/20 hover:bg-black/40 text-white rounded-full p-1 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="font-display font-bold text-base leading-snug mt-1 text-white">
                {activeBroadcast.type}
              </p>
              {activeBroadcast.message && (
                <p className="text-xs text-white/90 mt-1 leading-relaxed">{activeBroadcast.message}</p>
              )}

              <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-white/20">
                <span className="text-[11px] font-mono text-white/85">
                  {activeBroadcast.acceptedBy?.length
                    ? `${activeBroadcast.acceptedBy.length} responder(s) responding`
                    : 'Awaiting responder acknowledgement'}
                </span>

                {canManageOps && (
                  <button
                    type="button"
                    onClick={() => handleToggleAcceptBroadcast(activeBroadcast)}
                    className="px-3 py-1 rounded-lg bg-white text-slate-900 font-bold text-xs hover:bg-white/90 transition-colors cursor-pointer"
                  >
                    {activeBroadcast.acceptedBy?.includes(isSandboxMode ? 'med_unit_04' : user?.uid || '')
                      ? 'Leave Response'
                      : 'Accept Dispatch'}
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <SupportChatbot onOpenAIEngine={() => setAiModalOpen(true)} />
      <AIEngineModal open={aiModalOpen} onClose={() => setAiModalOpen(false)} />
      <EmergencyToolkitModal
        open={toolkitOpen}
        onClose={() => setToolkitOpen(false)}
        batterySaver={batterySaver}
        onToggleBatterySaver={() => setBatterySaver((v) => !v)}
        batteryLevel={batteryLevel}
      />
      <SecurityModal
        open={securityOpen}
        onClose={() => setSecurityOpen(false)}
        isSandbox={isSandboxMode}
        isAuthenticated={Boolean(user)}
        onVaultLocked={() => setVaultLocked(true)}
      />
      <ToastRegion />
    </div>
  );
}
