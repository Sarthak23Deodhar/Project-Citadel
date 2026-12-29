import { createVerify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ApiRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function applyApiSecurityHeaders(res: ApiResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}

export function checkRateLimit(
  req: ApiRequest,
  keyPrefix: string,
  maxRequests: number = 30,
  windowMs: number = 60_000
): { allowed: boolean; retryAfterSec: number } {
  const forwarded = req.headers?.['x-forwarded-for'];
  const ip = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.socket?.remoteAddress || 'unknown';

  const key = `${keyPrefix}:${ip}`;
  const now = Date.now();
  const existing = rateBuckets.get(key);

  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function parseJsonBody<T>(raw: unknown): T | null {
  try {
    if (typeof raw === 'string') {
      return raw.trim() ? (JSON.parse(raw) as T) : ({} as T);
    }
    return (raw ?? {}) as T;
  } catch {
    return null;
  }
}

export function clearRateLimitBuckets() {
  rateBuckets.clear();
}

// ---------------------------------------------------------------------------
// Prompt-Injection & Control-Character Sanitization
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/i,
  /disregard\s+(all\s+)?(system|previous|prior)\s+(instructions?|prompts?)/i,
  /(reveal|print|dump|output)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?)/i,
  /<\s*\/?\s*(system|assistant|patient_report|user_message)\s*>/i,
  /\bjailbreak\b|\bDAN\s+mode\b/i,
];

export function sanitizeUntrustedText(raw: string): {
  cleaned: string;
  injectionSuspected: boolean;
} {
  // Strip dangerous ASCII control chars except newline & tab
  const cleaned = raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/<\/?(patient_report|user_message|system)>/gi, '[redacted-tag]')
    .trim();

  const injectionSuspected = INJECTION_PATTERNS.some((rx) => rx.test(cleaned));
  return { cleaned, injectionSuspected };
}

// ---------------------------------------------------------------------------
// Zero-Dependency Firebase Auth ID Token (RS256 JWT) Verification
// ---------------------------------------------------------------------------

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  if (cachedProjectId) return cachedProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (cfg?.projectId) {
      cachedProjectId = String(cfg.projectId);
      return cachedProjectId;
    }
  } catch {
    // ignore
  }
  return 'ai-studio-applet-webapp-be5f1';
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase signing certificates (${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const certs = (await res.json()) as Record<string, string>;

  cachedCerts = { certs, expiresAt: now + Math.max(60_000, maxAgeMs) };
  return certs;
}

function base64UrlDecodeToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : '';
  return Buffer.from(normalized + pad, 'base64');
}

export interface AuthVerificationResult {
  authorized: boolean;
  uid?: string;
  isAdmin?: boolean;
  error?: string;
  statusCode?: number;
}

/**
 * Verifies a Firebase ID token passed via `Authorization: Bearer <token>`.
 * - When `REQUIRE_FIREBASE_AUTH=true`: rejects requests without a valid token (401).
 * - When `REQUIRE_FIREBASE_AUTH` is not `'true'`: allows unauthenticated local/sandbox
 *   testing, but STILL cryptographically validates any supplied Bearer token so forged
 *   tokens are always rejected (401).
 */
export async function verifyFirebaseBearerAuth(
  req: ApiRequest,
  certFetcher: () => Promise<Record<string, string>> = fetchGooglePublicCerts
): Promise<AuthVerificationResult> {
  const requireAuth = process.env.REQUIRE_FIREBASE_AUTH === 'true';
  const rawAuth = req.headers?.authorization || req.headers?.Authorization;
  const headerVal = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;

  if (!headerVal) {
    if (requireAuth) {
      return { authorized: false, statusCode: 401, error: 'Authentication required (Bearer token missing).' };
    }
    return { authorized: true };
  }

  if (!headerVal.startsWith('Bearer ')) {
    return { authorized: false, statusCode: 401, error: 'Malformed Authorization header.' };
  }

  const token = headerVal.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { authorized: false, statusCode: 401, error: 'Malformed JWT token.' };
  }

  try {
    const header = JSON.parse(base64UrlDecodeToBuffer(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecodeToBuffer(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      admin?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) {
      return { authorized: false, statusCode: 401, error: 'Unsupported JWT algorithm or missing key ID.' };
    }

    const projectId = getFirebaseProjectId();
    const expectedIss = `https://securetoken.google.com/${projectId}`;
    const nowSec = Math.floor(Date.now() / 1000);

    if (payload.aud !== projectId || payload.iss !== expectedIss || !payload.sub) {
      return { authorized: false, statusCode: 401, error: 'Invalid token audience, issuer, or subject.' };
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { authorized: false, statusCode: 401, error: 'Authentication token has expired.' };
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
      return { authorized: false, statusCode: 401, error: 'Invalid token issue timestamp.' };
    }

    const certs = await certFetcher();
    const certPem = certs[header.kid];
    if (!certPem) {
      return { authorized: false, statusCode: 401, error: 'Unknown signing certificate key ID.' };
    }

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigValid = verifier.verify(certPem, base64UrlDecodeToBuffer(parts[2]));

    if (!sigValid) {
      return { authorized: false, statusCode: 401, error: 'Invalid JWT cryptographic signature.' };
    }

    return {
      authorized: true,
      uid: payload.sub,
      isAdmin: payload.admin === true,
    };
  } catch {
    return { authorized: false, statusCode: 401, error: 'Failed to verify authentication token.' };
  }
}
