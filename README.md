# Project Citadel

An offline-first AI disaster response, medical triage, and crisis coordination Progressive Web App (PWA) connecting citizens, verified medical responders, NGOs, and command administrators — powered by **Local Gemma (WebGPU + Ollama/LM Studio)**, **Google Gemini Interactions API**, and a zero-dependency **Offline ESI Clinical Protocol**.

- Live Demo: https://project-citadel-mauve.vercel.app
- License: [MIT](LICENSE)

---

## Key Capabilities

### Hybrid Edge-First AI Engine (Local Gemma + Cloud Gemini)
- **In-Browser WebGPU Local Gemma (`@mlc-ai/web-llm`)** — Lazy-loaded on demand with automatic WebGPU & `shader-f16` capability detection, model cache inspection, VRAM unload, and streaming inference:
  - **Gemma 3 1B Instruct** (`gemma3-1b-it-q4f16_1-MLC`, ~0.7 GB VRAM — fastest edge option)
  - **Gemma 4 E2B Instruct** (`gemma-4-E2B-it-q4f16_1-MLC` / `gemma-4-E2B-it-q4f32_1-MLC`, ~3.4–3.9 GB VRAM — highest local accuracy)
  - **Gemma 2 2B Compact / Universal** (`gemma-2-2b-it-q4f16_1-MLC-1k` / `gemma-2-2b-it-q4f32_1-MLC-1k`)
- **Local Gemma Server Connector (Ollama / LM Studio / llama.cpp)** — Connect any OpenAI-compatible local endpoint (e.g. `http://localhost:11434/v1`) to auto-discover and run local **Gemma 3**, **Gemma 4**, or **MedGemma** (with streaming and image vision support).
- **Cloud Gemini API (`@google/genai` v3 Interactions API)** — Server-side `/api/triage` (`gemini-4-neon` with structured JSON schema + multimodal photo/video understanding) and `/api/chat` (`gemini-helium` multi-turn assistant) with per-IP rate limiting.
- **Deterministic Offline ESI Clinical Protocol** — Instant, rule-based ESI 1–5 red-flag triage safety net so SOS reports always produce actionable severity scoring and first aid even when offline without cached weights.

### Features by Role
- **Citizen**
  - One-tap SOS beacon with quick emergency symptom presets, native `<dialog>` confirmation, Web Speech voice dictation, and client-side auto-compressed photo/video upload (Firestore 1 MiB safe).
  - Automatic Medical ID attachment (blood type, allergies, emergency contact) from Operator Profile.
  - Live **My Active Dispatches** tracker showing responder assignment, ETA, and resolution status.
  - Streaming **Offline First-Aid Gemma Assistant** with persistent local chat history and quick-help prompts.
- **Doctor / Medical Responder** *(requires admin verification)*
  - Searchable, ESI-prioritized triage queue with status filters (`All`, `ESI 1-2`, `Open`, `Resolved`) and live tactical Leaflet map.
  - Clinical detail modal with one-click **Assign to Me**, responder dispatch, ETA updates, status transitions (`Critical` → `Dispatched` → `En Route` → `Resolved`), and **AI SBAR Handover Brief** generation.
  - Live GPS & 1 km geofence tracker with Haversine arrival detection and OSRM driving routes.
- **NGO / Relief Logistics** *(requires admin verification)*
  - Real-time shared relief inventory sliders (`resources/ngo_hq`) with critical depletion (<25%) banners.
  - **1KB Satellite Failover Packetizer** compiling live critical beacons + inventory into a `<1024 B` burst payload with clipboard copy and persistent Operation Log entries.
  - Dynamic **Supply Depot & Safe Zone** registration (`resources/map_assets`) plus one-click **CSV** and **GeoJSON** incident exports.
  - Severity-tagged emergency broadcasts with optional GPS coordinates.
