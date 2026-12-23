#!/usr/bin/env node
/**
 * Grants or revokes the Firebase Auth custom claim `{ admin: true }`.
 *
 * Prerequisites:
 *   Install `firebase-admin` in a temporary directory or global/external prefix
 *   (it is intentionally not listed in the frontend app's dependencies):
 *     npm --prefix /tmp/citadel-admin install firebase-admin
 *     NODE_PATH=/tmp/citadel-admin/node_modules \
 *       GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
 *       node scripts/set-admin.mjs <email-or-uid>
 *
 * Pass `--revoke` as a second argument to remove the admin claim.
 * After updating claims, the target user must sign out and sign back in
 * (or refresh their ID token) for the change to take effect.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let admin;
try {
  admin = require('firebase-admin');
} catch {
  console.error(
    'Error: `firebase-admin` is not installed. Install it outside the frontend dependencies and pass NODE_PATH (see header comment / README).'
  );
  process.exit(1);
}

const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath) {
  console.error('Error: GOOGLE_APPLICATION_CREDENTIALS environment variable is not set.');
  process.exit(1);
}

if (!fs.existsSync(credsPath)) {
  console.error(`Error: Service account file not found at "${credsPath}".`);
  process.exit(1);
}

const target = process.argv[2];
const revoke = process.argv.includes('--revoke');

if (!target || target.startsWith('--')) {
  console.error('Usage: node scripts/set-admin.mjs <email-or-uid> [--revoke]');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
} catch {
  console.error('Error: Failed to parse service account JSON.');
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

const auth = admin.auth();

try {
  const userRecord = target.includes('@')
    ? await auth.getUserByEmail(target)
    : await auth.getUser(target);

  const existingClaims = userRecord.customClaims ?? {};
  const nextClaims = { ...existingClaims, admin: !revoke };

  await auth.setCustomUserClaims(userRecord.uid, nextClaims);
  console.log(
    `Success: set admin=${!revoke} for uid=${userRecord.uid}. Ask the user to sign out and sign back in to refresh their ID token.`
  );
} catch (err) {
  console.error('Failed to update custom claims:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
