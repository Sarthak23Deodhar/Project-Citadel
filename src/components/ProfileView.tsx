import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import {
  User,
  LogOut,
  Settings,
  ShieldCheck,
  Mail,
  Phone,
  MapPin,
  Calendar,
  Loader2,
  Fingerprint,
  Camera,
  HeartPulse,
  Monitor,
  Sun,
  Moon,
  Save,
  Cpu,
} from 'lucide-react';
import { auth, db, storage } from '../lib/firebase';
import { signOut, updateProfile } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { showToast } from '../lib/toast';
import {
  applyThemePreference,
  subscribeTheme,
} from '../lib/theme';
import {
  exitSandboxMode,
  getSandboxState,
  subscribeSandbox,
  updateSandbox,
} from '../lib/localDemoStore';
import type { ThemePreference, UserProfile } from '../types';

interface ProfileViewProps {
  isSandbox?: boolean;
  onOpenAIEngine?: () => void;
}

const BLOOD_TYPES = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export function ProfileView({ isSandbox = false, onOpenAIEngine }: ProfileViewProps) {
  const firebaseUser = auth.currentUser;

  const [profile, setProfile] = useState<UserProfile>({
    role: 'Citizen',
    verified: false,
    fullName: '',
    phone: '',
    address: '',
    birthdate: '',
    bloodType: '',
    allergies: '',
    emergencyContact: '',
    meshNotifications: true,
    biometricAuth: false,
    sosMessage: 'I need emergency assistance immediately.',
  });
  const [loading, setLoading] = useState(!isSandbox);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [biometricHardware, setBiometricHardware] = useState<boolean | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>('system');
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return subscribeTheme(({ preference, resolved }) => {
      setThemePref(preference);
      setResolvedTheme(resolved);
    });
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        .then(setBiometricHardware)
        .catch(() => setBiometricHardware(false));
    } else {
      setBiometricHardware(false);
    }
  }, []);

  useEffect(() => {
    if (isSandbox) {
      return subscribeSandbox((s) => {
        setProfile(s.profile);
        setLoading(false);
      });
    }

    if (!firebaseUser) return;
    const fetchUserData = async () => {
      try {
        const docSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (docSnap.exists()) {
          const data = docSnap.data() as Partial<UserProfile>;
          setProfile((prev) => ({
            ...prev,
            ...data,
            email: firebaseUser.email || data.email,
            photoURL: firebaseUser.photoURL || data.photoURL,
            meshNotifications: data.meshNotifications ?? true,
            biometricAuth: data.biometricAuth ?? false,
            sosMessage: data.sosMessage || 'I need emergency assistance immediately.',
          }));
        }
      } catch (e) {
        handleFirestoreError(e, OperationType.GET, `users/${firebaseUser.uid}`);
      } finally {
        setLoading(false);
      }
    };
    fetchUserData();
  }, [firebaseUser, isSandbox]);

  const persistFields = async (patch: Partial<UserProfile>, toastTitle?: string) => {
    setProfile((prev) => ({ ...prev, ...patch }));

    if (isSandbox) {
      updateSandbox((prev) => ({
        ...prev,
        profile: { ...prev.profile, ...patch },
      }));
      if (toastTitle) showToast({ title: toastTitle, tone: 'success' });
      return;
    }

    if (!firebaseUser) return;
    setSaving(true);
    try {
      // Never send role or verified from client self-update (protected by firestore.rules)
      const { role: _r, verified: _v, uid: _u, ...safePatch } = patch;
      await setDoc(doc(db, 'users', firebaseUser.uid), safePatch, { merge: true });
      if (toastTitle) showToast({ title: toastTitle, tone: 'success' });
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
      showToast({ title: 'Could not save profile', description: info.friendlyMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistFields(
      {
        fullName: profile.fullName?.trim() || '',
        phone: profile.phone?.trim() || '',
        address: profile.address?.trim() || '',
        birthdate: profile.birthdate || '',
        bloodType: profile.bloodType || '',
        allergies: profile.allergies?.trim() || '',
        emergencyContact: profile.emergencyContact?.trim() || '',
        sosMessage: profile.sosMessage?.trim() || '',
      },
      'Operator profile & Medical ID saved'
    );
  };

  const handleToggleBiometric = async () => {
    const next = !profile.biometricAuth;
    if (next && biometricHardware === false) {
      showToast({
        title: 'Biometric authenticator unavailable',
        description: 'This browser/device does not report a Face ID / Touch ID / Windows Hello authenticator.',
        tone: 'warning',
      });
      return;
    }
    await persistFields(
      { biometricAuth: next },
      next ? 'Platform biometric preference enabled' : 'Biometric preference disabled'
    );
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (isSandbox) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        persistFields({ photoURL: dataUrl }, 'Local profile photo updated');
      };
      reader.readAsDataURL(file);
      return;
    }

    if (!firebaseUser) return;
    if (!navigator.onLine) {
      showToast({
        title: 'Offline',
        description: 'Cloud profile photo upload requires an internet connection.',
        tone: 'warning',
      });
      return;
    }

    try {
      setUploadingImage(true);
      const storageRef = ref(storage, `profile_pictures/${firebaseUser.uid}_${Date.now()}`);
      await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(storageRef);
      await updateProfile(firebaseUser, { photoURL: downloadURL });
      await persistFields({ photoURL: downloadURL }, 'Profile photo updated');
    } catch (err) {
      console.error('Failed to upload image:', err);
      showToast({ title: 'Photo upload failed', description: 'Check Firebase Storage permissions.', tone: 'error' });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleLogout = async () => {
    if (isSandbox) {
      exitSandboxMode();
      showToast({ title: 'Exited Offline Sandbox', tone: 'info' });
      return;
    }
    try {
      await signOut(auth);
      showToast({ title: 'Signed out securely', tone: 'info' });
    } catch (err) {
      console.error('Logout failed:', err);
    }
  };

  if (!isSandbox && !firebaseUser) return null;

  const displayPhoto = profile.photoURL || firebaseUser?.photoURL;
  const displayEmail = profile.email || firebaseUser?.email || 'No email associated';
  const roleLabel = isSandbox
    ? `${getSandboxState().role} (Offline Sandbox)`
    : profile.role === 'Doctor' || profile.role === 'NGO'
      ? `${profile.role} (${profile.verified ? 'Verified' : 'Pending Verification'})`
      : profile.role;

  return (
    <div className="max-w-3xl mx-auto py-2 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display text-text font-bold tracking-tight flex items-center gap-3">
            <User className="text-accent w-7 h-7" /> Operator Profile &amp; Medical ID
          </h1>
          <p className="text-xs text-text-muted mt-1">
            Emergency demographics and Medical ID are automatically attached to SOS dispatches.
          </p>
        </div>
        {onOpenAIEngine && (
          <NeuButton variant="neu-flat" onClick={onOpenAIEngine}>
            <Cpu className="w-4 h-4 text-accent" /> AI Engine Settings
          </NeuButton>
        )}
      </div>

      {/* Identity Summary Card */}
      <NeuCard className="flex flex-col sm:flex-row items-center gap-6 relative">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/75 backdrop-blur-sm z-10 rounded-2xl">
            <Loader2 className="w-7 h-7 text-accent animate-spin" />
          </div>
        )}

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Change profile photo"
          className="relative group cursor-pointer rounded-full shrink-0"
        >
          {uploadingImage ? (
            <div className="w-24 h-24 rounded-full bg-surface-inset flex items-center justify-center border border-accent">
              <Loader2 className="w-7 h-7 text-accent animate-spin" />
            </div>
          ) : displayPhoto ? (
            <img
              src={displayPhoto}
              alt={profile.fullName || 'Operator'}
              className="w-24 h-24 rounded-full border-2 border-accent/40 shadow-md object-cover"
            />
          ) : (
            <div className="w-24 h-24 rounded-full bg-surface-inset border border-border-strong flex items-center justify-center">
              <User className="w-9 h-9 text-text-muted" />
            </div>
          )}
          <span className="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
            <Camera className="w-6 h-6 text-white" />
          </span>
        </button>
        <input
          type="file"
          ref={fileInputRef}
          className="hidden"
          accept="image/*"
          onChange={handleImageUpload}
        />

        <div className="flex-1 text-center sm:text-left min-w-0">
          <h2 className="text-2xl font-display font-bold text-text truncate">
            {profile.fullName || firebaseUser?.displayName || 'Unnamed Operator'}
          </h2>
          <p className="text-xs font-mono text-text-muted flex items-center justify-center sm:justify-start gap-2 mt-1">
            <Mail className="w-3.5 h-3.5 shrink-0" /> {displayEmail}
          </p>
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mt-3">
            <span className="inline-flex px-3 py-1 bg-accent/12 border border-accent/35 rounded-full text-accent text-[11px] uppercase tracking-wider font-bold items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              {roleLabel}
            </span>
            {profile.bloodType && (
              <span className="inline-flex px-2.5 py-1 bg-red-500/12 border border-red-500/30 rounded-full text-red-600 dark:text-red-400 text-[11px] font-mono font-bold items-center gap-1">
                <HeartPulse className="w-3.5 h-3.5" /> Blood {profile.bloodType}
              </span>
            )}
          </div>
        </div>
      </NeuCard>

      {/* Editable Operator & Medical ID Form */}
      <form onSubmit={handleSaveDetails} className="space-y-6">
        <NeuCard className="space-y-4">
          <h3 className="text-base font-display font-bold text-text flex items-center gap-2 border-b border-border pb-3">
            <HeartPulse className="w-5 h-5 text-red-500" /> Personal &amp; Emergency Medical ID
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                Full Name
              </label>
              <input
                id="prof-name"
                type="text"
                autoComplete="name"
                value={profile.fullName || ''}
                onChange={(e) => setProfile({ ...profile, fullName: e.target.value })}
                className="glass-input text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-phone" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                <Phone className="w-3 h-3 inline mr-1" /> Phone
              </label>
              <input
                id="prof-phone"
                type="tel"
                autoComplete="tel"
                value={profile.phone || ''}
                onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                className="glass-input text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-address" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                <MapPin className="w-3 h-3 inline mr-1" /> Base Address / Sector
              </label>
              <input
                id="prof-address"
                type="text"
                autoComplete="street-address"
                value={profile.address || ''}
                onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                className="glass-input text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-bday" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                <Calendar className="w-3 h-3 inline mr-1" /> Birthdate
              </label>
              <input
                id="prof-bday"
                type="date"
                autoComplete="bday"
                value={profile.birthdate || ''}
                onChange={(e) => setProfile({ ...profile, birthdate: e.target.value })}
                className="glass-input text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-blood" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                Blood Type
              </label>
              <select
                id="prof-blood"
                value={profile.bloodType || ''}
                onChange={(e) => setProfile({ ...profile, bloodType: e.target.value })}
                className="glass-input text-sm"
              >
                {BLOOD_TYPES.map((bt) => (
                  <option key={bt || 'unknown'} value={bt}>
                    {bt || 'Not specified'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prof-contact" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
                Emergency Contact
              </label>
              <input
                id="prof-contact"
                type="text"
                placeholder="Name & phone number"
                value={profile.emergencyContact || ''}
                onChange={(e) => setProfile({ ...profile, emergencyContact: e.target.value })}
                className="glass-input text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="prof-allergies" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
              Known Allergies / Chronic Conditions
            </label>
            <input
              id="prof-allergies"
              type="text"
              placeholder="e.g. Penicillin allergy, Type 1 Diabetes, Asthma..."
              value={profile.allergies || ''}
              onChange={(e) => setProfile({ ...profile, allergies: e.target.value })}
              className="glass-input text-sm"
            />
          </div>

          <div>
            <label htmlFor="prof-sos-msg" className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-1.5">
              Default SOS Pre-fill Message
            </label>
            <textarea
              id="prof-sos-msg"
              value={profile.sosMessage || ''}
              onChange={(e) => setProfile({ ...profile, sosMessage: e.target.value })}
              placeholder="Optional template pre-filled when activating SOS..."
              className="glass-input text-sm h-20 resize-none"
            />
          </div>

          <div className="flex justify-end pt-1">
            <NeuButton type="submit" variant="primary" disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Profile &amp; Medical ID
            </NeuButton>
          </div>
        </NeuCard>
      </form>

      {/* Appearance & Operational Preferences */}
      <NeuCard className="space-y-5">
        <h3 className="text-base font-display font-bold text-text flex items-center gap-2 border-b border-border pb-3">
          <Settings className="text-accent w-5 h-5" /> Appearance &amp; Security
        </h3>

        {/* Three-state Color Scheme Control per Modern Web Guidance */}
        <div>
          <span className="block text-xs font-mono uppercase tracking-wider text-text-muted mb-2">
            Color Scheme
          </span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Color scheme">
            {(
              [
                {
                  id: 'system',
                  label: `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`,
                  icon: <Monitor className="w-4 h-4" />,
                },
                { id: 'light', label: 'Light', icon: <Sun className="w-4 h-4" /> },
                { id: 'dark', label: 'Dark', icon: <Moon className="w-4 h-4" /> },
              ] as const
            ).map((opt) => {
              const active = themePref === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => applyThemePreference(opt.id)}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-accent/15 border-accent text-accent'
                      : 'bg-surface border-border text-text-muted hover:text-text'
                  }`}
                >
                  {opt.icon}
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-border">
          <div className="flex items-center justify-between gap-4 py-1">
            <div>
              <p className="text-sm font-semibold text-text">Emergency Broadcast Notifications</p>
              <p className="text-xs text-text-muted">Show nearby alert banners and OS notifications when alerts arrive.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(profile.meshNotifications)}
              onClick={() =>
                persistFields(
                  { meshNotifications: !profile.meshNotifications },
                  !profile.meshNotifications ? 'Broadcast alerts enabled' : 'Broadcast alerts muted'
                )
              }
              className={`w-12 h-6 rounded-full relative transition-colors cursor-pointer shrink-0 border ${
                profile.meshNotifications
                  ? 'bg-accent border-accent'
                  : 'bg-surface-inset border-border-strong'
              }`}
            >
              <motion.span
                className="block w-4 h-4 rounded-full bg-white shadow-sm absolute top-0.5"
                animate={{ left: profile.meshNotifications ? 26 : 3 }}
                transition={{ type: 'spring', stiffness: 500, damping: 32 }}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 py-1">
            <div>
              <p className="text-sm font-semibold text-text flex items-center gap-1.5">
                <Fingerprint className="w-4 h-4 text-accent" /> Platform Biometric Check
              </p>
              <p className="text-xs text-text-muted">
                {biometricHardware === null
                  ? 'Detecting hardware authenticator...'
                  : biometricHardware
                    ? 'Hardware Face/Touch ID / Windows Hello detected on this device.'
                    : 'Not available in this browser environment.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(profile.biometricAuth)}
              onClick={handleToggleBiometric}
              className={`w-12 h-6 rounded-full relative transition-colors cursor-pointer shrink-0 border ${
                profile.biometricAuth
                  ? 'bg-accent border-accent'
                  : 'bg-surface-inset border-border-strong'
              }`}
            >
              <motion.span
                className="block w-4 h-4 rounded-full bg-white shadow-sm absolute top-0.5"
                animate={{ left: profile.biometricAuth ? 26 : 3 }}
                transition={{ type: 'spring', stiffness: 500, damping: 32 }}
              />
            </button>
          </div>
        </div>
      </NeuCard>

      <NeuButton
        variant="neu-flat"
        className="w-full border-red-500/35 text-red-600 dark:text-red-400 hover:bg-red-500/10 py-3"
        onClick={handleLogout}
      >
        <LogOut className="w-4 h-4" />
        {isSandbox ? 'Exit Offline Sandbox & Sign In' : 'Secure Logout'}
      </NeuButton>
    </div>
  );
}