- **Command Admin** *(requires Firebase Auth custom claim `admin: true`)*
  - Responder verification queue (`Verify` / `Revoke`) with search and status filtering.
  - Global emergency broadcast composer with custom save/delete templates and explicit authorization modal.
  - Live AI & Dispatch Governance (`resources/system_config`): **AI Triage Strictness** (`Lenient` / `Standard` / `Strict`) wired directly into both Local Gemma and Cloud Gemini triage, plus **Auto-Dispatch Recon on ESI 1**.
- **Offline Emergency Sandbox & Adaptive Tactical UI**
  - Launch **Offline SOS / Tactical Sandbox Mode** directly from the sign-in screen when offline or evaluating all 4 roles locally without requiring cloud credentials.
  - Porcelain Light / Obsidian Dark color-scheme system respecting OS preferences (`color-scheme`, `light-dark()`, 2-state header toggle + 3-state settings selector), role-specific WCAG AA+ accents, dark-mode map tiles, and accessible toast notifications.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, Motion, Lucide Icons |
| Maps & PWA | Leaflet, `react-leaflet`, `react-leaflet-cluster`, `vite-plugin-pwa` (Workbox) |
| Backend & Auth | Firebase Auth, Cloud Firestore (`firestore.rules`), Vercel Serverless Functions (`/api/*`) |
| Cloud AI | `@google/genai` v3 Interactions API (`gemini-4-neon`, `gemini-helium`) — server-side only |
| Local Edge AI | `@mlc-ai/web-llm` (Gemma 4 E2B, Gemma 3 1B, Gemma 2 2B WebGPU) + Ollama / LM Studio OpenAI API |

---

## Architecture Overview

```text
Browser (React 19 PWA + Workbox Cache + Offline Sandbox)
  ├── Local Edge AI (WebGPU)    ──► Lazy-loaded WebLLM (Gemma 4 E2B / Gemma 3 1B / Gemma 2 2B)
  ├── Local AI Server (Opt-in)  ──► Ollama / LM Studio (http://localhost:11434/v1)
  ├── Cloud AI Proxy (Online)   ──► /api/triage & /api/chat ──► Google Gemini Interactions API
  ├── Zero-Latency Fallback     ──► Deterministic Offline ESI Clinical Protocol
  └── Cloud Sync & Auth         ──► Firebase Auth & Cloud Firestore (hardened firestore.rules)
```

---

## Security Model & Production Hardening

- **Default-Deny Firestore Rules (`firestore.rules`)**:
  - Starts with `allow read, write: if false;` and requires authentication on every collection.
  - **Admin access** is granted exclusively via Firebase Auth custom claim `admin: true`.
  - **Anti-spoofing & schema validation**:
    - `triage_records` create validates `symptoms` length, `esiScore` range (`1–5`), valid initial status, and prevents `reporterId` impersonation.
    - `broadcasts` create blocks citizens from spoofing official command broadcasts — citizens may only emit their own `sos_*` distress beacons (`senderId == request.auth.uid`); only Command Admins and verified NGOs may create general broadcasts.
    - `resources/system_config` write is restricted strictly to **Admin**; verified NGOs may update `ngo_hq` and `map_assets`.
    - `audit_logs` is **append-only and immutable** (readable only by Admins; updates and deletes are unconditionally denied).
- **Client-Side Cryptography (`src/lib/cryptoVault.ts`, `src/lib/emergencyPacket.ts`)**:
  - **AES-256-GCM + PBKDF2-SHA256 (210,000 iterations)** offline vault encrypting local medical chats & sandbox PHI at rest behind a full-screen lock.
  - **ECDSA P-256 + SHA-256** digital signatures for zero-infrastructure offline QR / 2G SMS Rescue Packets (`CITADEL1:...`), cryptographically verified upon Doctor ingestion.
  - **Emergency Panic Wipe** for one-click local storage, chat, vault, and signing-key shredding.
