# SurakshaNet · सुरक्षानेट

A real-time emergency-alert and patrol-dispatch demo built for live mobile phones and a projector control room. Runs on a **single Node.js server (port 3000)** with zero external paid APIs or database setup.

> **DEMO - simulated deployment. Not connected to Dial 112.**

---

## Architecture & Routes

- `/` — Role selector (**I am a Citizen** / **I am Police**), plus quick links to `/dashboard` and `/demo`.
- `/citizen` — Mobile-first Citizen map with live nearby patrol markers, local privacy-first distance banner, and **Hold 1.5s SOS** button with progress ring.
- `/police` — Police patrol terminal (`BR-POL-101` .. `BR-POL-105` in `data/police.json`), **START DUTY** (audio unlock, `watchPosition` every 2–3s, Screen Wake Lock, Web Push), full-screen flashing SOS alert with siren & mini-map, **ON MY WAY** / **CANNOT ATTEND**, and live ETA navigation + **Resolve**.
- `/dashboard` — Dark bilingual (**Hindi + English**) Control Room for laptop/projector with pulsing SOS rings, live counters, incident timeline, and Demo Controls toggle.
- `/demo` — Demo simulator: toggle **Simulate Police Movement**, **Trigger Fake SOS**, **Center Around Me**, and **Drag any police marker** to override indoor GPS.

---

## Quick Start (Exact Commands)

### 1. Install dependencies
```bash
npm install
```

### 2. Generate VAPID keys (for Web Push)
This creates/updates `.env` with `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (plus defaults for `PORT=3000`, `RADIUS_KM=5`, `POLICE_SPEED_KMH=25`, `OFFICER_TIMEOUT_MS=15000`).
```bash
npm run generate-vapid
```

### 3. Build the React + Tailwind + PWA frontend
```bash
npm run build
```

### 4. Start the server (single port 3000)
```bash
npm start
```
The server is now running at `http://localhost:3000`.

### 5. Expose over HTTPS with Cloudflare Tunnel (for real phones)
In a **second terminal** while `npm start` is running:
```bash
cloudflared tunnel --url http://localhost:3000
```
Copy the generated `https://....trycloudflare.com` URL. Every API, WebSocket, and Service Worker uses `window.location.origin` automatically — no hostnames are hardcoded.

---

## Opening on Phones & Adding to Home Screen (PWA)

1. Open the `https://....trycloudflare.com` URL on your Citizen phone and Police phone(s).
2. Open `http://localhost:3000/dashboard` on your laptop connected to the projector.

### Android (Chrome)
- **How to install:** Tap the **"Install App"** button in the header (or Chrome `⋮` menu → **Add to Home screen / Install app**).
- **What works:**
  - Full-screen standalone PWA launch.
  - High-accuracy GPS (`watchPosition`).
  - Screen Wake Lock (`keep screen on` while Police app is open).
  - Looping emergency siren & vibration pattern (unlocked when tapping **START DUTY**).
  - Background **Web Push** system notifications even when Chrome is minimized or the screen locks.
- **What doesn't / caveats:**
  - If the app is force-swiped away or the phone enters deep Doze mode, continuous background GPS stops until reopened (hence the *"Keep this app open to stay live"* banner).

### iPhone (iOS Safari, iOS 16.4+)
- **How to install:** Open the `https://` URL in **Safari** (not Chrome on iOS) → tap the **Share** icon → **Add to Home Screen** → open SurakshaNet from the Home Screen icon.
- **What works:**
  - Standalone full-screen PWA + `watchPosition` GPS while open.
  - Siren audio (unlocked on **START DUTY** tap, as long as the hardware Silent/Mute switch is OFF).
  - Screen Wake Lock (supported on iOS 16.4+ when app is in foreground).
  - **Web Push** works **ONLY when launched from the Home Screen icon** on iOS 16.4+.
- **What doesn't / caveats:**
  - **Web Push is unavailable** inside a regular Safari browser tab on iOS — you **must** Add to Home Screen first and open the Home Screen icon before tapping **START DUTY**.
  - **Vibration (`navigator.vibrate`) is ignored by iOS Safari/WebKit** (Apple does not expose the Web Vibration API); rely on the siren audio and flashing red alert.
  - Background GPS pauses immediately when you switch apps or lock the iPhone screen.

---

## Configuration (`.env` & `data/police.json`)

- **`.env` variables:**
  - `PORT=3000`
  - `RADIUS_KM=5` — SOS alert broadcast radius in kilometres.
  - `POLICE_SPEED_KMH=25` — Speed used to compute `ETA = distance / speed`.
  - `OFFICER_TIMEOUT_MS=15000` — Marks an officer offline if no GPS heartbeat arrives for 15 seconds.
