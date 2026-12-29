import type {
  AppRole,
  EmergencyBroadcast,
  MapAsset,
  OperationLogEntry,
  PatientRecord,
  SystemConfig,
  UserProfile,
} from '../types';

export interface SandboxState {
  active: boolean;
  role: AppRole;
  profile: UserProfile;
  patients: PatientRecord[];
  broadcasts: EmergencyBroadcast[];
  resources: {
    bloodLevel: number;
    oxygenLevel: number;
    rationsLevel: number;
  };
  mapAssets: MapAsset[];
  operationLogs: OperationLogEntry[];
  systemConfig: SystemConfig;
  responders: Array<UserProfile & { id: string }>;
  responderLocations: Record<string, { lat: number; lng: number }>;
}

const STORAGE_KEY = 'citadel_sandbox_state_v2';

export function buildDefaultMapAssets(centerLat = 18.5204, centerLng = 73.8567): MapAsset[] {
  return [
    {
      id: 'depot_med_a',
      kind: 'depot',
      name: 'Central Trauma Depot A',
      category: 'Medical',
      lat: Number((centerLat + 0.012).toFixed(5)),
      lng: Number((centerLng - 0.014).toFixed(5)),
      capacity: 'O- Blood · Trauma Kits',
      status: 'Operational',
      contact: 'Uplink 144.1 MHz',
      updatedAt: Date.now() - 1000 * 60 * 18,
    },
    {
      id: 'depot_food_b',
      kind: 'depot',
      name: 'Relief Outpost Bravo',
      category: 'Food',
      lat: Number((centerLat - 0.011).toFixed(5)),
      lng: Number((centerLng + 0.015).toFixed(5)),
      capacity: '4,200 MREs · Clean Water',
      status: 'Operational',
      contact: 'Uplink 146.5 MHz',
      updatedAt: Date.now() - 1000 * 60 * 42,
    },
    {
      id: 'sz_alpha',
      kind: 'safezone',
      name: 'Civic Shelter Alpha',
      category: 'Shelter',
      lat: Number((centerLat + 0.018).toFixed(5)),
      lng: Number((centerLng + 0.01).toFixed(5)),
      capacity: '320 / 500 occupied',
      status: 'Operational',
      contact: 'Sector North Gate',
      updatedAt: Date.now() - 1000 * 60 * 25,
    },
    {
      id: 'sz_med_1',
      kind: 'safezone',
      name: 'Field Medical Tent 01',
      category: 'Medical',
      lat: Number((centerLat - 0.015).toFixed(5)),
      lng: Number((centerLng - 0.008).toFixed(5)),
      capacity: '18 triage cots open',
      status: 'Operational',
      contact: 'Triage Lead Channel 3',
      updatedAt: Date.now() - 1000 * 60 * 9,
    },
  ];
}