- **API & HTTP Hardening (`api/_shared.ts`, `vercel.json`)**:
  - Zero-dependency **Firebase RS256 JWT verification** against Google's official X.509 signing certificates (`REQUIRE_FIREBASE_AUTH=true` in production; forged Bearer tokens are always rejected with `401`).
  - **Prompt-injection boundaries** (`<patient_report>` / `<user_message>`) + control-character stripping + sliding-window per-IP rate limiting.
  - Strict `Content-Security-Policy`, `Strict-Transport-Security` (HSTS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Permissions-Policy` headers in `vercel.json`.

## Real-World Field Resilience Features

- **Offline Emergency Toolkit**: Interactive **110 BPM AHA CPR Metronome** (Web Audio API + 30-compression pacer), **3.1 kHz Acoustic Rescue Whistle** + visual strobe, one-tap regional emergency hotlines (`112`, `108`, `1078`, `101`, `911`, `999`), and an offline First-Aid Field Manual with critical do-nots.
- **Zero-Infrastructure SOS Relay**: Scannable offline QR codes and 2G SMS handoff packets (`CITADEL1:...`) signed with ECDSA P-256 so stranded citizens can relay Medical ID + GPS + ESI triage when cellular data is dead, and Doctors can verify & import packets straight into the live triage queue.
- **Multilingual AI Guidance**: Switch AI triage and first-aid output between **English, Hindi (हिन्दी), Marathi (मराठी), Tamil (தமிழ்), and Spanish (Español)** across both Local Gemma and Cloud Gemini.
- **Battery-Saver Crisis Mode**: Automatic (<20% battery) or manual crisis power-save mode that halts GPU-heavy animations/blurs and drops GPS to low-power coarse polling.

---

## Local Setup

**Prerequisites:** Node.js 20+ (and Java 17+ to run Firestore rules emulator tests locally).

1. **Install dependencies**
   ```bash
   npm ci
   ```

2. **Configure environment variables (optional for Cloud Gemini)**
   Copy `.env.example` to `.env.local` (do not commit `.env*` files):
   ```env
   GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   APP_URL="http://localhost:3000"
   ```
   `npm run dev` includes a local Vite API middleware so `/api/triage` and `/api/chat` work automatically in local development when `GEMINI_API_KEY` is configured. Without a key, Citadel seamlessly runs on **Local Gemma (WebGPU / Ollama)** and the **Offline ESI Protocol**.

3. **Run the development server**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

4. **Using Local Ollama with Gemma 3 / Gemma 4 (Optional)**
   ```bash
   OLLAMA_ORIGINS="*" ollama serve
   ollama pull gemma3:4b
   ```
   Then click the **AI Engine** pill in Citadel's header → **Local Gemma Server** → **Test & Detect Models**.

5. **Type-check, unit test, build, and test Firestore rules**
   ```bash
   npm run lint
   npm run test:unit
   npm run build
   npm run test:rules
   ```

---

## Production External Ops & Interoperability (Built-In)

All four enterprise deployment & interoperability integrations are implemented directly in the repo:

1. **Firebase App Check + Strict RS256 Auth (`src/lib/firebase.ts`, `api/_shared.ts`)**
   - Client initializes `ReCaptchaV3Provider` App Check when `VITE_FIREBASE_APPCHECK_SITE_KEY` is set and attaches `X-Firebase-AppCheck` alongside `Authorization: Bearer <ID_TOKEN>` on every cloud AI call.
   - Server verifies both **Firebase Auth RS256 JWTs** and **Firebase App Check RS256 JWKS tokens** using zero-dependency `node:crypto`. Enable strict enforcement in prod with `REQUIRE_FIREBASE_AUTH=true` and `REQUIRE_FIREBASE_APPCHECK=true`.
   - `vercel.json` CSP explicitly allowlists Google/reCAPTCHA App Check domains so enabling App Check never trips Content-Security-Policy.
2. **Distributed Rate Limiting — Upstash Redis / Vercel KV (`api/_shared.ts`)**
   - `checkRateLimit()` executes atomic Redis `/pipeline` (`INCR` + `PEXPIRE ... NX` + `PTTL`) across serverless cold starts when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) are configured.
   - Fails over seamlessly to in-memory sliding-window buckets in local dev or if Redis is unreachable; exposes `X-RateLimit-Backend: redis | memory`.
3. **2G SMS (Twilio) & Meshtastic LoRa Webhook Bridge (`api/sms-webhook.ts`)**
   - Accepts Twilio `application/x-www-form-urlencoded` (verified via **HMAC-SHA1 `X-Twilio-Signature`** + returns valid **TwiML** confirmation) and Meshtastic/LoRa JSON (`x-citadel-webhook-secret`).
   - Automatically verifies embedded `CITADEL1:...` signed rescue packets (rejecting tampered payloads with `422`) and falls back to the deterministic **Offline ESI Protocol** for plain-text feature-phone SMS.
   - Optionally writes verified records straight into Firestore via REST when `FIREBASE_REST_BEARER_TOKEN` is supplied.
4. **OASIS CAP 1.2 Agency Alerts & HL7 FHIR R4 EHR Export (`api/cap-feed.ts`, `src/lib/capProtocol.ts`, `src/lib/fhirExport.ts`)**
   - **CAP 1.2 Bridge** pulls live **NOAA / NWS** GeoJSON alerts (`?source=noaa`) or **India NDMA Sachet** feeds (`?source=ndma`), or parses pasted raw CAP 1.2 XML offline inside **AdminView → Import CAP 1.2**. Protected by **XXE rejection** (`<!DOCTYPE` / `<!ENTITY`) and a strict **HTTPS SSRF domain allowlist** (`CAP_ALLOWED_HOSTS`).
   - **HL7 FHIR R4 Export** generates compliant FHIR R4 `Bundle` JSON (`Patient`, `Location`, `Observation` with **LOINC `56839-4`**, `Condition`, `CarePlan`) from **DoctorView** (single patient) and **NGOView** (batch incidents) for direct hospital EHR intake.

### Production Environment Variables

| Variable | Scope | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | Server | Google Gemini Interactions API key (never prefix with `VITE_`) |
| `REQUIRE_FIREBASE_AUTH` | Server | Set `"true"` in prod to require verified Firebase ID tokens |
| `VITE_FIREBASE_APPCHECK_SITE_KEY` | Client | reCAPTCHA v3 site key to activate Firebase App Check |
| `REQUIRE_FIREBASE_APPCHECK` | Server | Set `"true"` in prod to require `X-Firebase-AppCheck` JWKS tokens |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | Server | Distributed rate limiting (or `KV_REST_API_URL` / `_TOKEN`) |
| `TWILIO_AUTH_TOKEN` | Server | HMAC-SHA1 verification for Twilio SMS webhooks |
| `SMS_WEBHOOK_SECRET` | Server | Shared secret for Meshtastic / LoRa JSON webhook gateways |
| `CAP_ALLOWED_HOSTS` | Server | Optional extra HTTPS CAP agency hostnames (comma-separated) |

---

## Deployment & Owner Actions

1. **Vercel environment variables**: Copy the server keys from `.env.example` into Vercel Project Settings → Environment Variables (`GEMINI_API_KEY`, `REQUIRE_FIREBASE_AUTH=true`, `REQUIRE_FIREBASE_APPCHECK=true`, `UPSTASH_REDIS_REST_URL`/`_TOKEN`, `TWILIO_AUTH_TOKEN` / `SMS_WEBHOOK_SECRET`) and redeploy.
2. **Deploy Firestore security rules**:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. **Configure Twilio SMS Webhook (Optional)**: Point your Twilio phone number's inbound SMS webhook (`POST`) to `https://<your-domain>/api/sms-webhook`.
4. **Grant the initial Admin custom claim**:
   ```powershell
   npm.cmd --prefix "$env:TEMP\citadel-admin" install firebase-admin
   $env:NODE_PATH="$env:TEMP\citadel-admin\node_modules"
   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\path\to\service-account.json"
   node scripts/set-admin.mjs <admin-email-or-uid>
   ```
   Pass `--revoke` to remove the admin claim.

---

## License

Licensed under the [MIT License](LICENSE).
