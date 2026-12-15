# 💞 Vibez — Global Random Match

A global random video-matching app with three tabs: **Explore**, **Match** and **Messages**.

**Core rule (strict):** male users are matched *only* with female users, and female users *only* with male users — enforced on the server in Explore, in the video-match queue, and when starting a chat. Same-gender users can never see or be paired with each other.

## Features

### Accounts
- Sign up / sign in with **email + password**, or **Continue with Google**
  - Real Google sign-in: set `GOOGLE_CLIENT_ID` (server) and `VITE_GOOGLE_CLIENT_ID` (frontend build) — see `.env.example`
  - Without a Google client id, local (non-production) runs use a demo Google profile so the button works out of the box; production requires the real client id
- First-time Google users complete a quick onboarding (gender + age + country)
- **Change your details anytime** (profile ⚙️ button): name, gender, age, country, bio, interests, photo (pick from presets or paste a URL), and change password. Log out / delete account included
- 18+ only

### 🧭 Explore tab
- **For You** feed — ranked by online status, recency and shared interests
- **New Users** feed — people who joined in the last 14 days, newest first
- Search by name/country/interest + country filter
- Photo cards with online dot, NEW badge, country and interest chips; ❤️ like (with mutual-like notification), tap a card for the full profile
- Only the opposite gender is ever returned (server-side filter)

### 🎥 Match tab
- **Start Matching** → camera preview → random global pairing via a gender-separated queue
- Real **WebRTC video calls** (Socket.IO signaling): mute, camera on/off, **Next person**, End call, call timer, partner bar
- After a match: message your partner or view their profile; report/block from the profile
- Calls are recorded into your History

### 💬 Messages tab
- Conversation list with unread badges, last-message preview and online status
- 1-to-1 chat threads (day separators, read ticks, typing indicators, real-time delivery)
- Start a chat from Explore, from a profile, or straight after a video match
- **History** section: full history of past video calls (date, duration) and past conversations — searchable by name, tap to reopen

