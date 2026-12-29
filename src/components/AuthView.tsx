import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import {
  ShieldCheck,
  Loader2,
  Mail,
  Lock,
  Key,
  Fingerprint,
  Heart,
  Box,
  User as UserIcon,
  Phone,
  MapPin,
  Calendar,
  WifiOff,
  Cpu,
  AlertCircle,
} from 'lucide-react';
import {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  type User,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, googleProvider, db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import type { AppRole } from '../types';

const AmbientParticles = () => {
  // Deterministic particles so typing in inputs never causes re-randomization jumps
  const particles = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        id: i,
        size: 2 + ((i * 7) % 4),
        left: (i * 41 + 13) % 96,
        top: (i * 29 + 7) % 94,
        driftX: ((i % 5) - 2) * 14,
        duration: 12 + (i % 7) * 2,
        delay: (i % 6) * 0.8,
      })),
    []
  );

  return (
    <div aria-hidden="true" className="fixed inset-0 overflow-hidden pointer-events-none z-0 tactical-grid-bg">
      {particles.map((p) => (
        <motion.div
          key={p.id}
          className="absolute rounded-full bg-accent/35"
          style={{
            width: p.size,
            height: p.size,
            left: `${p.left}%`,
            top: `${p.top}%`,
          }}
          animate={{
            y: [0, -70, 0],
            x: [0, p.driftX, 0],
            opacity: [0.15, 0.55, 0.15],
          }}
          transition={{
            duration: p.duration,
            repeat: Infinity,
            ease: 'easeInOut',
            delay: p.delay,
          }}
        />
      ))}
    </div>
  );
};

interface AuthViewProps {
  user?: User | null;
  onSetupComplete?: (role: AppRole) => void;
  onEnterOfflineSandbox?: (role: AppRole) => void;
  onOpenAIEngine?: () => void;
}

const ROLES: {
  id: Exclude<AppRole, 'Admin'>;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  activeClass: string;
  iconActiveClass: string;
}[] = [
  {
    id: 'Citizen',
    title: 'Citizen',
    subtitle: 'Trigger SOS triage, receive first aid & track rescue',
    icon: <Fingerprint className="w-5 h-5" />,
    activeClass: 'border-accent bg-accent/10 text-accent',
    iconActiveClass: 'text-accent',
  },
  {
    id: 'Doctor',
    title: 'Medical Responder',
    subtitle: 'Review clinical ESI queue, dispatch & route GPS',
    icon: <Heart className="w-5 h-5" />,
    activeClass: 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    iconActiveClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    id: 'NGO',
    title: 'NGO / Relief Logistics',
    subtitle: 'Manage supplies, depots, 1KB satellite sync & alerts',
    icon: <Box className="w-5 h-5" />,
    activeClass: 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    iconActiveClass: 'text-amber-600 dark:text-amber-400',
  },
];