- **Seeded Police IDs (`data/police.json`):**
  - `BR-POL-101` — Inspector Vikram Singh
  - `BR-POL-102` — SI Priya Kumari
  - `BR-POL-103` — ASI Rajesh Paswan
  - `BR-POL-104` — Constable Anjali Verma *(spare)*
  - `BR-POL-105` — HC Manoj Tiwari *(spare)*
  You can freely edit `data/police.json` to add or rename units.

---

## Automated Smoke Test

Simulates 3 police officers + 1 citizen over real Socket.IO connections and verifies login, 1s position broadcasts, Haversine radius filtering & sorting, SOS alert, decline, accept + live ETA updates, timeline resolution, and 3-per-10-min rate limiting:

```bash
npm run smoke-test
```

Prints `PASS` / `FAIL` for every check and exits `0` on full pass.

---

## Troubleshooting

1. **GPS permission denied or slow indoors:**
   - Phones require **HTTPS** (`cloudflared` URL) for Geolocation; plain `http://<LAN-IP>:3000` will block GPS on Chrome and Safari.
   - Ensure browser Location permission is set to **Allow** and phone OS Location is **On (High Accuracy)**.
   - Indoors with poor GPS drift: open `/demo` on your laptop and **drag any police marker** to pin its exact position on the map!
   - Testing on a desktop without GPS? Click the **Use Demo GPS** button that appears inside the GPS warning banner.

2. **Web Push notifications not arriving:**
   - Confirm `.env` has non-empty `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npm run generate-vapid`), and you restarted `npm start` afterward.
   - Confirm you are using the `https://` cloudflared URL.
   - On **iPhone**, you must **Add to Home Screen** in Safari and launch from the Home Screen icon before tapping **START DUTY**.
   - Check the Police header badge: it should read **Push On**. If **Push Off**, tap the lock/tune icon in your mobile address bar and reset Notifications to Allow.

3. **Siren audio blocked on phone:**
   - Browsers require a tap before playing audio. Always tap **START DUTY** directly on the Police phone, and tap **Test Audio** in the top bar right away to confirm speaker volume.
   - On iPhone, ensure the physical side **Ring/Silent switch** is NOT set to Silent.

4. **HTTPS / Tunnel / Map tiles issues:**
   - If you get a `502 Bad Gateway` on the `trycloudflare.com` URL, verify `npm start` is still running on port `3000`.
   - Always run `npm run build` after any frontend change before restarting `npm start`.
   - OpenStreetMap tiles require internet access on the viewing phone/laptop.

---

## 2-Minute Live Demo Script

- **0:00 – 0:20 | Setup & Control Room (`/dashboard`)**
  - Show `/dashboard` on the projector: point out the Hindi + English Control Room HUD, live counters (`0` active SOS), and note the disclaimer footer.
  - Toggle **Demo Tools → Simulate Police Movement** (or have 1–2 real police phones tap **START DUTY** on `/police`). Point out the `SIM` badge on simulated patrols vs real officers (`BR-POL-101`).

- **0:20 – 0:45 | Citizen Radar & Privacy (`/citizen`)**
  - Hold up the Citizen phone showing `/citizen`.
  - Show the blue citizen dot, smooth moving patrol markers, tap a marker to show Police ID + distance, and point to the **"Nearest police: ..., ... m"** banner.
  - Call out the privacy note: *"Your location stays on your phone and is ONLY sent to the server when SOS is triggered."*

- **0:45 – 1:25 | Trigger SOS & Police Siren Takeover**
  - Briefly demonstrate accidental-tap protection: tap and release early before 1.5s — nothing fires.
  - Now **hold the red SOS button for 1.5 seconds** until the progress ring completes.
  - Point to all three screens simultaneously:
    1. **Citizen phone:** *"Alert sent to N nearby officers"*.
    2. **Projector (`/dashboard`):** Pulsing red radar rings appear instantly with timeline `NEW`.
    3. **Police phone (`/police`):** Full-screen flashing red alert + loud siren + citizen phone link + distance/ETA + mini-map! (Or lock the Police phone screen beforehand to show the **Web Push notification** popping up on the lock screen!)

- **1:25 – 2:00 | Dispatch, Live Movement & Resolution**
  - On the Police phone, tap **"ON MY WAY"**. The siren stops immediately and Navigation mode opens with live distance & ETA.
  - Show the Citizen phone updating to **"[Officer] is on the way, X m, ETA Y min"** with the green patrol marker moving toward the citizen on the map (drag the officer closer in `/demo` or watch a simulated officer glide in!).
  - Tap **"Resolve"** on the Police phone (or **"I'm Safe"** on Citizen). Show the incident closing cleanly on `/dashboard` with the full `NEW → ACCEPTED → RESOLVED` timeline.

