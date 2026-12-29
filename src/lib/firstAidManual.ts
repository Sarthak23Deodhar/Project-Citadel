export type SupportedLanguage = 'en' | 'hi' | 'mr' | 'ta' | 'es';

export interface LanguageOption {
  code: SupportedLanguage;
  label: string;
  nativeLabel: string;
  aiDirective: string;
  sosTitle: string;
  sosPromptPlaceholder: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  {
    code: 'en',
    label: 'English',
    nativeLabel: 'English',
    aiDirective: 'Respond in clear, calm English.',
    sosTitle: 'Report Emergency Symptoms',
    sosPromptPlaceholder: 'Describe injuries, breathing, consciousness, bleeding, or immediate hazard...',
  },
  {
    code: 'hi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    aiDirective: 'Respond in simple, clear Hindi (Devanagari script) for the reasoning and firstAidGuidance fields.',
    sosTitle: 'आपातकालीन लक्षण दर्ज करें',
    sosPromptPlaceholder: 'चोट, सांस लेने में कठिनाई, रक्तस्राव या खतरे का विवरण लिखें...',
  },
  {
    code: 'mr',
    label: 'Marathi',
    nativeLabel: 'मराठी',
    aiDirective: 'Respond in simple, clear Marathi (Devanagari script) for the reasoning and firstAidGuidance fields.',
    sosTitle: 'आणीबाणीची लक्षणे नोंदवा',
    sosPromptPlaceholder: 'जखम, श्वासोच्छवासाचा त्रास, रक्तस्त्राव किंवा धोक्याची माहिती लिहा...',
  },
  {
    code: 'ta',
    label: 'Tamil',
    nativeLabel: 'தமிழ்',
    aiDirective: 'Respond in simple, clear Tamil for the reasoning and firstAidGuidance fields.',
    sosTitle: 'அவசர அறிகுறிகளைப் பதிவு செய்',
    sosPromptPlaceholder: 'காயம், மூச்சுத்திணறல், ரத்தப்போக்கு அல்லது ஆபத்தை விவரிக்கவும்...',
  },
  {
    code: 'es',
    label: 'Spanish',
    nativeLabel: 'Español',
    aiDirective: 'Respond in simple, clear Spanish for the reasoning and firstAidGuidance fields.',
    sosTitle: 'Reportar Síntomas de Emergencia',
    sosPromptPlaceholder: 'Describa lesiones, respiración, sangrado o peligro inmediato...',
  },
];

const LANG_STORAGE_KEY = 'citadel_preferred_lang';

let currentLang: SupportedLanguage = (() => {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY) as SupportedLanguage | null;
    if (saved && SUPPORTED_LANGUAGES.some((l) => l.code === saved)) return saved;
  } catch {
    // ignore
  }
  return 'en';
})();

const langListeners = new Set<(lang: SupportedLanguage) => void>();

export function getPreferredLanguage(): SupportedLanguage {
  return currentLang;
}

export function getLanguageSpec(code: SupportedLanguage = currentLang): LanguageOption {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) || SUPPORTED_LANGUAGES[0];
}

export function setPreferredLanguage(code: SupportedLanguage) {
  currentLang = code;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, code);
  } catch {
    // ignore
  }
  langListeners.forEach((fn) => fn(code));
}

export function subscribeLanguage(fn: (lang: SupportedLanguage) => void): () => void {
  langListeners.add(fn);
  fn(currentLang);
  return () => langListeners.delete(fn);
}

export interface EmergencyHotline {
  region: string;
  label: string;
  number: string;
  note: string;
}

export const EMERGENCY_HOTLINES: EmergencyHotline[] = [
  { region: 'India / EU', label: 'National Emergency', number: '112', note: 'Police, Fire & Ambulance' },
  { region: 'India', label: 'Medical Ambulance', number: '108', note: '24x7 Trauma & Disaster EMS' },
  { region: 'India', label: 'NDRF / Disaster Helpline', number: '1078', note: 'National Disaster Response' },
  { region: 'India', label: 'Fire Brigade', number: '101', note: 'Fire & Rescue' },
  { region: 'US / Canada', label: 'Emergency Dispatch', number: '911', note: 'Police, Fire & EMS' },
  { region: 'UK', label: 'Emergency Services', number: '999', note: 'Police, Fire & Ambulance' },
];

export interface OfflineProtocolCard {
  id: string;
  title: string;
  severity: 'ESI 1' | 'ESI 2' | 'Survival';
  summary: string;
  steps: string[];
  donts: string[];
}

