/**
 * Client-side Web Crypto API security primitives for Project Citadel:
 * - AES-256-GCM authenticated encryption with PBKDF2-SHA256 (210,000 iterations)
 * - SHA-256 integrity digests & device identity fingerprints
 * - ECDSA P-256 digital signatures for offline relay packets
 * - Secure local panic-wipe utility
 */

const VAULT_CONFIG_KEY = 'citadel_vault_meta_v1';
const VAULT_BLOB_KEY = 'citadel_vault_cipher_v1';
const SIGNING_KEY_STORAGE = 'citadel_device_ecdsa_v1';

const PBKDF2_ITERATIONS = 210_000;

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string; // base64
  iv: string;   // base64
  ct: string;   // base64
}

export interface VaultStatus {
  enabled: boolean;
  locked: boolean;
  updatedAt?: number;
  cryptoSupported: boolean;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isWebCryptoSupported(): boolean {
  return typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptJsonWithPassphrase(
  payload: unknown,
  passphrase: string
): Promise<EncryptedEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Passphrase must be at least 6 characters.');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    plaintext
  );

  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptJsonWithPassphrase<T = unknown>(
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<T> {
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const key = await deriveAesKey(passphrase, salt, envelope.iter || PBKDF2_ITERATIONS);

  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ct as unknown as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  } catch {
    throw new Error('Incorrect vault passphrase or corrupted ciphertext.');
  }
}

// ---------------------------------------------------------------------------
// Vault State Management (encrypts offline chats & local sandbox at rest)
// ---------------------------------------------------------------------------

const PROTECTED_KEYS = ['offlineChatMessages', 'citadel_sandbox_state_v2'];

export function getVaultStatus(): VaultStatus {
  const cryptoSupported = isWebCryptoSupported();
  try {
    const raw = localStorage.getItem(VAULT_CONFIG_KEY);
    if (!raw) return { enabled: false, locked: false, cryptoSupported };
    const meta = JSON.parse(raw) as { enabled?: boolean; locked?: boolean; updatedAt?: number };
    return {
      enabled: Boolean(meta.enabled),
      locked: Boolean(meta.locked),
      updatedAt: meta.updatedAt,
      cryptoSupported,
    };
  } catch {
    return { enabled: false, locked: false, cryptoSupported };
  }
}

export async function lockOfflineVault(passphrase: string): Promise<void> {
  const bundle: Record<string, string | null> = {};
  for (const key of PROTECTED_KEYS) {
    bundle[key] = localStorage.getItem(key);
  }

  const envelope = await encryptJsonWithPassphrase(bundle, passphrase);
  localStorage.setItem(VAULT_BLOB_KEY, JSON.stringify(envelope));

  // Wipe plaintext keys while locked
  for (const key of PROTECTED_KEYS) {
    localStorage.removeItem(key);
  }

  localStorage.setItem(
    VAULT_CONFIG_KEY,
    JSON.stringify({ enabled: true, locked: true, updatedAt: Date.now() })
  );
}

export async function unlockOfflineVault(passphrase: string): Promise<void> {
  const rawBlob = localStorage.getItem(VAULT_BLOB_KEY);
  if (!rawBlob) {
    localStorage.setItem(
      VAULT_CONFIG_KEY,
      JSON.stringify({ enabled: false, locked: false, updatedAt: Date.now() })
    );
    return;
  }

  const envelope = JSON.parse(rawBlob) as EncryptedEnvelope;
  const bundle = await decryptJsonWithPassphrase<Record<string, string | null>>(envelope, passphrase);

  for (const [key, value] of Object.entries(bundle)) {
    if (value !== null) {
      localStorage.setItem(key, value);
    }
  }

  localStorage.setItem(
    VAULT_CONFIG_KEY,
    JSON.stringify({ enabled: true, locked: false, updatedAt: Date.now() })
  );
}

export function disableOfflineVault(): void {
  localStorage.removeItem(VAULT_BLOB_KEY);
  localStorage.removeItem(VAULT_CONFIG_KEY);
}

// ---------------------------------------------------------------------------
// Device ECDSA P-256 Signing Identity (for tamper-evident SOS Relay Packets)
// ---------------------------------------------------------------------------

interface StoredDeviceKey {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  fingerprint: string;
  createdAt: number;
}

export async function getOrCreateDeviceIdentity(): Promise<{
  fingerprint: string;
  publicJwk: JsonWebKey;
  privateKey: CryptoKey;
}> {
  if (!isWebCryptoSupported()) {
    throw new Error('Web Crypto API is unavailable.');
  }

  try {
    const raw = localStorage.getItem(SIGNING_KEY_STORAGE);
    if (raw) {
      const stored = JSON.parse(raw) as StoredDeviceKey;
      const privateKey = await globalThis.crypto.subtle.importKey(
        'jwk',
        stored.privateJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign']
      );
      return {
        fingerprint: stored.fingerprint,
        publicJwk: stored.publicJwk,
        privateKey,
      };
    }
  } catch {
    // regenerate below if corrupted
  }

  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );

  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey);
  const fingerprint = (await sha256Hex(JSON.stringify({ x: publicJwk.x, y: publicJwk.y }))).slice(0, 16).toUpperCase();

  try {
    const stored: StoredDeviceKey = {
      publicJwk,
      privateJwk,
      fingerprint,
      createdAt: Date.now(),
    };
    localStorage.setItem(SIGNING_KEY_STORAGE, JSON.stringify(stored));
  } catch {
    // non-persistent fallback
  }

  return { fingerprint, publicJwk, privateKey: pair.privateKey };
}

export async function signMessageECDSA(message: string): Promise<{
  signature: string;
  fingerprint: string;
  publicKeyCompact: string;
}> {
  const { fingerprint, publicJwk, privateKey } = await getOrCreateDeviceIdentity();
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(message)
  );
  return {
    signature: bytesToBase64(new Uint8Array(sigBuf)),
    fingerprint,
    publicKeyCompact: `${publicJwk.x}.${publicJwk.y}`,
  };
}

export async function verifyMessageECDSA(
  message: string,
  signatureB64: string,
  publicKeyCompact: string
): Promise<boolean> {
  try {
    const [x, y] = publicKeyCompact.split('.');
    if (!x || !y) return false;
    const pubKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x, y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const sigBytes = base64ToBytes(signatureB64);
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes as unknown as BufferSource,
      new TextEncoder().encode(message)
    );
  } catch {
    return false;
  }
}

/**
 * Emergency Panic Wipe: permanently removes local Citadel storage, chats,
 * sandbox data, encrypted vault blobs, and device signing keys.
 */
export async function executePanicWipe(): Promise<void> {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (
      k &&
      (k.startsWith('citadel_') ||
        k === 'offlineChatMessages' ||
        k === 'customBroadcastTemplates')
    ) {
      keysToRemove.push(k);
    }
  }
  keysToRemove.forEach((k) => localStorage.removeItem(k));
  sessionStorage.clear();
}