---

## Android build (Capacitor Native APKs on Windows)

SurakshaNet wraps the frontend into two standalone Android apps without Firebase/FCM:

- `com.surakshanet.citizen` — **SurakshaNet Citizen** (red/white shield icon)
- `com.surakshanet.police` — **SurakshaNet Police** (blue shield icon)

### 1. Check Prerequisites (`npm run doctor`)
Run:
```powershell
npm run doctor
```
Required on Windows:
1. **Node.js 18+** (`v24` detected).
2. **JDK 17** (Capacitor 6 / Gradle 8.2 requires JDK 17 — newer JDK 23 alone will fail Gradle):
   ```powershell
   winget install EclipseAdoptium.Temurin.17.JDK
   ```
3. **Android Studio + Android SDK**:
   - Install Android Studio (`winget install Google.AndroidStudio` or from https://developer.android.com/studio).
   - Open **Android Studio → More Actions → SDK Manager** and install:
     - **Android 14 (API 34)** SDK Platform
     - **Android SDK Build-Tools** (34.x)
     - **Android SDK Platform-Tools** (`adb`)
     - **Android SDK Command-line Tools (latest)**
   - Set environment variables (System Properties → Environment Variables):
     - `ANDROID_HOME` = `%LOCALAPPDATA%\Android\Sdk`
     - Add `%LOCALAPPDATA%\Android\Sdk\platform-tools` to `PATH`
   - Accept SDK licenses once:
     ```powershell
     "%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat" --licenses
     ```

### 2. Build Role Bundles & Debug APKs
Build the web bundles and Capacitor Android projects:
```powershell
npm run build:citizen
npm run build:police
```
Compile both debug APKs (builds web bundle, runs `cap sync`, runs `gradlew assembleDebug`, and copies outputs to `apk/citizen-debug.apk` and `apk/police-debug.apk`):
```powershell
npm run apk:citizen
npm run apk:police
```

### 3. Install on Phones via ADB (`npm run install:phones`)
1. On each Android phone: **Settings → About phone → tap Build number 7 times → Developer options → enable USB Debugging**.
2. Plug phones in via USB, tap **Allow USB debugging** on each phone screen, and list serials:
   ```powershell
   adb devices
   ```
3. Set `CITIZEN_DEVICE` and `POLICE_DEVICES` and run the installer:
   ```powershell
   $env:CITIZEN_DEVICE="SERIAL_CITIZEN"
   $env:POLICE_DEVICES="SERIAL_P1,SERIAL_P2,SERIAL_P3"
   npm run install:phones
   ```
   *(If you don't use USB ADB, copy `apk\citizen-debug.apk` and `apk\police-debug.apk` directly onto the phones and open them in the phone's Files app.)*

### 4. Server Setup & Finding Your LAN IP / Hotspot Tips
- On first launch of either APK, you will see the **Server Connection** screen (also reachable later via the gear icon in the header).
- **Option A — Cloudflare HTTPS Tunnel (works across 4G/5G and Wi-Fi):**
  Enter `https://xxxx.trycloudflare.com` and tap **Test Connection → Save & Continue**.
- **Option B — Same Wi-Fi / Phone Hotspot (`http://192.168.x.x:3000`):**
  1. Find your Windows laptop's LAN IPv4 address:
     ```powershell
     ipconfig
     ```
     Look for **IPv4 Address** under *Wireless LAN adapter Wi-Fi* (e.g. `192.168.43.105` when tethered to a phone hotspot, or `192.168.1.10` on router Wi-Fi).
  2. Allow TCP port **3000** in Windows Defender Firewall (or allow Node.js on Private/Public networks) so phones on the same Wi-Fi/hotspot can reach `http://<LAN-IP>:3000/api/health`.
  3. **Hotspot tip:** Connect your laptop + all 4 phones to **one phone's mobile hotspot** (or a portable router without AP/client isolation). Avoid college/corporate public Wi-Fi networks that enable client-to-client isolation.

### 5. First-Launch Permission Flow
- **SurakshaNet Police (`com.surakshanet.police`):**
  1. Sign in with `BR-POL-101` / `102` / `103` (validated against `data/police.json`).
  2. Tap **START DUTY** → review the 3-step permission screen → tap **Allow & Start Duty**:
     - Step 1: **Precise Location** (*While using the app*)
     - Step 2: **Notifications** (*Allow*, required on Android 13+ for the foreground service & locked SOS alarms)
     - Step 3: **Background Location** (*Allow all the time* in Android Location Settings)
  3. Verify the status bar notification *"On duty: sharing live location"* appears, and tap **Test Alert** / **BG Alert (3s)** to confirm siren + vibration + locked-screen notification.
- **SurakshaNet Citizen (`com.surakshanet.citizen`):**
  1. Sign in with name + 10-digit mobile number.
  2. Allow **Precise Location** (*While using the app*). Your GPS remains on-device until SOS is pressed.
  3. When **SOS** is held for 1.5s, a foreground notification *"SurakshaNet · SOS Active"* starts automatically so location updates continue if the screen locks, and stops immediately when resolved or **"I'm Safe"** is tapped.

### 6. Disable Battery Optimisation (Critical on Android Phones)
Aggressive OEM battery savers kill WebSocket connections and background GPS after a few minutes unless disabled. Use the in-app **Disable Now / Brand Steps** banner or configure manually:
- **Samsung (One UI):** *Settings → Apps → SurakshaNet Police → Battery → **Unrestricted***; also remove from *Sleeping / Deep sleeping apps*.
- **Xiaomi / Redmi / POCO (MIUI / HyperOS):** *Settings → Apps → Manage apps → SurakshaNet Police → Battery saver → **No restrictions***; enable **Autostart**.
- **Oppo / Realme / OnePlus (ColorOS / OxygenOS):** *Settings → App management → SurakshaNet Police → Battery usage → enable **Allow background activity** & **Allow auto-launch***.
- **Vivo / iQOO (FuntouchOS):** *Settings → Battery → Background power consumption management → SurakshaNet Police → **High background power usage***.

### 7. Android Troubleshooting
- **Gradle sync / compile errors (`Unsupported class file major version 67`):**
  Gradle is picking up JDK 23 instead of JDK 17. Install Temurin JDK 17 (`winget install EclipseAdoptium.Temurin.17.JDK`); `npm run apk:citizen` / `apk:police` automatically sets `JAVA_HOME` to JDK 17 once installed.
- **SDK licenses not accepted:**
  Run `"%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat" --licenses` and type `y` to accept all.
- **`adb` shows `unauthorized`:**
  Unlock the phone screen, watch for the *"Allow USB debugging?"* RSA prompt, check *Always allow*, and tap **Allow**. If missing, toggle USB Debugging off/on and run `adb kill-server && adb start-server`.
- **GPS not updating indoors or while stationary:**
  Wait 10–20s near a window for GPS lock, or drag the officer's marker on `http://localhost:3000/demo` to override indoor drift. (Note: the Police app automatically sends a 2.5s heartbeat even when stationary so the 15s offline timer won't drop the officer.)