function createInitialSandboxState(centerLat = 18.5204, centerLng = 73.8567): SandboxState {
  const now = Date.now();
  return {
    active: false,
    role: 'Citizen',
    profile: {
      uid: 'offline_operator',
      role: 'Citizen',
      verified: true,
      fullName: 'Field Operator',
      email: 'offline@citadel.local',
      phone: '+91 98200 00000',
      address: 'Sector 4 Staging Area',
      birthdate: '1998-06-15',
      bloodType: 'O+',
      allergies: 'None known',
      emergencyContact: 'Local Dispatch · 112',
      meshNotifications: true,
      biometricAuth: false,
      sosMessage: '',
      createdAt: now,
    },
    patients: [
      {
        id: 'cit_001a',
        symptoms: 'Adult trapped near collapsed wall with deep right forearm laceration, active bleeding, dizzy and pale.',
        esiScore: 1,
        specialty: 'Trauma Surgery',
        reasoning: 'Active hemorrhage with signs of hypovolemic shock (pallor, dizziness) meets ESI Level 1 criteria requiring immediate hemorrhage control and trauma resuscitation.',
        firstAidGuidance: [
          'Apply firm continuous direct pressure over the laceration with sterile gauze or clean cloth.',
          'Elevate the injured limb above heart level if no fracture is suspected.',
          'Keep patient warm, flat, and monitor consciousness continuously until trauma team arrives.',
        ],
        timestamp: now - 1000 * 60 * 7,
        lastUpdatedAt: now - 1000 * 60 * 3,
        location: { lat: centerLat + 0.006, lng: centerLng - 0.005 },
        status: 'En Route',
        reporterId: 'citizen_alpha',
        reporterName: 'Aarav Kulkarni',
        assignedResponderId: 'med_unit_04',
        assignedResponderName: 'Dr. Meera Nair (Unit 04)',
        eta: '4 mins',
        engineUsed: 'local-gemma-webgpu',
        modelLabel: 'Gemma 3 1B (WebGPU)',
        triageStrictness: 'Standard',
        autoDispatched: true,
      },
      {
        id: 'cit_002b',
        symptoms: 'Elderly citizen experiencing sudden crushing chest tightness radiating to left jaw, sweating heavily for 15 minutes.',
        esiScore: 2,
        specialty: 'Cardiology Emergency',
        reasoning: 'Classic acute coronary syndrome presentation with diaphoresis and jaw radiation; high-risk ESI Level 2 requiring urgent ECG and cardiac stabilization.',
        firstAidGuidance: [
          'Seat the patient upright or semi-reclined in a calm, shaded spot — avoid exertion.',
          'Loosen tight collars or belts and note exact symptom onset time.',
          'Monitor pulse and breathing; prepare CPR if responsiveness drops.',
        ],
        timestamp: now - 1000 * 60 * 14,
        location: { lat: centerLat - 0.004, lng: centerLng + 0.007 },
        status: 'Critical',
        reporterId: 'citizen_beta',
        reporterName: 'Rohan Deshmukh',
        engineUsed: 'cloud-gemini',
        modelLabel: 'Gemini 4 Neon',
        triageStrictness: 'Standard',
      },
      {
        id: 'cit_003c',
        symptoms: 'Twisted left ankle while evacuating stairwell, moderate swelling, able to speak clearly and alert.',
        esiScore: 4,
        specialty: 'Orthopedics / Urgent Care',
        reasoning: 'Isolated musculoskeletal injury with stable airway, breathing, and circulation; requires single resource (splinting/imaging).',
        firstAidGuidance: [
          'Keep weight off the ankle and rest in a safe area.',
          'Wrap gently with an elastic bandage and apply a cool compress wrapped in cloth.',
          'Elevate the foot when seated to reduce swelling.',
        ],
        timestamp: now - 1000 * 60 * 29,
        location: { lat: centerLat + 0.009, lng: centerLng + 0.008 },
        status: 'Dispatched',
        reporterId: 'citizen_gamma',
        reporterName: 'Priya Iyer',
        assignedResponderId: 'med_unit_07',
        assignedResponderName: 'EMT Squad 07',
        eta: '11 mins',
        engineUsed: 'offline-protocol',
        modelLabel: 'Offline ESI Protocol',
      },
    ],
    broadcasts: [
      {
        id: 'bdc_seed_1',
        type: 'Flash Flood Advisory',
        message: 'Low-lying river crossings in Sector 2 are impassable. Reroute medical convoys via Ring Road Bridge.',
        severity: 'High',
        timestamp: now - 1000 * 60 * 12,
        senderId: 'ngo_hq',
        senderName: 'NGO Logistics Command',
        location: { lat: centerLat + 0.008, lng: centerLng - 0.006 },
        acceptedBy: ['med_unit_04'],
      },
    ],
    resources: {
      bloodLevel: 22,
      oxygenLevel: 64,
      rationsLevel: 84,
    },
    mapAssets: buildDefaultMapAssets(centerLat, centerLng),
    operationLogs: [
      {
        id: 'log_1',
        code: 'SYNC-01',
        category: 'SYNC',
        message: 'Local mesh cache initialized with 3 active triage cases and 4 tactical assets.',
        timestamp: now - 1000 * 60 * 5,
        actor: 'System',
      },
      {
        id: 'log_2',
        code: 'RSRC-09',
        category: 'RESOURCE',
        message: 'Universal Blood (O-) dropped below 25% threshold — priority restock flagged.',
        timestamp: now - 1000 * 60 * 22,
        actor: 'NGO HQ',
      },
    ],
    systemConfig: {
      triageStrictness: 'Standard',
      autoDispatch: true,
    },
    responders: [
      {
        id: 'med_unit_04',
        role: 'Doctor',
        verified: true,
        fullName: 'Dr. Meera Nair',
        email: 'm.nair@citadel-med.org',
        accessKey: 'MMC-2024-88412',
        phone: '+91 98111 22334',
        createdAt: now - 1000 * 60 * 60 * 24,
      },
      {
        id: 'doc_pending_01',
        role: 'Doctor',
        verified: false,
        fullName: 'Dr. Kabir Sharma',
        email: 'k.sharma@trauma-care.org',
        accessKey: 'MCI-2025-44109',
        phone: '+91 98222 33445',
        createdAt: now - 1000 * 60 * 35,
      },
      {
        id: 'ngo_pending_02',
        role: 'NGO',
        verified: false,
        fullName: 'Rapid Relief Foundation',
        email: 'ops@rapidrelief.org',
        accessKey: 'NGO-IND-7782',
        phone: '+91 98333 44556',
        createdAt: now - 1000 * 60 * 50,
      },
    ],
    responderLocations: {
      med_unit_04: { lat: centerLat + 0.002, lng: centerLng - 0.002 },
      med_unit_07: { lat: centerLat + 0.011, lng: centerLng + 0.004 },
    },
  };
}

function loadSandboxState(): SandboxState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SandboxState;
      if (parsed && Array.isArray(parsed.patients)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return createInitialSandboxState();
}

let state: SandboxState = loadSandboxState();
const listeners = new Set<(next: SandboxState) => void>();

function saveAndEmit(next: SandboxState) {
  state = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
  listeners.forEach((fn) => fn(state));
}

export function getSandboxState(): SandboxState {
  return state;
}

export function subscribeSandbox(listener: (next: SandboxState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

export function updateSandbox(updater: (prev: SandboxState) => SandboxState) {
  saveAndEmit(updater(state));
}

export function enterSandboxMode(initialRole: AppRole = 'Citizen', coords?: { lat: number; lng: number }) {
  const base = state.patients.length > 0 ? state : createInitialSandboxState(coords?.lat, coords?.lng);
  saveAndEmit({
    ...base,
    active: true,
    role: initialRole,
    profile: { ...base.profile, role: initialRole },
  });
}

export function exitSandboxMode() {
  saveAndEmit({ ...state, active: false });
}

export function resetSandboxData(coords?: { lat: number; lng: number }) {
  const fresh = createInitialSandboxState(coords?.lat, coords?.lng);
  saveAndEmit({ ...fresh, active: state.active, role: state.role });
}