export function AuthView({
  user,
  onSetupComplete,
  onEnterOfflineSandbox,
  onOpenAIEngine,
}: AuthViewProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Profile / onboarding fields
  const [selectedRole, setSelectedRole] = useState<Exclude<AppRole, 'Admin'>>('Citizen');
  const [accessKey, setAccessKey] = useState('');
  const [fullName, setFullName] = useState(() => user?.displayName || '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [birthdate, setBirthdate] = useState('');

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      console.error('Google Login failed:', err);
      const message = err instanceof Error ? err.message : 'Authentication failed. Please try again.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please enter your email address and password.');
      return;
    }

    if (isSignUp && selectedRole !== 'Citizen' && !accessKey.trim()) {
      setError(`Please provide your ${selectedRole} verification credential.`);
      return;
    }

    if (isSignUp && (!fullName.trim() || !phone.trim() || !address.trim() || !birthdate)) {
      setError('Please complete all required operator details.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      if (isSignUp) {
        const res = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await setDoc(doc(db, 'users', res.user.uid), {
          role: selectedRole,
          verified: false,
          accessKey: accessKey.trim() || null,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          address: address.trim(),
          birthdate,
          meshNotifications: true,
          createdAt: Date.now(),
        });
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err: unknown) {
      console.error('Email Auth failed:', err);
      const code = (err as { code?: string })?.code;
      if (code === 'auth/email-already-in-use') {
        setError('That email is already registered. Try signing in instead.');
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setError('Invalid email or password.');
      } else if (code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (code === 'auth/operation-not-allowed') {
        setError('Email/Password sign-in is disabled in Firebase Console. Use Google sign-in or Offline Mode.');
      } else {
        setError(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSetupComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    if (selectedRole !== 'Citizen' && !accessKey.trim()) {
      setError(`Please provide your ${selectedRole} verification credential.`);
      return;
    }

    if (!fullName.trim() || !phone.trim() || !address.trim() || !birthdate) {
      setError('Please complete all profile fields.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await setDoc(doc(db, 'users', user.uid), {
        role: selectedRole,
        verified: false,
        accessKey: accessKey.trim() || null,
        fullName: fullName.trim(),
        email: user.email || '',
        phone: phone.trim(),
        address: address.trim(),
        birthdate,
        meshNotifications: true,
        createdAt: Date.now(),
      });
      onSetupComplete?.(selectedRole);
    } catch (err: unknown) {
      console.error('Setup failed:', err);
      const info = handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
      setError(info.friendlyMessage);
    } finally {
      setLoading(false);
    }
  };

  const renderRoleSelector = () => (
    <div className="space-y-2" role="radiogroup" aria-label="Select operational role">
      {ROLES.map((role) => {
        const active = selectedRole === role.id;
        return (
          <button
            key={role.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setSelectedRole(role.id)}
            className={`w-full px-3.5 py-3 rounded-xl flex items-center gap-3 border transition-all cursor-pointer text-left ${
              active
                ? role.activeClass
                : 'bg-surface border-border hover:border-border-strong text-text-muted'
            }`}
          >
            <span className={active ? role.iconActiveClass : 'text-text-muted'}>{role.icon}</span>
            <span className="min-w-0">
              <span className={`block text-sm font-semibold ${active ? '' : 'text-text'}`}>
                {role.title}
              </span>
              <span className="block text-xs text-text-muted">{role.subtitle}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex flex-col items-center justify-center min-h-screen py-10 px-4 relative overflow-x-hidden">
      <AmbientParticles />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md relative z-10 my-6"
      >
        <div className="text-center mb-6">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-accent to-blue-700 text-white mx-auto mb-3 flex items-center justify-center shadow-lg shadow-accent/30 border border-white/15">
            <ShieldCheck className="w-9 h-9" />
          </div>
          <h1 className="text-3xl font-display font-extrabold tracking-tight text-text">
            Project Citadel
          </h1>
          <p className="text-xs font-mono uppercase tracking-[0.2em] text-text-muted mt-1.5">
            Offline-First Crisis Command · Local Gemma AI
          </p>
        </div>

        <NeuCard className="p-5 sm:p-7 w-full">
          {user ? (
            <form onSubmit={handleSetupComplete} className="space-y-4 text-left">
              <div className="text-center pb-2 border-b border-border">
                <h2 className="text-base font-bold text-text">Complete Operator Profile</h2>
                <p className="text-xs text-text-muted mt-0.5">
                  Your details help responders locate and assist you quickly.
                </p>
              </div>

              <div className="space-y-3">
                <div className="relative">
                  <label htmlFor="setup-name" className="sr-only">Full Name</label>
                  <UserIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="setup-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Full Name"
                    className="glass-input pl-10 text-sm"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>
                <div className="relative">
                  <label htmlFor="setup-phone" className="sr-only">Phone Number</label>
                  <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="setup-phone"
                    type="tel"
                    autoComplete="tel"
                    placeholder="Phone Number"
                    className="glass-input pl-10 text-sm"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                <div className="relative">
                  <label htmlFor="setup-address" className="sr-only">Home or Base Address</label>
                  <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="setup-address"
                    type="text"
                    autoComplete="street-address"
                    placeholder="Primary Address / Sector"
                    className="glass-input pl-10 text-sm"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    required
                  />
                </div>
                <div className="relative">
                  <label htmlFor="setup-bday" className="sr-only">Birthdate</label>
                  <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="setup-bday"
                    type="date"
                    autoComplete="bday"
                    className="glass-input pl-10 text-sm"
                    value={birthdate}
                    onChange={(e) => setBirthdate(e.target.value)}
                    required
                  />
                </div>
              </div>

              {renderRoleSelector()}

              {(selectedRole === 'Doctor' || selectedRole === 'NGO') && (
                <div className="space-y-1.5">
                  <div className="relative">
                    <label htmlFor="setup-key" className="sr-only">Verification Credential</label>
                    <Key className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-accent" aria-hidden="true" />
                    <input
                      id="setup-key"
                      type="text"
                      placeholder={selectedRole === 'Doctor' ? 'Medical License Number' : 'NGO Authorization Key'}
                      className="glass-input pl-10 text-sm"
                      value={accessKey}
                      onChange={(e) => setAccessKey(e.target.value)}
                      required
                    />
                  </div>
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 px-1">
                    Manual admin verification required before privileged {selectedRole} controls unlock.
                  </p>
                </div>
              )}

              <NeuButton type="submit" variant="primary" className="w-full py-3" disabled={loading}>
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Complete Setup'}
              </NeuButton>
            </form>
          ) : (
            <>
              <div className="flex justify-center mb-5">
                <div className="inline-flex bg-surface-inset rounded-xl p-1 border border-border w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(false);
                      setError(null);
                    }}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                      !isSignUp ? 'bg-accent text-accent-fg shadow-sm' : 'text-text-muted hover:text-text'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(true);
                      setError(null);
                    }}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                      isSignUp ? 'bg-accent text-accent-fg shadow-sm' : 'text-text-muted hover:text-text'
                    }`}
                  >
                    Create Account
                  </button>
                </div>
              </div>

              <form onSubmit={handleEmailAuth} className="space-y-3.5 text-left">
                <AnimatePresence initial={false}>
                  {isSignUp && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="overflow-hidden space-y-3"
                    >
                      <div className="relative">
                        <label htmlFor="auth-name" className="sr-only">Full Name</label>
                        <UserIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                        <input
                          id="auth-name"
                          type="text"
                          autoComplete="name"
                          placeholder="Full Name"
                          className="glass-input pl-10 text-sm"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          required={isSignUp}
                        />
                      </div>
                      <div className="relative">
                        <label htmlFor="auth-phone" className="sr-only">Phone Number</label>
                        <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                        <input
                          id="auth-phone"
                          type="tel"
                          autoComplete="tel"
                          placeholder="Phone Number"
                          className="glass-input pl-10 text-sm"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          required={isSignUp}
                        />
                      </div>
                      <div className="relative">
                        <label htmlFor="auth-address" className="sr-only">Address</label>
                        <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                        <input
                          id="auth-address"
                          type="text"
                          autoComplete="street-address"
                          placeholder="Address / Sector"
                          className="glass-input pl-10 text-sm"
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          required={isSignUp}
                        />
                      </div>
                      <div className="relative">
                        <label htmlFor="auth-bday" className="sr-only">Birthdate</label>
                        <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                        <input
                          id="auth-bday"
                          type="date"
                          autoComplete="bday"
                          className="glass-input pl-10 text-sm"
                          value={birthdate}
                          onChange={(e) => setBirthdate(e.target.value)}
                          required={isSignUp}
                        />
                      </div>

                      <div className="pt-1">
                        <p className="text-[11px] font-mono uppercase tracking-wider text-text-muted mb-2">
                          Operational Role
                        </p>
                        {renderRoleSelector()}
                      </div>

                      {(selectedRole === 'Doctor' || selectedRole === 'NGO') && (
                        <div className="space-y-1.5">
                          <div className="relative">
                            <label htmlFor="auth-key" className="sr-only">Credential Number</label>
                            <Key className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-accent" aria-hidden="true" />
                            <input
                              id="auth-key"
                              type="text"
                              placeholder={selectedRole === 'Doctor' ? 'Medical License Number' : 'NGO Authorization Key'}
                              className="glass-input pl-10 text-sm"
                              value={accessKey}
                              onChange={(e) => setAccessKey(e.target.value)}
                              required={isSignUp}
                            />
                          </div>
                          <p className="text-[11px] text-amber-600 dark:text-amber-400 px-1">
                            Pending admin review before unlocking privileged {selectedRole} controls.
                          </p>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="relative">
                  <label htmlFor="auth-email" className="sr-only">Email Address</label>
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    placeholder="Email Address"
                    className="glass-input pl-10 text-sm"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div className="relative">
                  <label htmlFor="auth-password" className="sr-only">Password</label>
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" aria-hidden="true" />
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete={isSignUp ? 'new-password' : 'current-password'}
                    placeholder="Password (min. 6 chars)"
                    className="glass-input pl-10 text-sm"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                  />
                </div>

                <NeuButton type="submit" variant="primary" className="w-full py-3 mt-1" disabled={loading}>
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : isSignUp ? 'Create Account' : 'Sign In'}
                </NeuButton>
              </form>

              <div className="flex items-center gap-3 my-5">
                <div className="h-px bg-border flex-1" />
                <span className="text-[10px] font-mono uppercase tracking-widest text-text-muted">OR</span>
                <div className="h-px bg-border flex-1" />
              </div>

              <NeuButton
                variant="neu-flat"
                className="w-full py-3 normal-case tracking-normal text-sm"
                onClick={handleGoogleSignIn}
                disabled={loading}
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                    </svg>
                    Continue with Google
                  </>
                )}
              </NeuButton>

              {onEnterOfflineSandbox && (
                <div className="mt-5 pt-4 border-t border-border space-y-2.5">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-text-muted text-center">
                    No Signal or Evaluating Locally?
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <NeuButton
                      variant="danger"
                      className="w-full py-2.5 text-[11px]"
                      onClick={() => onEnterOfflineSandbox('Citizen')}
                    >
                      <WifiOff className="w-3.5 h-3.5" /> Offline SOS Mode
                    </NeuButton>
                    {onOpenAIEngine && (
                      <NeuButton
                        variant="neu-flat"
                        className="w-full py-2.5 text-[11px]"
                        onClick={onOpenAIEngine}
                      >
                        <Cpu className="w-3.5 h-3.5 text-accent" /> Setup Local Gemma
                      </NeuButton>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-red-600 dark:text-red-400 text-xs flex items-start gap-2 text-left"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </NeuCard>
      </motion.div>
    </div>
  );
}
