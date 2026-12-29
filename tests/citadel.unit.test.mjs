import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateProtocolTriage,
  parseTriageJsonOutput,
  clampEsiScore,
} from '../src/services/protocolTriage.ts';
import {
  calculateDistanceKm,
  calculateDistanceMeters,
  formatDistance,
  formatRelativeTime,
} from '../src/lib/geo.ts';
import { clearRateLimitBuckets } from '../api/_shared.ts';
import triageHandler from '../api/triage.ts';
import chatHandler from '../api/chat.ts';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    setHeader(name, value) {
      res.headers[name] = value;
    },
    json(payload) {
      res.body = payload;
    },
  };
  return res;
}

describe('Offline ESI Clinical Protocol & JSON Parser', () => {
  it('classifies immediate life-threatening symptoms as ESI 1', () => {
    const res = evaluateProtocolTriage('Patient unresponsive and not breathing after debris collapse');
    assert.equal(res.esiScore, 1);
    assert.equal(res.engineUsed, 'offline-protocol');
    assert.ok(res.firstAidGuidance.length >= 2);
  });

  it('classifies cardiac and stroke symptoms as ESI 2', () => {
    const res = evaluateProtocolTriage('Severe chest pain radiating arm and slurred speech');
    assert.equal(res.esiScore, 2);
    assert.match(res.specialty, /Cardiology|Neurology/i);
  });

  it('applies Strict and Lenient triage strictness modifiers', () => {
    const standard = evaluateProtocolTriage('Twisted ankle sprain while walking', 'Standard');
    const strict = evaluateProtocolTriage('Twisted ankle sprain while walking', 'Strict');
    const lenient = evaluateProtocolTriage('Twisted ankle sprain while walking', 'Lenient');

    assert.equal(standard.esiScore, 4);
    assert.equal(strict.esiScore, 3);
    assert.equal(lenient.esiScore, 5);
  });

  it('parses fenced markdown JSON output cleanly from Local Gemma', () => {
    const raw = `Clinical assessment complete.\n\`\`\`json\n{"esiScore": 2, "specialty": "Trauma", "reasoning": "High-risk burn.", "firstAidGuidance": ["Cool with running water", "Cover loosely"]}\n\`\`\``;
    const parsed = parseTriageJsonOutput(raw, 'Arm burn', 'Standard', 'local-gemma-webgpu', 'Gemma 3 1B');
    assert.equal(parsed.esiScore, 2);
    assert.equal(parsed.specialty, 'Trauma');
    assert.equal(parsed.reasoning, 'High-risk burn.');
    assert.deepEqual(parsed.firstAidGuidance, ['Cool with running water', 'Cover loosely']);
    assert.equal(parsed.engineUsed, 'local-gemma-webgpu');
  });

  it('prevents unsafe downgrade of ESI 1 red-flag symptoms to ESI 5', () => {
    const raw = '{"esiScore": 5, "specialty": "General", "reasoning": "Minor"}';
    const parsed = parseTriageJsonOutput(raw, 'Person is not breathing and has no pulse', 'Standard');
    assert.ok(parsed.esiScore <= 2);
  });

  it('clamps out-of-range ESI scores safely', () => {
    assert.equal(clampEsiScore(0), 1);
    assert.equal(clampEsiScore(9), 5);
    assert.equal(clampEsiScore('invalid', 3), 3);
  });
});

describe('Geo & Formatting Utilities', () => {
  it('computes accurate Haversine distance', () => {
    const km = calculateDistanceKm(18.5204, 73.8567, 19.076, 72.8777);
    assert.ok(km > 110 && km < 130, `Expected ~119km, got ${km}`);
    assert.equal(Math.round(calculateDistanceMeters(18.5204, 73.8567, 18.5204, 73.8567)), 0);
  });

  it('formats distances and relative times readably', () => {
    assert.equal(formatDistance(0.42), '420 m');
    assert.equal(formatDistance(3.456), '3.5 km');
    const now = 1_700_000_000_000;
    assert.equal(formatRelativeTime(now - 30_000, now), '30s ago');
    assert.equal(formatRelativeTime(now - 12 * 60_000, now), '12m ago');
  });
});

describe('Serverless API Validation & Rate Limiting', () => {
  beforeEach(() => {
    clearRateLimitBuckets();
    delete process.env.GEMINI_API_KEY;
  });

  it('rejects non-POST methods on /api/triage and /api/chat', async () => {
    const res1 = createMockRes();
    await triageHandler({ method: 'GET' }, res1);
    assert.equal(res1.statusCode, 405);
    assert.equal(res1.headers.Allow, 'POST');

    const res2 = createMockRes();
    await chatHandler({ method: 'GET' }, res2);
    assert.equal(res2.statusCode, 405);
  });

  it('returns 503 when GEMINI_API_KEY is missing', async () => {
    const res = createMockRes();
    await triageHandler({ method: 'POST', body: { symptoms: 'chest pain' } }, res);
    assert.equal(res.statusCode, 503);
  });

  it('validates symptoms and oversized media when API key is set', async () => {
    process.env.GEMINI_API_KEY = 'test-key';

    const emptyRes = createMockRes();
    await triageHandler({ method: 'POST', body: { symptoms: '   ' } }, emptyRes);
    assert.equal(emptyRes.statusCode, 400);

    const badMimeRes = createMockRes();
    await triageHandler(
      {
        method: 'POST',
        body: { symptoms: 'cut hand', mediaBase64: 'AAAA', mediaMimeType: 'application/pdf' },
      },
      badMimeRes
    );
    assert.equal(badMimeRes.statusCode, 400);
  });

  it('enforces per-IP rate limiting on /api/chat', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    let lastStatus = 200;
    for (let i = 0; i < 42; i++) {
      const res = createMockRes();
      await chatHandler(
        {
          method: 'POST',
          headers: { 'x-forwarded-for': '203.0.113.9' },
          body: { message: '' },
        },
        res
      );
      lastStatus = res.statusCode;
    }
    assert.equal(lastStatus, 429);
  });
});
