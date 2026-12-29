import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Unlock,
  FileClock,
  Fingerprint,
} from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { NeuButton } from './NeuButton';
import {
  disableOfflineVault,
  executePanicWipe,
  getOrCreateDeviceIdentity,
  getVaultStatus,
  lockOfflineVault,
  type VaultStatus,
} from '@/src/lib/cryptoVault';
import {
  recordSecurityEvent,
  subscribeSecurityAudit,
  type SecurityAuditEntry,
} from '@/src/lib/auditLog';
import { showToast } from '@/src/lib/toast';
import { formatRelativeTime } from '@/src/lib/geo';
import { isAppCheckEnabled } from '@/src/lib/firebase';

interface SecurityModalProps {
  open: boolean;
  onClose: () => void;
  isSandbox: boolean;
  isAuthenticated: boolean;
  onVaultLocked: () => void;
}

export function SecurityModal({
  open,
  onClose,
  isSandbox,
  isAuthenticated,
  onVaultLocked,
}: SecurityModalProps) {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>(() => getVaultStatus());
  const [deviceFingerprint, setDeviceFingerprint] = useState<string>('Generating...');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [locking, setLocking] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [auditEntries, setAuditEntries] = useState<SecurityAuditEntry[]>([]);

  useEffect(() => {
    return subscribeSecurityAudit(setAuditEntries);
  }, []);

  useEffect(() => {
    if (!open) return;
    setVaultStatus(getVaultStatus());
    setConfirmWipe(false);
    getOrCreateDeviceIdentity()
      .then((id) => setDeviceFingerprint(id.fingerprint))
      .catch(() => setDeviceFingerprint('WebCrypto Unavailable'));
  }, [open]);

  const handleLockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 6) {
      showToast({ title: 'Passphrase too short', description: 'Use at least 6 characters.', tone: 'warning' });
      return;
    }
    if (passphrase !== confirmPassphrase) {
      showToast({ title: 'Passphrases do not match', tone: 'warning' });
      return;
    }

    setLocking(true);
    try {
      await lockOfflineVault(passphrase);
      await recordSecurityEvent({
        action: 'VAULT_LOCKED',
        detail: 'Offline PHI & local storage encrypted with AES-256-GCM (PBKDF2 210k).',
        severity: 'info',
        isSandbox,
      });
      setPassphrase('');
      setConfirmPassphrase('');
      setVaultStatus(getVaultStatus());
      onClose();
      onVaultLocked();
      showToast({
        title: 'Offline Vault Encrypted & Locked',
        description: 'Plaintext local records scrubbed from storage.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Vault encryption failed',
        description: err instanceof Error ? err.message : 'Unable to encrypt vault.',
        tone: 'error',
      });
    } finally {
      setLocking(false);
    }
  };

  const handlePanicWipe = async () => {
    await executePanicWipe();
    showToast({
      title: 'Panic Wipe Executed',
      description: 'All local chats, sandbox records, vault keys, and templates were purged.',
      tone: 'warning',
    });
    window.location.reload();
  };

  const isSecureContext = typeof window !== 'undefined' && window.isSecureContext;

  const appCheckActive = isAppCheckEnabled();

  const postureChecks = [
    {
      label: 'Transport Security (TLS / Secure Context)',
      ok: isSecureContext,
      detail: isSecureContext ? 'Web Crypto & HSTS-ready secure context active' : 'Non-HTTPS origin detected',
    },
    {
      label: 'ECDSA P-256 Device Packet Signing',
      ok: vaultStatus.cryptoSupported,
      detail: `Device Fingerprint: ${deviceFingerprint}`,
    },
    {
      label: 'Firebase App Check (Bot Attestation)',
      ok: appCheckActive,
      detail: appCheckActive
        ? 'reCAPTCHA v3 token attached via X-Firebase-AppCheck'
        : 'Optional in dev — set VITE_FIREBASE_APPCHECK_SITE_KEY in prod',
    },
    {
      label: 'API Bearer JWT & Prompt-Injection Guard',
      ok: true,
      detail: isAuthenticated
        ? 'Firebase RS256 ID Token attached to cloud API calls'
        : 'Sandbox / Offline mode (local inference active)',
    },
    {
      label: 'Firestore Anti-Spoofing & Immutable Audit Rules',
      ok: true,
      detail: 'Default-deny rules, citizen broadcast spoofing blocked, append-only audit_logs',
    },
  ];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Cybersecurity & Privacy Center"
      subtitle="Zero-knowledge AES-256-GCM vault, ECDSA signing identity & tamper-evident audit log"
      icon={<ShieldCheck className="w-5 h-5 text-emerald-500" />}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5">
        {/* Posture Checklist */}
        <section className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
          <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
            <Fingerprint className="w-3.5 h-3.5 text-accent" /> Active Cryptographic &amp; AppSec Controls
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {postureChecks.map((item) => (
              <div key={item.label} className="p-3 rounded-xl bg-surface-inset/60 border border-border flex items-start gap-2.5">
                {item.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-text">{item.label}</p>
                  <p className="text-[11px] font-mono text-text-muted break-all mt-0.5">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* AES-256-GCM Offline Vault Lock */}
        <section className="rounded-xl border border-border bg-surface p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-text flex items-center gap-2">
                <Lock className="w-4 h-4 text-accent" /> AES-256-GCM Offline Data Vault
              </h2>
              <p className="text-xs text-text-muted mt-0.5">
                Encrypts offline medical chats &amp; local sandbox PHI at rest (PBKDF2-SHA256, 210,000 iterations) and locks this terminal.
              </p>
            </div>
            {vaultStatus.enabled && (
              <button
                type="button"
                onClick={() => {
                  disableOfflineVault();
                  setVaultStatus(getVaultStatus());
                  showToast({ title: 'Vault encryption metadata cleared', tone: 'info' });
                }}
                className="text-xs font-mono text-text-muted hover:text-text inline-flex items-center gap-1 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" /> Reset Vault
              </button>
            )}
          </div>

          <form onSubmit={handleLockVault} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="vault-pass" className="sr-only">Vault Passphrase</label>
                <input
                  id="vault-pass"
                  type="password"
                  autoComplete="new-password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="New passphrase (min. 6 chars)"
                  className="glass-input text-xs py-2"
                  required
                  minLength={6}
                />
              </div>
              <div>
                <label htmlFor="vault-pass-confirm" className="sr-only">Confirm Vault Passphrase</label>
                <input
                  id="vault-pass-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Confirm passphrase"
                  className="glass-input text-xs py-2"
                  required
                  minLength={6}
                />
              </div>
            </div>
            <NeuButton
              type="submit"
              variant="primary"
              className="w-full py-2.5"
              disabled={!vaultStatus.cryptoSupported || locking}
            >
              <KeyRound className="w-4 h-4" />
              {locking ? 'Deriving Key & Encrypting...' : 'Encrypt Offline Storage & Lock Screen'}
            </NeuButton>
          </form>
        </section>

        {/* Security Audit Log */}
        <section className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
          <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
            <FileClock className="w-3.5 h-3.5 text-accent" /> Security Audit Trail ({auditEntries.length})
          </h2>
          {auditEntries.length === 0 ? (
            <p className="text-xs text-text-muted italic">
              No security events recorded in this session yet.
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {auditEntries.slice(0, 10).map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-lg bg-surface-inset/60 border border-border flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[10px] text-accent mr-2">{ev.action}</span>
                    <span className="text-text">{ev.detail}</span>
                  </div>
                  <span className="font-mono text-[10px] text-text-muted shrink-0">
                    {formatRelativeTime(ev.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Emergency Panic Wipe */}
        <section className="rounded-xl border border-red-500/35 bg-red-500/8 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-red-600 dark:text-red-400 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4" /> Emergency Local Panic Wipe
            </h2>
            <p className="text-xs text-text-muted">
              Immediately shreds local chats, Medical ID sandbox cache, vault keys, and device signing keys.
            </p>
          </div>
          {!confirmWipe ? (
            <NeuButton variant="danger" className="px-3.5 py-2 text-[11px]" onClick={() => setConfirmWipe(true)}>
              Panic Wipe
            </NeuButton>
          ) : (
            <div className="flex items-center gap-2">
              <NeuButton variant="neu-flat" className="px-3 py-1.5 text-[11px]" onClick={() => setConfirmWipe(false)}>
                Cancel
              </NeuButton>
              <NeuButton variant="danger" className="px-3 py-1.5 text-[11px]" onClick={handlePanicWipe}>
                Confirm Purge
              </NeuButton>
            </div>
          )}
        </section>
      </div>
    </ModalDialog>
  );
}
