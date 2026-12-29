import type { AIEngineSource, TriageStrictness } from '../types';

export interface TriageResult {
  reasoning: string;
  esiScore: number;
  specialty: string;
  firstAidGuidance: string[];
  engineUsed?: AIEngineSource;
  modelLabel?: string;
}

interface ClinicalRule {
  keywords: RegExp;
  esi: number;
  specialty: string;
  reason: string;
  firstAid: string[];
}

const CLINICAL_RULES: ClinicalRule[] = [
  {
    keywords: /\b(not breathing|stopped breathing|no pulse|cardiac arrest|unresponsive|unconscious|pulseless|drowning|choking|blue lips|cyanosis|hanging)\b/i,
    esi: 1,
    specialty: 'Resuscitation / Emergency Medicine',
    reason: 'Immediate life-threatening airway, breathing, or circulatory compromise detected.',
    firstAid: [
      'Check responsiveness and breathing immediately; call emergency services or signal nearest responder.',
      'If unresponsive and not breathing normally, begin chest compressions (100–120/min, 5–6 cm depth) on a firm surface.',
      'Keep airway clear; if choking and conscious, deliver 5 back blows alternating with 5 abdominal thrusts.',
    ],
  },
  {
    keywords: /\b(severe bleeding|spurting blood|arterial|hemorrhage|amputation|stabbed|gunshot|crushed|trapped under|collapsed building|impaled)\b/i,
    esi: 1,
    specialty: 'Trauma Surgery',
    reason: 'Major traumatic hemorrhage or crush injury requiring immediate life-saving intervention.',
    firstAid: [
      'Apply firm, continuous direct pressure over the wound with clean cloth or gauze.',
      'For life-threatening limb bleeding not controlled by pressure, apply a tourniquet 5–7 cm above the wound and note the time.',
      'Do not remove impaled objects; keep the patient warm and flat to reduce shock.',
    ],
  },
  {
    keywords: /\b(anaphylaxis|throat swelling|tongue swollen|allergic shock|can'?t breathe|severe asthma|stridor)\b/i,
    esi: 1,
    specialty: 'Emergency Medicine / Airway',
    reason: 'Acute airway compromise or anaphylactic reaction requiring immediate stabilization.',
    firstAid: [
      'If an epinephrine auto-injector (EpiPen) is available, administer immediately into the outer mid-thigh.',
      'Keep the person upright if breathing is difficult, or flat with legs elevated if dizzy/faint.',
      'Loosen tight clothing around neck and chest and monitor breathing continuously.',
    ],
  },
  {
    keywords: /\b(chest pain|heart attack|tightness in chest|radiating arm|stroke|face droop|slurred speech|seizure|convulsion|overdose|poison|suicidal|severe head injury)\b/i,
    esi: 2,
    specialty: 'Cardiology / Neurology Emergency',
    reason: 'High-risk time-critical presentation (potential ACS, stroke, seizure, or neurological emergency).',
    firstAid: [
      'Have the person sit or lie down calmly and avoid any physical exertion.',
      'Note the exact time symptoms started (critical for stroke or cardiac responders).',
      'If seizing, clear nearby hazards and cushion the head; never put anything in the mouth.',
    ],
  },
  {
    keywords: /\b(burn|fire|scalded|smoke inhalation|electrical shock|chemical burn|acid)\b/i,
    esi: 2,
    specialty: 'Burn & Trauma Care',
    reason: 'Thermal, chemical, electrical, or inhalation injury with elevated deterioration risk.',
    firstAid: [
      'Move away from smoke, heat, or electrical hazards only when safe.',
      'Cool thermal burns gently under cool (not ice-cold) running water for 10–20 minutes; do not pop blisters or apply butter/ointments.',
      'Cover loosely with clean non-stick dressing or cling film and monitor airway for hoarseness.',
    ],
  },
  {
    keywords: /\b(broken|fracture|dislocated|deformed limb|deep cut|laceration|high fever|dehydrat|vomiting blood|diabetic|hypoglycemia|low blood sugar|asthma|wheezing|pregnant|labor|contractions)\b/i,
    esi: 3,
    specialty: 'Emergency / Urgent Care',
    reason: 'Moderate-to-high acuity condition likely requiring multiple clinical resources or stabilization.',
    firstAid: [
      'Immobilize any suspected fracture in the position found using a padded splint or sling.',
      'Keep the patient sheltered, warm, and monitor level of alertness every 5 minutes.',
      'Offer small sips of clean water only if fully alert and not vomiting or expecting surgery.',
    ],
  },
  {
    keywords: /\b(sprain|twisted ankle|minor cut|scrape|bruise|mild fever|headache|earache|rash|insect bite|cough|sore throat)\b/i,
    esi: 4,
    specialty: 'General Practice / Urgent Care',
    reason: 'Stable presentation likely requiring a single diagnostic or treatment resource.',
    firstAid: [
      'Clean minor wounds thoroughly with clean running water and cover with a sterile dressing.',
      'For sprains, rest, gently immobilize, elevate, and apply a cloth-wrapped cool compress.',
      'Re-evaluate immediately if pain escalates, swelling spreads rapidly, or fever rises.',
    ],
  },
];

function applyStrictnessAdjustment(esi: number, strictness: TriageStrictness): number {
  if (strictness === 'Strict' && esi > 1 && esi <= 4) {
    return esi - 1;
  }
  if (strictness === 'Lenient' && esi >= 3 && esi < 5) {
    return esi + 1;
  }
  return esi;
}

export function clampEsiScore(score: unknown, fallback: number = 3): number {
  const num = typeof score === 'number' ? score : Number(score);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

/**
 * Deterministic, zero-latency offline ESI protocol fallback so citizens always
 * receive safe, actionable guidance even when both cloud Gemini and WebGPU Gemma
 * are unavailable.
 */
export function evaluateProtocolTriage(
  symptoms: string,
  strictness: TriageStrictness = 'Standard'
): TriageResult {
  const cleaned = symptoms.trim();
  const matched = CLINICAL_RULES.filter((rule) => rule.keywords.test(cleaned));

  if (matched.length > 0) {
    matched.sort((a, b) => a.esi - b.esi);
    const primary = matched[0];
    const adjustedEsi = applyStrictnessAdjustment(primary.esi, strictness);
    const extraNote =
      strictness !== 'Standard'
        ? ` Strictness profile "${strictness}" applied (base ESI ${primary.esi} -> ESI ${adjustedEsi}).`
        : '';

    return {
      esiScore: adjustedEsi,
      specialty: primary.specialty,
      reasoning: `${primary.reason}${extraNote} Evaluated via Citadel Offline Clinical Protocol (red-flag keyword screening). Download Local Gemma for deeper contextual reasoning.`,
      firstAidGuidance: primary.firstAid,
      engineUsed: 'offline-protocol',
      modelLabel: 'Offline ESI Protocol',
    };
  }

  const baseEsi = cleaned.length > 120 ? 3 : 4;
  const adjustedEsi = applyStrictnessAdjustment(baseEsi, strictness);

  return {
    esiScore: adjustedEsi,
    specialty: 'General Emergency Medicine',
    reasoning: `No critical red-flag keywords matched; assigned conservative ESI Level ${adjustedEsi} under "${strictness}" protocol. Keep monitoring vitals and upgrade immediately if breathing, consciousness, or bleeding worsens.`,
    firstAidGuidance: [
      'Move to a safe, sheltered position away from structural or environmental hazards.',
      'Keep the patient calm, warm, and monitor breathing and responsiveness every 5 minutes.',
      'Prepare ID, medical allergies, and medications for arriving responders.',
    ],
    engineUsed: 'offline-protocol',
    modelLabel: 'Offline ESI Protocol',
  };
}

/**
 * Extracts structured triage JSON robustly from raw LLM text (Gemma or Gemini),
 * falling back cleanly to the clinical protocol when fields are malformed.
 */
export function parseTriageJsonOutput(
  rawText: string,
  symptoms: string,
  strictness: TriageStrictness = 'Standard',
  engineUsed: AIEngineSource = 'local-gemma-webgpu',
  modelLabel?: string
): TriageResult {
  const fallback = evaluateProtocolTriage(symptoms, strictness);
  const trimmed = rawText.trim();

  // Prefer fenced JSON block, then last/largest JSON object in text
  const fenced = trimmed.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const candidates: string[] = [];
  if (fenced?.[1]) candidates.push(fenced[1]);

  // Balanced brace scan for embedded JSON objects
  let depth = 0;
  let start = -1;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (trimmed[i] === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        candidates.push(trimmed.slice(start, i + 1));
        start = -1;
      }
    }
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const snippet = candidates[i];
    try {
      const parsed = JSON.parse(snippet);
      if (parsed && typeof parsed === 'object') {
        const parsedScore = clampEsiScore(parsed.esiScore ?? parsed.esi ?? parsed.esi_score, fallback.esiScore);
        // Never downgrade an obvious protocol ESI 1 red-flag to ESI 4-5 silently
        const safeScore =
          fallback.esiScore === 1 && parsedScore >= 4
            ? 2
            : applyStrictnessAdjustment(parsedScore, strictness);

        const specialty =
          typeof parsed.specialty === 'string' && parsed.specialty.trim()
            ? parsed.specialty.trim()
            : fallback.specialty;

        const firstAidGuidance = Array.isArray(parsed.firstAidGuidance)
          ? parsed.firstAidGuidance
              .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s: string) => s.trim())
              .slice(0, 5)
          : fallback.firstAidGuidance;

        const explicitReasoning =
          typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
            ? parsed.reasoning.trim()
            : '';

        const strippedProse = trimmed
          .replace(/```(?:json)?[\s\S]*?```/gi, '')
          .replace(snippet, '')
          .trim();

        const reasoning = explicitReasoning || strippedProse || fallback.reasoning;

        return {
          esiScore: safeScore,
          specialty,
          reasoning,
          firstAidGuidance: firstAidGuidance.length > 0 ? firstAidGuidance : fallback.firstAidGuidance,
          engineUsed,
          modelLabel,
        };
      }
    } catch {
      // try next candidate
    }
  }

  // Regex extraction fallback if model emitted unstructured text with "ESI: 2"
  const esiRegex = trimmed.match(/ESI\s*(?:Level|Score)?\s*[:#-]?\s*([1-5])/i);
  return {
    esiScore: esiRegex ? clampEsiScore(Number(esiRegex[1]), fallback.esiScore) : fallback.esiScore,
    specialty: fallback.specialty,
    reasoning: trimmed || fallback.reasoning,
    firstAidGuidance: fallback.firstAidGuidance,
    engineUsed,
    modelLabel,
  };
}
