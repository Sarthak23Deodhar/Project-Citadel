import { auth } from './firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  friendlyMessage: string;
  code?: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  };
}

type ErrorListener = (info: FirestoreErrorInfo) => void;
const errorListeners = new Set<ErrorListener>();

export function subscribeFirestoreErrors(listener: ErrorListener): () => void {
  errorListeners.add(listener);
  return () => errorListeners.delete(listener);
}

function getFriendlyFirestoreMessage(error: unknown, operationType: OperationType, path: string | null): string {
  const code = (error as { code?: string })?.code || '';
  const msg = error instanceof Error ? error.message : String(error);

  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    if (path?.startsWith('triage_records') || path?.startsWith('broadcasts') || path?.startsWith('resources')) {
      return 'Action requires an admin-verified Doctor, NGO, or Command Admin account.';
    }
    return 'You do not have permission for this operation.';
  }
  if (code === 'unavailable' || msg.includes('offline')) {
    return 'Cloud database unreachable — changes will queue locally until online.';
  }
  if (code === 'failed-precondition') {
    return 'Firestore index or precondition error. Check deployment configuration.';
  }
  return `Database ${operationType} failed${path ? ` (${path})` : ''}.`;
}

/**
 * Logs structured Firestore diagnostics and notifies UI subscribers without
 * crashing active React trees or onSnapshot callbacks.
 */
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  options?: { rethrow?: boolean; silent?: boolean }
): FirestoreErrorInfo {
  const code = (error as { code?: string })?.code;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    friendlyMessage: getFriendlyFirestoreMessage(error, operationType, path),
    code,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path,
  };

  console.error('[Citadel Firestore Error]', errInfo);

  if (!options?.silent) {
    errorListeners.forEach((listener) => {
      try {
        listener(errInfo);
      } catch {
        // ignore listener errors
      }
    });
  }

  if (options?.rethrow) {
    throw new Error(errInfo.friendlyMessage);
  }

  return errInfo;
}
