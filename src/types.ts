export type AppRole = 'Citizen' | 'Doctor' | 'NGO' | 'Admin';

export type PatientStatus = 'Critical' | 'Dispatched' | 'En Route' | 'Resolved';

export type TriageStrictness = 'Lenient' | 'Standard' | 'Strict';

export type ThemePreference = 'system' | 'light' | 'dark';

export type AIProviderPreference = 'auto' | 'local-webgpu' | 'local-server' | 'cloud';

export type AIEngineSource =
  | 'local-gemma-webgpu'
  | 'local-gemma-server'
  | 'cloud-gemini'
  | 'offline-protocol';

export interface LocationInfo {
  lat: number;
  lng: number;
  address?: string;
}

export interface EmergencyBroadcast {
  id: string;
  type: string;
  message?: string;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  timestamp: number;
  senderId?: string;
  senderName?: string;
  location?: string | { lat: number; lng: number };
  acceptedBy?: string[];
}

export interface PatientRecord {
  id: string;
  symptoms: string;
  esiScore: number;
  reasoning: string;
  specialty?: string;
  firstAidGuidance?: string[];
  timestamp: number;
  location?: LocationInfo;
  manualAddress?: string;
  status: PatientStatus;
  reporterId?: string;
  reporterName?: string;
  assignedResponderId?: string;
  assignedResponderName?: string;
  eta?: string;
  mediaBase64?: string;
  mediaMimeType?: string;
  hasPendingWrites?: boolean;
  serverTimestamp?: number;
  lastUpdatedAt?: number;
  engineUsed?: AIEngineSource;
  modelLabel?: string;
  triageStrictness?: TriageStrictness;
  autoDispatched?: boolean;
}

export interface MapAsset {
  id: string;
  kind: 'depot' | 'safezone';
  name: string;
  category?: 'Medical' | 'Food' | 'Equipment' | 'Shelter';
  lat: number;
  lng: number;
  capacity?: string;
  status?: 'Operational' | 'Low Stock' | 'Full';
  contact?: string;
  updatedAt?: number;
}

export interface OperationLogEntry {
  id: string;
  code: string;
  category: 'SYNC' | 'RESOURCE' | 'BROADCAST' | 'DISPATCH';
  message: string;
  timestamp: number;
  actor?: string;
}

export interface SystemConfig {
  triageStrictness: TriageStrictness;
  autoDispatch: boolean;
}

export interface UserProfile {
  uid?: string;
  role: AppRole;
  verified: boolean;
  fullName?: string;
  email?: string;
  phone?: string;
  address?: string;
  birthdate?: string;
  bloodType?: string;
  allergies?: string;
  emergencyContact?: string;
  accessKey?: string | null;
  photoURL?: string;
  meshNotifications?: boolean;
  biometricAuth?: boolean;
  sosMessage?: string;
  createdAt?: number;
}
