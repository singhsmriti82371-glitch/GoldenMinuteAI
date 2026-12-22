# GoldenMinute AI — Team CodeX

> **Live Website (Render):** [https://goldenminute-ai-7b4v.onrender.com](https://goldenminute-ai-7b4v.onrender.com) 

**Theme 3:** Emergency Care That Saves Crash Victims  
**Hackathon:** IIT Madras Road Safety Hackathon 2027

GoldenMinute AI is a full-stack emergency dispatch and pre-paid escrow response platform. It detects road crashes using multi-sensor fusion, transmits SOS packets over internet/SMS/BLE relay concepts, scores hospitals by *treatment readiness* (ICU + Blood + Trauma Surgeon + Distance), locks responder payout before dispatch, keeps a paid parallel backup on standby from second zero, and releases funds only after 3-point arrival proof.

---

## Quick Start

```bash
pip install -r requirements.txt
python server.py
```

Open **`http://localhost:8000`** in your browser.  
The SQLite database (`goldenminute.db`) is created and seeded automatically on first launch.

### Demo Accounts (Password: `1234`)
| Role | Email | Details |
|---|---|---|
| Victim / User | `user@gm.in` | Rahul Sharma · Blood `B+` · Wallet `₹1,000` |
| Medical Student Responder | `priya@gm.in` | Priya Verma · MBBS 3rd Yr · Online |
| Backup Responder | `arjun@gm.in` | Arjun Patel · BAMS 4th Yr · Online |
| Trauma Doctor | `doctor@gm.in` | Dr. Ananya Rao · Trauma Specialist · Online |
| Admin Command Center | `admin@gm.in` | Vikram Deshmukh · Live Map & ICU Controls |

## Deploy to Render (Free)
This repo includes `render.yaml` — zero manual build configuration needed:
1. Open https://dashboard.render.com → **New + → Blueprint** (or **Web Service**).
2. Connect this GitHub repository and click **Apply / Deploy**.
3. Wait ~1–2 minutes for your live `https://*.onrender.com` URL.

---

## Demo Note
- All seeded accounts use password `1234` purely for hackathon evaluation.
- On Render's Free tier, `goldenminute.db` resets automatically with fresh seeded hospitals & accounts whenever the service sleeps or redeploys.

## Architecture

- **Frontend:** HTML5, CSS3 (Black + Electric Blue command center), Vanilla JS, 3 Role Portals, Offline Interactive Vector Map, HTML5 Canvas G-force waveform
- **Browser APIs:** Geolocation, Battery Status, DeviceMotion, Web Speech Synthesis (`hi-IN`)
- **Backend:** Python 3, FastAPI, Uvicorn (REST API + JSON)
- **Database:** SQLite (`users`, `sessions`, `hospitals`, `cases`, `transactions`, `logs`)
- **Security:** Salted SHA-256 password hashing, Bearer session tokens

## Core API Endpoints

- `POST /api/register` — Create user, responder, or doctor account with ₹1,000 safety wallet
- `POST /api/login` / `POST /api/logout` / `GET /api/me` — Session auth
- `POST /api/crash` — Compute CSS score, rank hospitals, lock ₹300 escrow / Govt guarantee, dispatch main + backup + doctor
- `POST /api/case/{id}/action` — `accept`, `activate_backup`, `reach_spot` (3-point proof + escrow payout release), `complete`
- `POST /api/wallet/recharge` — Add funds to safety wallet with immutable transaction log
- `POST /api/coverage` — Switch coverage (`Wallet`, `PM-RAHAT`, `Ayushman Bharat`)
- `POST /api/battery-alert` — Log low-battery Last-Gasp location packet
- `GET /api/hospitals` — Weighted readiness ranking table
- `GET /api/state` — Live dashboard state

## Folder Structure

```text
GoldenMinuteAI/
├── server.py
├── requirements.txt
├── render.yaml
├── .gitignore
├── LICENSE
├── README.md
└── static/
    ├── index.html
    ├── styles.css
    └── app.js
```

## Production Integration Scope (Transparency Note)
- **Working end-to-end in this build:** Multi-sensor API integration, CSS scoring algorithm, SQLite persistence, salted SHA-256 authentication, escrow lock/release ledger, parallel backup reassignment, hospital readiness matching, interactive map, Hindi voice triage, and offline SOS packet generation.
- **Requires partner/OS APIs in production:** Background BLE mesh relay to third-party phones without the app, live 108/ambulance fleet GPS dispatch, Twilio SMS gateway, and real-time PM-RAHAT / Ayushman Bharat eligibility APIs.