### 🪙 Coins, free allowances & payments
Every account gets a **7-day free window** from signup:
- 🎥 **10 free random matches** (a match counts once you're connected)
- 🎟️ **5 free chat tickets** (1 ticket starts a new conversation; unlimited messages in it)

Once free allowances are used up (or the 7 days pass):
- **Calling: 5 coins per minute** — the first minute is charged when you connect, then 5 coins every 60 seconds. If your balance runs out mid-call, the call ends.
- **Messaging: 10 coins per new chat** (a paid ticket covers all messages in that conversation).

Tap the 🪙 pill in the header anytime for your **Wallet**: coin balance, free-allowance progress, and recent activity. Coin packs (paid via M-Pesa): Starter 60 coins / KES 150 · Popular 180 / KES 390 · Pro 500 / KES 990.

> ### 📲 Paying with M-Pesa (Safaricom Daraja)
> Coin packs are bought with **M-Pesa STK Push** through Daraja:
> 1. User enters their Safaricom number and picks a pack → server calls Daraja `STKPush` (`/mpesa/stkpush/v1/processrequest`)
> 2. Safaricom sends an STK prompt to the phone; the user approves with their M-Pesa PIN
> 3. Daraja POSTs the result to **`/api/mpesa/callback`** → coins are credited automatically (idempotent — duplicate callbacks can't double-credit), and the wallet updates live
> 4. The app also polls `GET /api/wallet/purchase/:id/status`, which falls back to Daraja's `STKPushQuery` if a callback is missed
>
> **Setup:** create an app at [developer.safaricom.co.ke](https://developer.safaricom.co.ke), subscribe to *Lipa Na M-Pesa*, and set `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_ENV` (`sandbox`|`production`) and `MPESA_CALLBACK_URL` in `.env` (see `.env.example`). The callback URL must be a **public HTTPS** URL Safaricom can reach — locally, tunnel port 8787 (e.g. ngrok) and use that. Production needs Daraja go-live approval.
>
> **Without Daraja keys** (local dev only), Buy credits coins instantly as a demo. To rehearse the real callback flow locally, send `{ "packId": "starter", "phone": "0712345678", "simulateDarajaCallback": true }` to `POST /api/wallet/purchase`, then POST a fake Daraja callback to `/api/mpesa/callback`.
>
> Pricing constants live at the top of `server/index.js` (`FREE_DAYS`, `FREE_MATCH_LIMIT`, `FREE_CHAT_LIMIT`, `CALL_COST_PER_MINUTE`, `CHAT_COST`, `COIN_PACKS`).

### Safety
Report and block users (blocked users vanish from Explore/Match/Messages), 18+ gate, safety tips on the Match tab.

## Accounts
No demo or seeded profiles ship with the app: everything in Explore, Match and Messages comes from real accounts. Sign up with email & password (or Google) to get started; a provisioned admin account manages the console (`node server/provision-admin.js`).

## Run it

```bash
npm install
npm run build        # builds the client into dist/
npm start            # production: API + app on http://localhost:8787
```

Dev mode (hot reload):
```bash
node server/index.js # terminal 1 — API/ws on :8787
npm run dev:client   # terminal 2 — Vite on :5173 (proxies /api + sockets)
```

Start with an empty database: delete `server/data/db.json` (local JSON mode) or clear the `vibez_state` row (Supabase), then restart.

## Deployment (live)
- **Production URL:** https://vibez-livid.vercel.app (Vercel project `vibez`, deploy with `vercel deploy --prod`)
- **Database:** Supabase project `vibez` (ref `oqtwmajqefrdtqaeblmt`, eu-west-1). Schema in `supabase/migrations/` — a single-row `vibez_state` JSONB document (service_role only, RLS on with no public policies). Set `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (+ `JWT_SECRET`) in the host env; without them the server falls back to the local JSON file in `server/data/db.json`.
- **Daraja callback (live):** `https://vibez-livid.vercel.app/api/mpesa/callback` — set the `MPESA_*` env vars on Vercel/local `.env` (see above) to switch purchases from demo to real M-Pesa STK Push.
- ⚠️ **Video matchmaking/socket caveat:** Vercel functions are serverless/ephemeral, so Socket.IO matchmaking + WebRTC signaling is unreliable there (front-end, REST APIs, messages, wallet and the Daraja callback all work). For dependable live video calls, also run `server/index.js` on a long-lived host (Render/Railway/Fly/VPS — same Supabase DB + env vars) and point the client at it.

## 🛠️ Admin console (`/admin`)

A full administration console at **`/admin`** (local: http://localhost:8787/admin · live: https://vibez-livid.vercel.app/admin) that shares the same database as the app.

- **Overview:** users, app installs, online, calls + minutes, conversations/messages, M-Pesa revenue, coins outstanding, open reports, admins/banned, pricing config
- **Users:** search & filter (new/online/installed/admins/banned); per-user drawer with coins adjust, ban/unban with reason, grant/revoke admin, reset free allowances, edit profile, delete
- **Installs:** every device that installed the app (platform, standalone/browser mode, first/last open, active now) linked to its account when signed in; anonymous installs are kept too
- **Payments:** every M-Pesa transaction; manually credit (with receipt) or mark failed
- **Calls:** all video matches with duration, billing type and coins charged
- **Chats:** inspect every conversation's messages; delete a conversation
- **Reports:** review user reports, resolve/reopen, ban the reported user
- **Audit log:** every admin action is recorded

**Access:** admin is granted by `isAdmin` on the account or by listing the email in `ADMIN_EMAILS`. Provision an admin account (works against Supabase or the local DB) with:
```bash
node server/provision-admin.js            # creates admin@vibez.app, writes .admin-credentials (chmod 600)
node server/provision-admin.js --email you@example.com --password '…'
```
`.admin-credentials` is gitignored and never printed in chat. Banned users cannot log in or use existing sessions/sockets. Admin API lives under `/api/admin/*` and is protected by JWT + admin checks.

## 📲 Install as an app (PC & mobile) & upgrades

Vibez is an installable **PWA** (Progressive Web App) served from https://vibez-livid.vercel.app:

| Device | How to install |
|---|---|
| **Android** (Chrome) | Open the URL → menu → **Install app** (or “Add to Home screen”) |
| **iPhone / iPad** (Safari) | Open the URL → Share → **Add to Home Screen** |
| **Windows / macOS / Linux** (Chrome/Edge) | Open the URL → install icon in the address bar (or menu → **Install Vibez**) |

The installed app runs full-screen like a native app (icon, splash, offline shell) and keeps using the same live account/database.

Installs are recorded per device and monitored in the admin console (**Installs**): platform, standalone/browser mode, first and last open, and active-now presence. An install is linked to the user's account automatically once they sign in on that device (anonymous installs are kept too, so nothing is lost before sign-in).

### Upgrades (self-updating installs)
- **Automatic:** a service worker (`client/public/sw.js`) checks for a new deployment every 5 minutes and when the app regains focus. When a new version exists, the in-app banner offers **Update now** → the installed app upgrades **in place** (same install, new code) and reloads.
- **Announced by admin:** the admin console (`/admin` → **App updates**) can publish an in-app alert (version, message, optional *force* flag that removes “Later”). Users see it in the app and tap Update.
- Publishing a new build is just `vercel deploy --prod` (or reconnect Vercel to this GitHub repo for auto-deploys on push).

## 🚀 GitHub
Source: **https://github.com/thao-glitch/vibez**

Installables are published on the **[Releases page](https://github.com/thao-glitch/vibez/releases/latest)** (web build, and desktop/mobile installers where attached) — the release notes carry the install & upgrade instructions.

## Tech
React + Vite frontend · Node/Express + Socket.IO backend · WebRTC (STUN) · JWT auth · bcryptjs · google-auth-library · JSON-file store in `server/data/db.json` (swap for Postgres/SQLite before scaling)

## Project layout
```
client/   App.jsx (auth, Explore, Match, Messages, History, profile), styles.css, main.jsx
server/   index.js (API, matchmaking queues, WebRTC signaling, chat), provision-admin.js
```
