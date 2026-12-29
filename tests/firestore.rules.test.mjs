import { readFileSync } from 'node:fs';
import { before, after, beforeEach, describe, it } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-project-citadel';
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', 'citizen1'), { role: 'Citizen', verified: false });
    await setDoc(doc(db, 'users', 'docPending'), { role: 'Doctor', verified: false });
    await setDoc(doc(db, 'users', 'docVerified'), { role: 'Doctor', verified: true });
    await setDoc(doc(db, 'users', 'ngoPending'), { role: 'NGO', verified: false });
    await setDoc(doc(db, 'users', 'ngoVerified'), { role: 'NGO', verified: true });
    await setDoc(doc(db, 'triage_records', 't1'), {
      symptoms: 'chest pain',
      status: 'Critical',
      esiScore: 1,
      reporterId: 'citizen1',
    });
    await setDoc(doc(db, 'broadcasts', 'b1'), {
      type: 'Evacuation',
      severity: 'Critical',
      acceptedBy: [],
      senderId: 'admin1',
    });
    await setDoc(doc(db, 'resources', 'ngo_hq'), { bloodLevel: 50 });
    await setDoc(doc(db, 'audit_logs', 'aud1'), {
      action: 'VERIFY_RESPONDER',
      actorId: 'admin1',
      timestamp: 1700000000000,
    });
  });
});

