import {
  createHmac,
  createPublicKey,
  createVerify,
  timingSafeEqual,
  type JsonWebKey as NodeJsonWebKey,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ApiRequest {
  method?: string;
  url?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
  send?(body: string): void;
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

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  backend: 'redis' | 'memory';
}

function getClientIp(req: ApiRequest): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  return Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.socket?.remoteAddress || 'unknown';
}

function getRedisRestConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

function checkInMemoryRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const existing = rateBuckets.get(key);

  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0, backend: 'memory' };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      backend: 'memory',
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0, backend: 'memory' };
}

/**
 * Distributed fixed-window rate limiter.
 * Uses Upstash Redis / Vercel KV REST `/pipeline` when configured, and fails
 * over cleanly to an in-memory bucket if unconfigured or unreachable.
 */
export async function checkRateLimit(
  req: ApiRequest,
  keyPrefix: string,
  maxRequests: number = 30,
  windowMs: number = 60_000,
  fetchImpl: typeof fetch = fetch
): Promise<RateLimitResult> {
  const ip = getClientIp(req);
  const key = `citadel:rl:${keyPrefix}:${ip}`;
  const redisCfg = getRedisRestConfig();

  if (redisCfg) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetchImpl(`${redisCfg.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redisCfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', key],
          ['PEXPIRE', key, String(windowMs), 'NX'],
          ['PTTL', key],
        ]),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const results = (await res.json()) as Array<{ result?: unknown; error?: string }>;
        if (Array.isArray(results) && !results.some((r) => Boolean(r?.error))) {
          const count = Number(results[0]?.result);
          const pttlMs = Number(results[2]?.result);
          if (Number.isFinite(count) && count >= 1) {
            if (count > maxRequests) {
              const retryAfterSec =
                Number.isFinite(pttlMs) && pttlMs > 0
                  ? Math.max(1, Math.ceil(pttlMs / 1000))
                  : Math.max(1, Math.ceil(windowMs / 1000));
              return { allowed: false, retryAfterSec, backend: 'redis' };
            }
            return { allowed: true, retryAfterSec: 0, backend: 'redis' };
          }
        }
      }
    } catch {
      // Fail over cleanly to in-memory limiter if Redis is temporarily unreachable
    }
  }

  return checkInMemoryRateLimit(key, maxRequests, windowMs);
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
// Constant-Time Comparison & Twilio HMAC-SHA1 Webhook Signature Verification
// ---------------------------------------------------------------------------

export function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Still perform a dummy constant-time compare to avoid early length leakage
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function verifyTwilioSignature(
  url: string,
  params: Record<string, string>,
  signatureHeader: string,
  authToken: string
): boolean {
  if (!url || !signatureHeader || !authToken) return false;
  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + params[key];
  }
  const expected = createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
  return safeStringEqual(expected, signatureHeader.trim());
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
// Zero-Dependency Firebase Config Helpers
// ---------------------------------------------------------------------------

let cachedFirebaseCfg: { projectId?: string; messagingSenderId?: string } | null = null;

function readFirebaseConfigFile(): { projectId?: string; messagingSenderId?: string } {
  if (cachedFirebaseCfg) return cachedFirebaseCfg;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      projectId?: string;
      messagingSenderId?: string;
    };
    cachedFirebaseCfg = cfg || {};
    return cachedFirebaseCfg;
  } catch {
    return {};
  }
}

export function getFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  const cfg = readFirebaseConfigFile();
  return cfg.projectId ? String(cfg.projectId) : 'ai-studio-applet-webapp-be5f1';
}

export function getFirebaseProjectNumber(): string {
  if (process.env.FIREBASE_PROJECT_NUMBER) return process.env.FIREBASE_PROJECT_NUMBER;
  const cfg = readFirebaseConfigFile();
  return cfg.messagingSenderId ? String(cfg.messagingSenderId) : '384807183700';
}

// ---------------------------------------------------------------------------
// Zero-Dependency Firebase Auth ID Token (RS256 JWT) Verification
// ---------------------------------------------------------------------------

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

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

// ---------------------------------------------------------------------------
// Zero-Dependency Firebase App Check Token (RS256 JWKS) Verification
// ---------------------------------------------------------------------------

const APPCHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';

export interface AppCheckJwk extends NodeJsonWebKey {
  kid?: string;
}

let cachedAppCheckJwks: { keys: AppCheckJwk[]; expiresAt: number } | null = null;

async function fetchAppCheckJwks(): Promise<AppCheckJwk[]> {
  const now = Date.now();
  if (cachedAppCheckJwks && now < cachedAppCheckJwks.expiresAt) {
    return cachedAppCheckJwks.keys;
  }

  const res = await fetch(APPCHECK_JWKS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase App Check JWKS (${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const data = (await res.json()) as { keys?: AppCheckJwk[] };
  const keys = Array.isArray(data?.keys) ? data.keys : [];

  cachedAppCheckJwks = { keys, expiresAt: now + Math.max(60_000, maxAgeMs) };
  return keys;
}

export interface AppCheckVerificationResult {
  authorized: boolean;
  appId?: string;
  error?: string;
  statusCode?: number;
}

/**
 * Verifies a Firebase App Check token passed via `X-Firebase-AppCheck`.
 * - When `REQUIRE_FIREBASE_APPCHECK=true`: rejects requests without a valid token (401).
 * - When not strictly required: allows omitted tokens for local dev/offline mode,
 *   but STILL rejects malformed/forged/expired App Check tokens if supplied (401).
 */
export async function verifyAppCheckHeader(
  req: ApiRequest,
  jwksFetcher: () => Promise<AppCheckJwk[]> = fetchAppCheckJwks
): Promise<AppCheckVerificationResult> {
  const requireAppCheck = process.env.REQUIRE_FIREBASE_APPCHECK === 'true';
  const rawHeader =
    req.headers?.['x-firebase-appcheck'] || req.headers?.['X-Firebase-AppCheck'];
  const token = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '').trim();

  if (!token) {
    if (requireAppCheck) {
      return {
        authorized: false,
        statusCode: 401,
        error: 'Firebase App Check token required (X-Firebase-AppCheck header missing).',
      };
    }
    return { authorized: true };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { authorized: false, statusCode: 401, error: 'Malformed App Check token.' };
  }

  try {
    const header = JSON.parse(base64UrlDecodeToBuffer(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecodeToBuffer(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string[] | string;
      sub?: string;
      exp?: number;
      iat?: number;
    };

    if (header.alg !== 'RS256' || !header.kid) {
      return {
        authorized: false,
        statusCode: 401,
        error: 'Unsupported App Check JWT algorithm or missing key ID.',
      };
    }

    const projectNumber = getFirebaseProjectNumber();
    const expectedIss = `https://firebaseappcheck.googleapis.com/${projectNumber}`;
    const expectedAud = `projects/${projectNumber}`;
    const audList = Array.isArray(payload.aud)
      ? payload.aud
      : typeof payload.aud === 'string'
        ? [payload.aud]
        : [];
    const nowSec = Math.floor(Date.now() / 1000);

    if (payload.iss !== expectedIss || !audList.includes(expectedAud) || !payload.sub) {
      return {
        authorized: false,
        statusCode: 401,
        error: 'Invalid App Check token issuer, audience, or subject.',
      };
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { authorized: false, statusCode: 401, error: 'App Check token has expired.' };
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
      return { authorized: false, statusCode: 401, error: 'Invalid App Check issue timestamp.' };
    }

    const keys = await jwksFetcher();
    const matchingJwk = keys.find((k) => k.kid === header.kid);
    if (!matchingJwk) {
      return { authorized: false, statusCode: 401, error: 'Unknown App Check signing key ID.' };
    }

    const publicKey = createPublicKey({ key: matchingJwk, format: 'jwk' });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigValid = verifier.verify(publicKey, base64UrlDecodeToBuffer(parts[2]));

    if (!sigValid) {
      return { authorized: false, statusCode: 401, error: 'Invalid App Check cryptographic signature.' };
    }

    return { authorized: true, appId: payload.sub };
  } catch {
    return { authorized: false, statusCode: 401, error: 'Failed to verify App Check token.' };
  }
}
