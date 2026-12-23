# Project Citadel

An emergency management and crisis coordination Progressive Web App (PWA) connecting citizens, medical responders, NGOs, and command administrators during disasters, with an in-browser offline AI triage fallback.

- Live Demo: https://project-citadel-mauve.vercel.app
- License: [MIT](LICENSE)

---

## Features by Role

- **Citizen**
  - Submit SOS emergency reports with symptoms, optional photo/video, and geolocation.
  - Receive ESI (Emergency Severity Index, 1-5) triage, suggested specialty, and first-aid guidance via Google Gemini (`gemini-2.5-pro`) proxied through `/api/triage` when online.
  - Download and run `gemma-2b-it-q4f32_1-MLC` locally inside the browser via `@mlc-ai/web-llm` (WebGPU) for offline triage and first-aid chat.
  - Chat history is stored in `localStorage`; pending Firestore writes display an offline/sync status banner.
- **Doctor / Medical Responder** *(requires admin verification)*
  - Live triage feed and Leaflet cluster map of incidents.
  - Review clinical reasoning, ESI score, and media; assign responders, update dispatch status, and share responder GPS location.
  - Accept or leave emergency broadcasts (`acceptedBy` self-toggle only).
- **NGO / Relief Organizations** *(requires admin verification)*
  - Track and update shared relief resource levels (`resources/ngo_hq`).
  - Compose, update, and remove severity-tagged emergency broadcasts (`Low`, `Medium`, `High`, `Critical`).
- **Command Admin** *(requires Firebase Auth custom claim `admin: true`)*
  - Verify or revoke Doctor and NGO accounts (`verified: true/false`).
  - Monitor user counts, high-severity incidents (`ESI <= 2`), database connectivity, and active broadcasts.
  - Manage broadcast templates and responder assignments.
- **Global Alerts & Support**
  - Proximity-based emergency alert banner using the Haversine formula (highlights incidents within 5 km) plus browser notifications.
  - Floating Citadel Support Chatbot (`gemini-2.5-flash`) proxied through `/api/chat`.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS 4, Motion, Lucide Icons |
| Maps & PWA | Leaflet, `react-leaflet`, `react-leaflet-cluster`, `vite-plugin-pwa` (Workbox) |
| Backend & Auth | Firebase Auth, Cloud Firestore (`firestore.rules`), Vercel Serverless Functions (`/api/*`) |
| Cloud AI | `@google/genai` (`gemini-2.5-pro`, `gemini-2.5-flash`) — server-side only |
| Offline Local AI | `@mlc-ai/web-llm` (`gemma-2b-it-q4f32_1-MLC`) |

---

## Architecture Overview

```text
Browser (React 19 PWA + Workbox Cache)
  ├── Online Triage & Support ──► /api/triage & /api/chat (Vercel Serverless) ──► Google Gemini API
  ├── Offline Triage & Chat   ──► WebLLM in-browser (gemma-2b-it-q4f32_1-MLC)
  └── Auth, Triage Feed, GPS,
      Broadcasts & Resources  ──► Firebase Auth & Cloud Firestore
```

### Firestore Collections
- `users/{userId}` — User profile, requested role (`Citizen`, `Doctor`, `NGO`), and `verified` flag (admin-controlled).
- `triage_records/{docId}` — Submitted SOS/triage cases and dispatch status.
- `broadcasts/{docId}` — Emergency broadcasts and responder acceptances (`acceptedBy`).
- `resources/{docId}` — NGO relief supply inventory and system configuration.
- `responder_locations/{userId}` — Live responder coordinates (verified responders and admins).

---

## Security Model