- **Socket says `Connection: Reconnecting...`:**
  Check that `npm start` is running, verify **Test Connection** in the Server Settings gear icon, confirm Windows Firewall isn't blocking port `3000` on LAN, or switch to the `cloudflared` HTTPS URL.
- **Background SOS notification not showing or silent:**
  Verify Notifications permission is Allowed, Do Not Disturb is OFF, Battery Optimisation is set to **Unrestricted**, and test using the **BG Alert (3s)** button on the Police screen and locking the phone immediately.

---

## Security Model

SurakshaNet includes server-enforced safeguards designed to stop suspects from triggering SOS to probe police locations or response times and then cancelling:

1. **Least-Privilege Citizen Visibility (`DEMO_MODE=false` by default):**
   - `police:positions` broadcasts are sent only to `role:privileged` sockets (authenticated Police officers and Control Room `/dashboard` / `/demo` sockets joined via `CONTROL_ROOM_KEY`).
   - Citizen sockets never receive officer coordinates, distance meters, distance buckets, officer IDs, or map markers. After triggering SOS, citizens see only sanitized states (`SENT`, `DISPATCHED`, `VERIFICATION_PENDING`, `RESOLVED`) and a coarse ETA band (`"within 10 min"`, `"within 20 min"`, `"en route"`).
   - Live patrol markers and exact ETA appear to citizens **only** when `DEMO_MODE=true` is explicitly enabled in `.env` (which renders a permanent `DEMO MODE ACTIVE` warning banner).