export const OFFLINE_FIRST_AID_MANUAL: OfflineProtocolCard[] = [
  {
    id: 'cpr',
    title: 'Cardiac Arrest / Hands-Only CPR',
    severity: 'ESI 1',
    summary: 'Unresponsive person who is not breathing or only gasping.',
    steps: [
      'Ensure scene is safe, tap shoulders firmly, shout, and check breathing for max 10 seconds.',
      'Place heel of one hand on the center of the chest (lower half of breastbone), other hand on top, interlock fingers.',
      'Push HARD (5–6 cm / 2 inches) and FAST at 100–120 beats/min using the built-in 110 BPM CPR Metronome.',
      'Allow full chest recoil between compressions; switch rescuers every 2 minutes to prevent fatigue.',
    ],
    donts: [
      'Do not pause compressions for more than 10 seconds.',
      'Do not perform CPR on a person who is breathing normally and responsive.',
    ],
  },
  {
    id: 'bleeding',
    title: 'Severe Bleeding & Tourniquet Control',
    severity: 'ESI 1',
    summary: 'Spurting blood, soaking clothing, or pooling on the ground.',
    steps: [
      'Expose the wound quickly and apply continuous, firm direct pressure using gauze or clean cloth.',
      'If bleeding from a limb does not stop with direct pressure, apply a tourniquet 5–7 cm above the wound (never over a joint).',
      'Tighten until bright red bleeding stops completely and write the exact application time on the patient or tourniquet.',
      'Keep patient warm and flat to reduce hypovolemic shock.',
    ],
    donts: [
      'Never remove an impaled object — stabilize it in place with bulky dressings.',
      'Do not loosen a properly placed tourniquet before trauma surgery arrival.',
    ],
  },
  {
    id: 'choking',
    title: 'Severe Airway Obstruction (Choking)',
    severity: 'ESI 1',
    summary: 'Cannot cough, speak, or breathe; hands clutching throat.',
    steps: [
      'Stand slightly behind and lean the person forward; give 5 sharp back blows between the shoulder blades.',
      'If still blocked, wrap arms around waist, place fist just above the navel, and deliver 5 inward-and-upward abdominal thrusts.',
      'Alternate 5 back blows and 5 abdominal thrusts until the object clears or the person loses consciousness.',
      'If unresponsive, lower safely to the floor and start CPR immediately.',
    ],
    donts: [
      'Do not perform blind finger sweeps in the mouth.',
      'For pregnant or very large patients, use chest thrusts instead of abdominal thrusts.',
    ],
  },
  {
    id: 'stroke',
    title: 'Stroke Recognition (F.A.S.T.)',
    severity: 'ESI 2',
    summary: 'Face drooping, Arm weakness, Speech slurring — Time is brain.',
    steps: [
      'F — Face: Ask them to smile; check if one side droops.',
      'A — Arms: Ask them to raise both arms; watch if one drifts downward.',
      'S — Speech: Ask them to repeat a simple sentence; listen for slurred or garbled words.',
      'T — Time: Record the EXACT time they were last seen normal and trigger ESI-2 SOS immediately.',
    ],
    donts: [
      'Do not give food, water, or aspirin — swallowing may be impaired and hemorrhage cannot be ruled out.',
    ],
  },
  {
    id: 'burns',
    title: 'Thermal & Smoke Inhalation Burns',
    severity: 'ESI 2',
    summary: 'Fire, scalding liquid, steam, or enclosed-space smoke exposure.',
    steps: [
      'Move out of smoke/fire zone; extinguish flames (Stop, Drop, Roll).',
      'Cool burn under gently running cool (not ice) water for 15–20 minutes.',
      'Remove rings, watches, and non-adhering clothing before swelling starts.',
      'Cover loosely with clean cling film or sterile non-stick gauze; monitor for hoarse voice or wheezing.',
    ],
    donts: [
      'Never apply ice, toothpaste, butter, oil, or home ointments to fresh burns.',
      'Never pop intact burn blisters or pull stuck fabric off burned skin.',
    ],
  },
  {
    id: 'quake-flood',
    title: 'Earthquake / Structural Collapse & Flood',
    severity: 'Survival',
    summary: 'Immediate protective survival actions during active disaster.',
    steps: [
      'Earthquake: Drop, Cover under sturdy furniture, Hold On until shaking stops; watch for aftershocks and gas leaks.',
      'Trapped under rubble: Cover mouth with cloth against dust; use the Audio Rescue Whistle or tap pipes rhythmically (3 taps) instead of shouting continuously.',
      'Flood: Move immediately to higher ground; avoid basements, downed power lines, and fast-moving water.',
    ],
    donts: [
      'Never walk or drive through moving floodwater — 15 cm of moving water can knock an adult down.',
      'Never light matches or lighters near suspected gas leaks.',
    ],
  },
];