- `firestore.rules` starts with default deny (`allow read, write: if false;`) and requires authentication on every collection.
- **Admin access** is granted exclusively by the Firebase Auth custom claim `admin: true` (`request.auth.token.admin == true`), checked both in `firestore.rules` and in `src/App.tsx` via `getIdTokenResult()`. No admin email is hardcoded in the client.
- **User profiles (`users/{userId}`)** are readable only by the owner or an admin. New accounts may only be created with `role` in `['Citizen', 'Doctor', 'NGO']` and `verified: false`. Users can never modify `role` or `verified`.
- **Privileged writes** require server-verified status:
  - `triage_records` update/delete: admin or verified `Doctor` (`verified == true`).
  - `broadcasts` update/delete: admin or verified `NGO` (`verified == true`). Verified Doctors may only toggle their own UID in `acceptedBy`.
  - `resources` write: admin or verified `NGO`.
  - `responder_locations/{userId}` write: owner who is an admin, verified `Doctor`, or verified `NGO`.
- **No client-side license spoofing**: Doctor/NGO credential numbers are stored for manual admin review in `AdminView` instead of simulated LLM checks.
- **Server-side Gemini API key**: `GEMINI_API_KEY` is read only by `/api/triage` and `/api/chat` and is not injected into the Vite bundle.

---

## Local Setup

**Prerequisites:** Node.js 20+ (and Java 17+ to run Firestore rules tests locally).

1. **Install dependencies**
   ```bash
   npm ci
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env.local` for local serverless testing (do not commit `.env*` files):
   ```env
   GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   APP_URL="http://localhost:3000"
   ```
   `vite` alone serves the frontend and offline WebLLM flow; to exercise `/api/triage` and `/api/chat` locally, run with Vercel CLI (`vercel dev`).

3. **Run the development server**
   ```bash
   npm run dev
   ```
   The app runs at `http://localhost:3000`.

4. **Type-check, build, and test Firestore rules**
   ```bash
   npm run lint
   npm run build
   npm run test:rules
   ```

---

## Deployment & Owner Actions

1. **Vercel environment variable**
   In Vercel Project Settings -> Environment Variables, set `GEMINI_API_KEY` (server-side, do not prefix with `VITE_`) and redeploy. `vercel.json` keeps `/api/*` routed to serverless functions while falling back SPA paths to `index.html`.

2. **Deploy Firestore security rules**
   If using the named database from `firebase-applet-config.json` (`ai-studio-671337c2-8b3d-4f0a-af78-c27bda7b9f93`), ensure your `firebase.json` targets that database or deploy against your active database:
   ```bash
   firebase deploy --only firestore:rules
   ```

3. **Grant the initial Admin custom claim**
   `scripts/set-admin.mjs` uses `firebase-admin`, which is intentionally excluded from frontend dependencies. Install it in a separate temporary directory and run:
   ```bash
   npm --prefix /tmp/citadel-admin install firebase-admin
   NODE_PATH=/tmp/citadel-admin/node_modules \
     GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
     node scripts/set-admin.mjs <admin-email-or-uid>
   ```
   On Windows PowerShell:
   ```powershell
   npm.cmd --prefix "$env:TEMP\citadel-admin" install firebase-admin
   $env:NODE_PATH="$env:TEMP\citadel-admin\node_modules"
   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\path\to\service-account.json"
   node scripts/set-admin.mjs <admin-email-or-uid>
   ```
   Pass `--revoke` to remove the admin claim. The target user must sign out and sign back in for the refreshed ID token claim to take effect.

---

## Known Limitations

- `triage_records` and `broadcasts` are currently readable by any authenticated user to power the shared map and live alerts.
- `/api/triage` and `/api/chat` do not yet enforce Firebase ID token verification or rate limiting.
- Depot and safe-zone markers on the map use placeholder coordinates.

---

## Roadmap

- [ ] True device-to-device offline mesh networking (e.g., WebRTC/BLE relay) so alerts propagate without cellular or internet infrastructure (current "Live Mesh" views sync through Firestore when online).
- [ ] Add Firebase ID token verification and rate limiting to `/api/triage` and `/api/chat`.
- [ ] Evaluate newer local models as WebLLM browser support matures.
- [ ] Regional language support (Hindi, Marathi, Tamil, etc.) for emergency guidance.
- [ ] Exportable shelter/incident reports (CSV / GeoJSON) for NGOs.

---

## License

Licensed under the [MIT License](LICENSE).