describe('firestore.rules', () => {
  it('denies unauthenticated access to all collections', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'users', 'citizen1')));
    await assertFails(getDoc(doc(db, 'triage_records', 't1')));
    await assertFails(setDoc(doc(db, 'triage_records', 't2'), { symptoms: 'test', status: 'Critical' }));
    await assertFails(getDoc(doc(db, 'broadcasts', 'b1')));
    await assertFails(getDoc(doc(db, 'resources', 'ngo_hq')));
    await assertFails(getDoc(doc(db, 'audit_logs', 'aud1')));
  });

  it('allows user self-creation only with non-Admin role and verified=false', async () => {
    const citizenDb = testEnv.authenticatedContext('newCitizen').firestore();
    await assertSucceeds(
      setDoc(doc(citizenDb, 'users', 'newCitizen'), { role: 'Citizen', verified: false })
    );

    const docDb = testEnv.authenticatedContext('newDoc').firestore();
    await assertSucceeds(
      setDoc(doc(docDb, 'users', 'newDoc'), { role: 'Doctor', verified: false })
    );

    const spoofVerifiedDb = testEnv.authenticatedContext('spoof1').firestore();
    await assertFails(
      setDoc(doc(spoofVerifiedDb, 'users', 'spoof1'), { role: 'Doctor', verified: true })
    );

    const spoofAdminDb = testEnv.authenticatedContext('spoof2').firestore();
    await assertFails(
      setDoc(doc(spoofAdminDb, 'users', 'spoof2'), { role: 'Admin', verified: false })
    );
  });

  it('prevents users from reading other users or changing role/verified', async () => {
    const citizenDb = testEnv.authenticatedContext('citizen1').firestore();
    await assertSucceeds(getDoc(doc(citizenDb, 'users', 'citizen1')));
    await assertFails(getDoc(doc(citizenDb, 'users', 'docVerified')));
    await assertFails(updateDoc(doc(citizenDb, 'users', 'citizen1'), { role: 'Doctor' }));
    await assertFails(updateDoc(doc(citizenDb, 'users', 'citizen1'), { verified: true }));
    await assertSucceeds(updateDoc(doc(citizenDb, 'users', 'citizen1'), { sosMessage: 'Help!' }));

    const adminDb = testEnv.authenticatedContext('admin1', { admin: true }).firestore();
    await assertSucceeds(getDoc(doc(adminDb, 'users', 'docPending')));
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'docPending'), { verified: true }));
  });

  it('enforces triage_records schema validation, anti-impersonation, and verified Doctor updates', async () => {
    const citizenDb = testEnv.authenticatedContext('citizen1').firestore();
    const pendingDocDb = testEnv.authenticatedContext('docPending').firestore();
    const verifiedDocDb = testEnv.authenticatedContext('docVerified').firestore();
    const adminDb = testEnv.authenticatedContext('admin1', { admin: true }).firestore();

    // Valid citizen SOS creation
    await assertSucceeds(
      setDoc(doc(citizenDb, 'triage_records', 't_new'), {
        symptoms: 'twisted ankle sprain',
        status: 'Critical',
        esiScore: 4,
        reporterId: 'citizen1',
      })
    );

    // Invalid schema / ESI out of range / reporter impersonation must fail
    await assertFails(
      setDoc(doc(citizenDb, 'triage_records', 't_bad_esi'), {
        symptoms: 'chest pain',
        status: 'Critical',
        esiScore: 99,
        reporterId: 'citizen1',
      })
    );
    await assertFails(
      setDoc(doc(citizenDb, 'triage_records', 't_spoof_reporter'), {
        symptoms: 'chest pain',
        status: 'Critical',
        esiScore: 2,
        reporterId: 'someoneElse',
      })
    );

    await assertFails(updateDoc(doc(citizenDb, 'triage_records', 't1'), { status: 'Resolved' }));
    await assertFails(updateDoc(doc(pendingDocDb, 'triage_records', 't1'), { status: 'Dispatched' }));
    await assertSucceeds(updateDoc(doc(verifiedDocDb, 'triage_records', 't1'), { status: 'Dispatched' }));
    await assertSucceeds(deleteDoc(doc(adminDb, 'triage_records', 't1')));
  });

  it('prevents citizen broadcast spoofing and enforces NGO/Admin permissions on broadcasts & resources', async () => {
    const citizenDb = testEnv.authenticatedContext('citizen1').firestore();
    const pendingNgoDb = testEnv.authenticatedContext('ngoPending').firestore();
    const verifiedNgoDb = testEnv.authenticatedContext('ngoVerified').firestore();
    const verifiedDocDb = testEnv.authenticatedContext('docVerified').firestore();
    const adminDb = testEnv.authenticatedContext('admin1', { admin: true }).firestore();

    // Citizen can create their own sos_* distress beacon
    await assertSucceeds(
      setDoc(doc(citizenDb, 'broadcasts', 'sos_123'), {
        type: 'SOS: Trauma',
        severity: 'High',
        senderId: 'citizen1',
      })
    );

    // Citizen CANNOT spoof an official non-sos command broadcast or spoof senderId
    await assertFails(
      setDoc(doc(citizenDb, 'broadcasts', 'bdc_fake_evac'), {
        type: 'Evacuation',
        severity: 'Critical',
        senderId: 'citizen1',
      })
    );
    await assertFails(
      setDoc(doc(citizenDb, 'broadcasts', 'sos_spoof'), {
        type: 'SOS: Fake',
        severity: 'Critical',
        senderId: 'admin1',
      })
    );

    await assertFails(updateDoc(doc(pendingNgoDb, 'broadcasts', 'b1'), { severity: 'Low' }));
    await assertFails(deleteDoc(doc(pendingNgoDb, 'broadcasts', 'b1')));
    await assertFails(setDoc(doc(pendingNgoDb, 'resources', 'ngo_hq'), { bloodLevel: 10 }, { merge: true }));

    await assertSucceeds(updateDoc(doc(verifiedNgoDb, 'broadcasts', 'b1'), { severity: 'High' }));
    await assertSucceeds(setDoc(doc(verifiedNgoDb, 'resources', 'ngo_hq'), { bloodLevel: 75 }, { merge: true }));
    await assertSucceeds(setDoc(doc(verifiedNgoDb, 'resources', 'map_assets'), { assets: [] }, { merge: true }));

    // Only admins may modify global system_config
    await assertFails(setDoc(doc(verifiedNgoDb, 'resources', 'system_config'), { triageStrictness: 'Strict' }));
    await assertSucceeds(setDoc(doc(adminDb, 'resources', 'system_config'), { triageStrictness: 'Strict' }));

    // Verified doctor may only toggle their own uid in acceptedBy
    await assertSucceeds(updateDoc(doc(verifiedDocDb, 'broadcasts', 'b1'), { acceptedBy: arrayUnion('docVerified') }));
    await assertSucceeds(updateDoc(doc(verifiedDocDb, 'broadcasts', 'b1'), { acceptedBy: arrayRemove('docVerified') }));
    await assertFails(updateDoc(doc(verifiedDocDb, 'broadcasts', 'b1'), { acceptedBy: arrayUnion('someoneElse') }));
    await assertFails(updateDoc(doc(verifiedDocDb, 'broadcasts', 'b1'), { severity: 'Low' }));
  });

  it('enforces immutable append-only audit_logs readable only by admins', async () => {
    const citizenDb = testEnv.authenticatedContext('citizen1').firestore();
    const adminDb = testEnv.authenticatedContext('admin1', { admin: true }).firestore();

    // Signed-in user can append their own audit entry, cannot read or forge another actorId
    await assertSucceeds(
      setDoc(doc(citizenDb, 'audit_logs', 'aud_new'), {
        action: 'SOS_DISPATCH',
        actorId: 'citizen1',
        timestamp: 1700000001000,
      })
    );
    await assertFails(
      setDoc(doc(citizenDb, 'audit_logs', 'aud_spoof'), {
        action: 'VERIFY_RESPONDER',
        actorId: 'admin1',
        timestamp: 1700000001000,
      })
    );
    await assertFails(getDoc(doc(citizenDb, 'audit_logs', 'aud1')));

    // Admins can read audit_logs, but even Admins cannot update or delete historical audit entries
    await assertSucceeds(getDoc(doc(adminDb, 'audit_logs', 'aud1')));
    await assertFails(updateDoc(doc(adminDb, 'audit_logs', 'aud1'), { action: 'TAMPERED' }));
    await assertFails(deleteDoc(doc(adminDb, 'audit_logs', 'aud1')));
  });
});
