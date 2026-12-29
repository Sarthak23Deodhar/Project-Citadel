import React, { useState } from 'react';
import { Lock, ShieldCheck, Unlock, Trash2, AlertCircle } from 'lucide-react';
import { NeuCard } from './NeuCard';
import { NeuButton } from './NeuButton';
import { executePanicWipe, unlockOfflineVault } from '@/src/lib/cryptoVault';

interface VaultLockScreenProps {
  onUnlocked: () => void;
}

export function VaultLockScreen({ onUnlocked }: VaultLockScreenProps) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase) return;
    setUnlocking(true);
    setError(null);
    try {
      await unlockOfflineVault(passphrase);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect passphrase.');
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-text flex items-center justify-center p-4 tactical-grid-bg">
      <NeuCard glow="accent" className="max-w-md w-full space-y-5 p-6 sm:p-8">
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-accent/15 border border-accent/40 text-accent mx-auto flex items-center justify-center">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-display font-extrabold text-text">Citadel Vault Locked</h1>
          <p className="text-xs text-text-muted leading-relaxed">
            Offline triage data and medical chats are encrypted at rest with{' '}
            <strong className="text-text font-mono">AES-256-GCM</strong>. Enter your passphrase to decrypt this terminal.
          </p>
        </div>

        <form onSubmit={handleUnlock} className="space-y-4">
          <div>
            <label htmlFor="vault-unlock-input" className="sr-only">Vault Passphrase</label>
            <input
              id="vault-unlock-input"
              type="password"
              autoFocus
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter vault passphrase..."
              className="glass-input text-sm"
              required
            />
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-500 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <NeuButton type="submit" variant="primary" className="w-full py-3" disabled={unlocking}>
            <Unlock className="w-4 h-4" />
            {unlocking ? 'Decrypting Vault...' : 'Unlock Citadel'}
          </NeuButton>
        </form>

        <div className="pt-4 border-t border-border flex items-center justify-between text-xs text-text-muted">
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> PBKDF2-SHA256 · 210k
          </span>
          <button
            type="button"
            onClick={async () => {
              await executePanicWipe();
              window.location.reload();
            }}
            className="text-red-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Forgot? Wipe Local Data
          </button>
        </div>
      </NeuCard>
    </div>
  );
}
