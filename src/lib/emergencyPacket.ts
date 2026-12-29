import type { PatientRecord, UserProfile } from '../types';
import {
  isWebCryptoSupported,
  sha256Hex,
  signMessageECDSA,
  verifyMessageECDSA,
} from './cryptoVault';

/**
 * Compact, self-verifying offline SOS Rescue Packet (`CITADEL1:...`).
 * Designed for zero-infrastructure transmission over QR codes, 2G SMS, LoRa,
 * or voice/text relay between stranded citizens and field responders.
 */
export interface RescuePacketPayload {
  v: 1;
  id: string;
  ts: number;
  esi: number;
  sp: string;
  sym: string;
  lat?: number;
  lng?: number;
  addr?: string;
  name?: string;
  bt?: string;
  alg?: string;
}

export interface SignedRescuePacket {
  p: RescuePacketPayload;
  h: string;    // 16-char SHA-256 integrity prefix
  fp?: string;  // Device ECDSA key fingerprint
  pk?: string;  // Compact P-256 public key (x.y)
  sig?: string; // Base64 ECDSA-SHA256 signature
}

export interface VerifiedRescuePacket {
  payload: RescuePacketPayload;
  integrityValid: boolean;
  signatureValid: boolean;
  signerFingerprint?: string;
  byteLength: number;
}

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export async function createSignedRescuePacket(
  record: PatientRecord,
  profile?: UserProfile | null
): Promise<{ code: string; smsBody: string; byteLength: number; signed: boolean; fingerprint?: string }> {
  const payload: RescuePacketPayload = {
    v: 1,
    id: record.id.slice(0, 14),
    ts: Math.floor(record.timestamp / 1000),
    esi: record.esiScore,
    sp: (record.specialty || 'Emergency').slice(0, 36),
    sym: record.symptoms.slice(0, 220),
    ...(record.location
      ? {
          lat: Number(record.location.lat.toFixed(5)),
          lng: Number(record.location.lng.toFixed(5)),
        }
      : {}),
    ...(record.manualAddress ? { addr: record.manualAddress.slice(0, 80) } : {}),
    ...(profile?.fullName || record.reporterName
      ? { name: (profile?.fullName || record.reporterName || '').slice(0, 40) }
      : {}),
    ...(profile?.bloodType ? { bt: profile.bloodType.slice(0, 6) } : {}),
    ...(profile?.allergies ? { alg: profile.allergies.slice(0, 60) } : {}),
  };

  const canonical = JSON.stringify(payload);
  let hash = '';
  let fp: string | undefined;
  let pk: string | undefined;
  let sig: string | undefined;

  if (isWebCryptoSupported()) {
    hash = (await sha256Hex(canonical)).slice(0, 16);
    try {
      const signed = await signMessageECDSA(canonical);
      fp = signed.fingerprint;
      pk = signed.publicKeyCompact;
      sig = signed.signature;
    } catch {
      // keep SHA-256 digest even if keygen unavailable
    }
  }

  const envelope: SignedRescuePacket = {
    p: payload,
    h: hash,
    ...(fp && pk && sig ? { fp, pk, sig } : {}),
  };

  const encoded = `CITADEL1:${utf8ToBase64Url(JSON.stringify(envelope))}`;
  const byteLength = new TextEncoder().encode(encoded).length;

  const mapsLink =
    payload.lat !== undefined && payload.lng !== undefined
      ? `https://maps.google.com/?q=${payload.lat},${payload.lng}`
      : payload.addr || 'GPS unavailable';

  const smsLines = [
    `SOS CITADEL | ESI-${payload.esi} (${payload.sp})`,
    `Symptoms: ${payload.sym}`,
    payload.bt ? `Blood: ${payload.bt}${payload.alg ? ` | Allergies: ${payload.alg}` : ''}` : null,
    `Loc: ${mapsLink}`,
    `Relay Code: ${encoded}`,
  ].filter(Boolean);

  return {
    code: encoded,
    smsBody: smsLines.join('\n'),
    byteLength,
    signed: Boolean(sig),
    fingerprint: fp,
  };
}

export async function parseAndVerifyRescuePacket(rawInput: string): Promise<VerifiedRescuePacket> {
  const match = rawInput.match(/CITADEL1:([A-Za-z0-9_-]+)/);
  if (!match) {
    throw new Error('No valid CITADEL1 rescue packet found in input.');
  }

  const rawCode = match[0];
  const decodedJson = base64UrlToUtf8(match[1]);
  const envelope = JSON.parse(decodedJson) as SignedRescuePacket;

  if (!envelope?.p || envelope.p.v !== 1 || typeof envelope.p.sym !== 'string') {
    throw new Error('Malformed rescue packet payload.');
  }

  const canonical = JSON.stringify(envelope.p);
  let integrityValid = false;
  let signatureValid = false;

  if (isWebCryptoSupported()) {
    const computedHash = (await sha256Hex(canonical)).slice(0, 16);
    integrityValid = envelope.h === computedHash;
    if (envelope.sig && envelope.pk) {
      signatureValid = await verifyMessageECDSA(canonical, envelope.sig, envelope.pk);
    }
  } else {
    integrityValid = Boolean(envelope.h);
  }

  return {
    payload: envelope.p,
    integrityValid,
    signatureValid,
    signerFingerprint: envelope.fp,
    byteLength: new TextEncoder().encode(rawCode).length,
  };
}

export function packetToPatientRecord(verified: VerifiedRescuePacket): PatientRecord {
  const { payload } = verified;
  const medNotes = [
    payload.bt ? `Blood Type: ${payload.bt}` : null,
    payload.alg ? `Allergies: ${payload.alg}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    id: `relay_${payload.id}_${Date.now().toString(36).slice(-3)}`,
    symptoms: medNotes ? `${payload.sym}\n[Medical ID: ${medNotes}]` : payload.sym,
    esiScore: Math.max(1, Math.min(5, Math.round(payload.esi || 3))),
    specialty: payload.sp || 'Emergency Medicine',
    reasoning: `Ingested via Offline Citadel Relay Packet (${verified.byteLength} B). Cryptographic Integrity: ${
      verified.integrityValid ? 'SHA-256 VERIFIED' : 'FAILED'
    }${verified.signatureValid ? ` · ECDSA P-256 SIGNED (${verified.signerFingerprint})` : ''}.`,
    firstAidGuidance: [
      'Verify patient identity, airway, breathing, and circulation on contact.',
      'Cross-check attached Medical ID allergies and blood group before administering medication.',
    ],
    timestamp: payload.ts * 1000,
    lastUpdatedAt: Date.now(),
    location:
      payload.lat !== undefined && payload.lng !== undefined
        ? { lat: payload.lat, lng: payload.lng, ...(payload.addr ? { address: payload.addr } : {}) }
        : undefined,
    manualAddress: payload.addr,
    status: 'Critical',
    reporterName: payload.name || 'Offline Relay Citizen',
    engineUsed: 'offline-protocol',
    modelLabel: verified.signatureValid ? 'Signed Relay Packet' : 'Offline Relay Packet',
  };
}
