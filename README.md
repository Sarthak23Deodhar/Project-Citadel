# Project Citadel

> **Google Solution Challenge 2026** — An emergency management and crisis coordination Progressive Web App (PWA) connecting citizens, medical responders, NGOs, and command administrators during disasters, with an **in-browser offline AI triage fallback**.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-project--citadel--mauve.vercel.app-0ea5e9?style=flat)](https://project-citadel-mauve.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## Features by Role

- **Citizen**
  - Submit SOS emergency reports with symptoms, optional photo/media, and geolocation.
  - Receive **ESI (Emergency Severity Index, 1–5)** triage, suggested specialty, and concise first-aid guidance via **Google Gemini (`gemini-2.5-pro`)** when online.
  - **Offline Local AI Fallback:** Download and run **`gemma-2b-it-q4f32_1-MLC`** directly inside the browser using `@mlc-ai/web-llm` (WebGPU) for triage and first-aid chat without internet access.
  - Chat history persisted locally in `localStorage`; real-time offline/sync status banner for pending Firestore writes.
- **Doctor / Medical Responder**
  - Live triage feed sorted by recency with an interactive **Leaflet** cluster map of incidents.
  - Review clinical reasoning, ESI score, and submitted media; assign responder IDs, update dispatch status (`Critical` → `Dispatched` → `En Route` → `Resolved`), and share responder GPS location.
- **NGO / Relief Organizations**
  - Track and update shared relief resource levels (`resources/ngo_hq`) in real time.
  - Compose and send severity-tagged emergency broadcasts (`Low`, `Medium`, `High`, `Critical`).
- **Command Admin**
  - Monitor user counts, high-severity incidents (`ESI ≤ 2`), database connectivity status, and active broadcasts.
  - Manage custom broadcast templates and coordinate multi-responder acceptance (`acceptedBy`).
- **Global Alerts & Support**
  - Proximity-based emergency alert banner using the **Haversine formula** (highlights incidents within 5 km) plus browser Notifications.
  - Floating **Citadel Support Chatbot** (`gemini-2.5-flash`) for app guidance and safety reminders.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19 · TypeScript · Vite 6 · Tailwind CSS 4 · Motion · Lucide Icons |
| **Maps & PWA** | Leaflet · `react-leaflet` · `react-leaflet-cluster` · `vite-plugin-pwa` (Workbox) |
| **Backend & Auth** | Firebase Auth · Cloud Firestore (`firestore.rules`) |
| **Cloud AI** | `@google/genai` (`gemini-2.5-pro`, `gemini-2.5-flash`) |
| **Offline Local AI** | `@mlc-ai/web-llm` (`gemma-2b-it-q4f32_1-MLC`) |

---

## Architecture Overview

```text
Browser (React 19 PWA + Workbox Cache)
  ├── Online Triage & Support ──► Google Gemini API (gemini-2.5-pro / 2.5-flash)
  ├── Offline Triage & Chat  ──► WebLLM in-browser (gemma-2b-it-q4f32_1-MLC)
  └── Auth, Triage Feed, GPS,
      Broadcasts & Resources ──► Firebase Auth & Cloud Firestore
```

### Firestore Collections
- `users/{userId}` — User profiles and role assignment (`Citizen`, `Doctor`, `NGO`, `Admin`)
- `triage_records/{docId}` — Submitted SOS/triage cases and dispatch status
- `broadcasts/{docId}` — Emergency broadcasts and responder acceptances
- `resources/{docId}` — NGO relief supply inventory
- `responder_locations/{userId}` — Live responder coordinates

---

## Local Setup

**Prerequisites:** Node.js 18+ and a Firebase project (or use the included demo Firebase config).

1. **Clone and install dependencies**
   ```bash
   git clone https://github.com/Sarthak23Deodhar/Project-Citadel.git
   cd Project-Citadel
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env.local` and set your Gemini API key:
   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   APP_URL="http://localhost:3000"
   ```
   > Never commit `.env` or `.env.local` files to version control.

3. **Run the development server**
   ```bash
   npm run dev
   ```
   The app runs at `http://localhost:3000`.

4. **Type-check and build**
   ```bash
   npm run lint
   npm run build
   ```

---

## Security Notes & Known Hardening Items

- `firestore.rules` starts with a **default-deny rule** (`allow read, write: if false;`) and requires authentication on every collection.
- Role-restricted updates are enforced for `triage_records` (`Admin`, `Doctor`), `broadcasts` (`Admin`, `NGO`), and `resources` (`Admin`, `NGO`).
- **Hardening roadmap (before production use):**
  - Move `role` assignment out of user-writable `users/{userId}` docs into **Firebase Auth Custom Claims** (or lock `role` against client edits) to prevent self-elevation of privileges.
  - Move the Gemini API call behind a serverless proxy instead of injecting `GEMINI_API_KEY` via Vite `define` at build time.
  - Replace the client-side Admin email check in `src/App.tsx` and simulated LLM license verification (`verifyMedicalLicense`) with server-verified workflows.

---

## Roadmap

- [ ] True **device-to-device offline mesh networking** (e.g., WebRTC/BLE relay) so alerts propagate without cellular or internet infrastructure *(current "Live Mesh" views sync through Firestore when online)*.
- [ ] Evaluate newer local models (e.g., Gemma 3/4) as WebLLM browser support matures.
- [ ] Regional language support (Hindi, Marathi, Tamil, etc.) for emergency guidance.
- [ ] Harden Firestore security rules and proxy Gemini requests server-side.
- [ ] Exportable shelter/incident reports (CSV / GeoJSON) for NGOs.

---

## License

Licensed under the [MIT License](LICENSE).
