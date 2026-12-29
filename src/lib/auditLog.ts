import { collection, doc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

export interface SecurityAuditEntry {
  id: string;
  action: string;
  detail: string;
  severity: 'info' | 'warning' | 'critical';
  actorId: string;
  actorLabel: string;
  timestamp: number;
}

const LOCAL_AUDIT_KEY = 'citadel_audit_log_v1';
const listeners = new Set<(entries: SecurityAuditEntry[]) => void>();

function loadLocalAudit(): SecurityAuditEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_AUDIT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

let entries: SecurityAuditEntry[] = loadLocalAudit();

function emit() {
  listeners.forEach((fn) => fn(entries));
}

export function getSecurityAuditEntries(): SecurityAuditEntry[] {
  return entries;
}

export function subscribeSecurityAudit(listener: (list: SecurityAuditEntry[]) => void): () => void {
  listeners.add(listener);
  listener(entries);
  return () => listeners.delete(listener);
}

export async function recordSecurityEvent(options: {
  action: string;
  detail: string;
  severity?: 'info' | 'warning' | 'critical';
  isSandbox?: boolean;
}): Promise<void> {
  const now = Date.now();
  const uid = options.isSandbox ? 'offline_operator' : auth.currentUser?.uid || 'anonymous';
  const label = options.isSandbox
    ? 'Offline Operator'
    : auth.currentUser?.email || auth.currentUser?.uid || 'Anonymous';

  const entry: SecurityAuditEntry = {
    id: `aud_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    action: options.action.slice(0, 80),
    detail: options.detail.slice(0, 280),
    severity: options.severity ?? 'info',
    actorId: uid,
    actorLabel: label,
    timestamp: now,
  };

  entries = [entry, ...entries].slice(0, 50);
  try {
    localStorage.setItem(LOCAL_AUDIT_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
  emit();

  // Persist immutable audit entry to Firestore when authenticated in Cloud mode
  if (!options.isSandbox && auth.currentUser) {
    try {
      await setDoc(doc(collection(db, 'audit_logs'), entry.id), entry);
    } catch {
      // non-blocking when offline or rules not yet deployed
    }
  }
}