2. **Verified Cancel Requests (Police / Control Room Exclusive Closure):**
   - Tapping **"I'm Safe / Cancel SOS"** directly sends a cancel request (`cancelRequested = true`, `status = CANCEL_REQUESTED_VERIFY`). It does **not** close the incident.
   - The citizen sees *"Request received. Police will verify."*, while the assigned officer remains dispatched and both the Police app and Control Room show *"Cancel requested - verify before standing down."*
   - `incident:resolve` rejects citizen sockets (`Unauthorized`) and requires both a `closingReason` and a `closingNote` from an authenticated Police officer or Control Room operator.
3. **Nearby Citizen Community Alerts:**
   - Logged-in citizens share only a coarse ~220m zone in memory (`citizen:position`). When a citizen within `CITIZEN_ALERT_RADIUS_KM` (default `5` km) triggers SOS, nearby citizens receive a sanitized `citizen:nearby-sos` alert (with sound/vibration) showing approximate proximity without revealing sender phone numbers, exact coordinates, or Police positions. Nearby citizens also receive `DISPATCHED` / `RESOLVED` status updates.
4. **Evidence Capture & Audit Trail:**
   - When SOS triggers, the citizen app records a 10-second audio clip (with microphone permission) and supports attaching an optional camera photo, tagged with capture timestamp and `deviceId`. Evidence and full event timelines (SOS, cancel requests, officer actions, closure reasons/notes) appear on `/dashboard`.
   - The SOS screen displays the notice: *"Every alert is recorded. False or misleading alerts may be legally actionable."*
5. **Abuse Scoring, Watch List & Hard Limits:**
   - Server tracks per phone number and per `deviceId`: total SOS, cancel requests, cancels within 60s, repeat SOS after prior cancel/verify, and multi-account sharing of the same device.
   - Enforces **3 SOS per 10 minutes** and **6 SOS per 24 hours** per citizen AND per deviceId, auto-throttles high-risk repeat offenders (`riskScore >= 70`) for 15 minutes, flags high-risk entries (`riskScore >= 40`) in **Abuse Watch** on `/dashboard`, and provides Control Room controls to **Throttle (15m)**, **Require Callback**, or **Block / Unblock**.
6. **Automated Security Verification:**
   ```powershell
   npm run security-test
   npm run smoke-test
   ```

### Explicit Demo Shortcuts (Non-Production)
- **Demo Authentication:** No real SMS OTP or Aadhaar/eKYC verification for citizens (uses HMAC demo tokens); seeded officer list in `data/police.json`; shared `CONTROL_ROOM_KEY` (`CTRL-112` default in `.env.example`) for `/dashboard` and `/demo`.
- **Persistence:** Uses in-memory state + local JSON files (`data/police.json`, `data/citizens.json`, `data/incidents.json`, `data/abuse.json`) instead of a hardened database or object storage for audio/photo blobs.
- **No Dial 112 / PSAP Dispatch:** Simulated alerts, map tiles, and web/Capacitor notifications are for live phone demos only and are not connected to Dial 112 or law-enforcement CAD systems.

---

## Vercel + Persistent Backend Deployment (Zero-Prompt Production Flow)

Because Vercel hosts serverless functions rather than persistent Socket.IO WebSocket servers with 1-second background broadcast intervals and local disk JSON files:

1. **Deploy the Node Backend (`server/index.js`) via Render Blueprint (or Docker):**
   - Go to [Render](https://dashboard.render.com) -> **New +** -> **Blueprint** (or **Web Service**) -> select `PRVR-KSHR/surkshanet`.
   - [render.yaml](render.yaml) automatically sets `buildCommand: npm install --include=dev && npm run build`, `startCommand: npm start`, `healthCheckPath: /api/health`, `DEMO_MODE=false`, and `CONTROL_ROOM_KEY=CTRL-112` *(change `CONTROL_ROOM_KEY` before real use)*.
   - Copy `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` from your local `.env` into Render Environment Variables (so Web Push works).
   - *(Alternatively use [Dockerfile](Dockerfile) on Railway, Koyeb, or Fly.io.)*
   - Copy the deployed backend URL (e.g. `https://surakshanet-api.onrender.com`).
2. **Link the Vercel Frontend (`VITE_SERVER_URL`) so there is NO setup prompt:**
   - [vercel.json](vercel.json) configures Vite (`npm run build` -> `dist/`) and SPA route rewrites (`/citizen`, `/police`, `/dashboard`, `/demo`).
   - In **Vercel Project -> Settings -> Environment Variables**, add:
     - `VITE_SERVER_URL` = `https://surakshanet-api.onrender.com` *(your backend URL with no trailing slash)*
   - Click **Deployments -> Redeploy** on Vercel.
   - *(Fallback without env var: you can also open `https://your-app.vercel.app/?server=https://your-backend-url` or enter it on the Server Connection screen.)*



