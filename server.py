import hashlib
import os
import secrets
import sqlite3
from datetime import datetime
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "goldenminute.db")
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = FastAPI(title="GoldenMinute AI", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def hash_password(password: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{password}".encode("utf-8")).hexdigest()


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    # Guarantee schema exists even if the DB file was replaced or cleared while running
    has_users = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'"
    ).fetchone()
    if not has_users:
        init_db_on_conn(conn)
    return conn


def init_db_on_conn(conn: sqlite3.Connection):
    cur = conn.cursor()
    cur.executescript("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'responder', 'doctor', 'admin')),
        blood_group TEXT DEFAULT 'B+',
        coverage_type TEXT DEFAULT 'Wallet',
        wallet_balance INTEGER DEFAULT 1000,
        earning_balance INTEGER DEFAULT 0,
        rating REAL DEFAULT 4.9,
        credential TEXT DEFAULT 'Verified Member',
        lat REAL DEFAULT 21.2514,
        lng REAL DEFAULT 81.6296,
        is_online INTEGER DEFAULT 1,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS hospitals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        area TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        distance_km REAL NOT NULL,
        icu_beds INTEGER NOT NULL,
        blood_available INTEGER NOT NULL,
        blood_groups TEXT NOT NULL,
        trauma_surgeon INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        case_code TEXT UNIQUE NOT NULL,
        victim_id INTEGER NOT NULL,
        victim_name TEXT NOT NULL,
        blood_group TEXT NOT NULL,
        coverage_type TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        speed_kmh REAL NOT NULL,
        gforce REAL NOT NULL,
        tilt_deg REAL NOT NULL,
        no_movement INTEGER NOT NULL,
        css_score INTEGER NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        payment_source TEXT NOT NULL,
        locked_amount INTEGER NOT NULL,
        main_responder_id INTEGER,
        backup_responder_id INTEGER,
        doctor_id INTEGER,
        hospital_id INTEGER,
        victim_code TEXT NOT NULL,
        proof_gps_ok INTEGER DEFAULT 0,
        proof_photo_name TEXT DEFAULT '',
        proof_code_ok INTEGER DEFAULT 0,
        offline_mode INTEGER DEFAULT 0,
        relay_packet TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (victim_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        case_id INTEGER,
        tx_type TEXT NOT NULL,
        amount INTEGER NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id INTEGER,
        actor TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    """)

    # Seed realistic Raipur hospitals if empty
    if cur.execute("SELECT COUNT(*) FROM hospitals").fetchone()[0] == 0:
        hospitals = [
            ("City Hospital", "Civil Lines", 21.2422, 81.6350, 2.1, 0, 0, "None", 0),
            ("AIIMS Raipur", "Tatibandh", 21.2570, 81.5798, 6.2, 6, 1, "B+, O+, A+, AB+", 1),
            ("Ramkrishna Care Hospital", "Pachpedi Naka", 21.2248, 81.6625, 5.4, 3, 1, "O+, B+, A-", 1),
            ("Mekahara Trauma Centre", "Jail Road", 21.2535, 81.6442, 4.8, 2, 0, "O+ only", 1),
            ("Balaji Superspeciality", "Mowa", 21.2782, 81.6615, 7.9, 4, 1, "B+, AB+, O-", 1),
        ]
        cur.executemany(
            """INSERT INTO hospitals
               (name, area, lat, lng, distance_km, icu_beds, blood_available, blood_groups, trauma_surgeon)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            hospitals,
        )

    # Seed realistic accounts safely (password: 1234, SHA-256 salted)
    seed_users = [
        ("Rahul Sharma", "user@gm.in", "user", "B+", "Wallet", 1000, 0, 5.0, "Protected Rider", 21.2514, 81.6296),
        ("Priya Verma", "priya@gm.in", "responder", "O+", "Wallet", 1000, 1250, 4.9, "MBBS 3rd Year · Verified", 21.2531, 81.6272),
        ("Arjun Patel", "arjun@gm.in", "responder", "A+", "Wallet", 1000, 600, 4.8, "BAMS 4th Year · Verified", 21.2489, 81.6331),
        ("Dr. Ananya Rao", "doctor@gm.in", "doctor", "O-", "Wallet", 1000, 2800, 4.95, "Trauma Specialist · MCI Verified", 21.2562, 81.6105),
        ("Vikram Deshmukh", "admin@gm.in", "admin", "O+", "Wallet", 0, 0, 5.0, "Command Center Admin", 21.2510, 81.6250),
    ]
    existing_count = cur.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    for name, email, role, blood, cov, wallet, earn, rating, cred, lat, lng in seed_users:
        if cur.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            continue
        salt = secrets.token_hex(8)
        pw_hash = hash_password("1234", salt)
        cur.execute(
            """INSERT INTO users
               (name, email, password_hash, salt, role, blood_group, coverage_type,
                wallet_balance, earning_balance, rating, credential, lat, lng, is_online, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (name, email, pw_hash, salt, role, blood, cov, wallet, earn, rating, cred, lat, lng, now_iso()),
        )
    if existing_count == 0:
        uid = cur.execute("SELECT id FROM users WHERE email='user@gm.in'").fetchone()[0]
        cur.execute(
            "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, NULL, 'RECHARGE', 1000, 'Initial Safety Wallet Deposit', ?)",
            (uid, now_iso()),
        )
        cur.execute(
            "INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'COMMAND', 'Raipur Emergency Network online — 5 hospitals connected, 3 responders on duty.', ?)",
            (now_iso(),),
        )

    conn.commit()


def init_db():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    init_db_on_conn(conn)
    conn.close()


init_db()


def compute_css(speed_kmh: float, gforce: float, tilt_deg: float, no_movement: bool) -> tuple[int, str]:
    decel = min(100.0, (speed_kmh / 80.0) * 100.0)
    impact = min(100.0, (gforce / 10.0) * 100.0)
    tilt_factor = min(100.0, (tilt_deg / 90.0) * 100.0)
    immob = 100.0 if no_movement else 25.0
    score = int(round(decel * 0.35 + impact * 0.30 + tilt_factor * 0.15 + immob * 0.20))
    # Ensure realistic classic crash signature maps cleanly
    if speed_kmh >= 60 and gforce >= 7.0 and no_movement:
        score = max(score, 85)
    score = max(1, min(100, score))
    if score >= 70:
        return score, "RED"
    if score >= 40:
        return score, "YELLOW"
    return score, "GREEN"


def score_hospital(h: sqlite3.Row, blood_group: str = "B+") -> dict:
    # Distance 30% + ICU capacity 30% + Blood 20% + Trauma Surgeon 20%
    dist_score = max(0.0, 100.0 - h["distance_km"] * 5.0)
    icu_score = min(100.0, h["icu_beds"] * 16.5) if h["icu_beds"] > 0 else 0.0
    has_bg = h["blood_available"] == 1 and (blood_group in h["blood_groups"] or "O+" in h["blood_groups"])
    blood_score = 100.0 if has_bg else (40.0 if h["blood_available"] else 0.0)
    surg_score = 100.0 if h["trauma_surgeon"] == 1 else 0.0
    total = int(round(dist_score * 0.30 + icu_score * 0.30 + blood_score * 0.20 + surg_score * 0.20))
    eligible = h["icu_beds"] > 0 and h["trauma_surgeon"] == 1
    reason = "ICU + Blood + Trauma Ready" if eligible and has_bg else ("ICU + Trauma Ready" if eligible else "Rejected — Missing ICU / Trauma Surgeon")
    return {
        "id": h["id"],
        "name": h["name"],
        "area": h["area"],
        "lat": h["lat"],
        "lng": h["lng"],
        "distance_km": h["distance_km"],
        "icu_beds": h["icu_beds"],
        "blood_available": bool(h["blood_available"]),
        "blood_groups": h["blood_groups"],
        "trauma_surgeon": bool(h["trauma_surgeon"]),
        "score": total,
        "eligible": eligible,
        "reason": reason,
    }


def user_public(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "blood_group": row["blood_group"],
        "coverage_type": row["coverage_type"],
        "wallet_balance": row["wallet_balance"],
        "earning_balance": row["earning_balance"],
        "rating": row["rating"],
        "credential": row["credential"],
        "lat": row["lat"],
        "lng": row["lng"],
        "is_online": bool(row["is_online"]),
    }


def get_current_user(authorization: Optional[str] = Header(default=None)):
    conn = get_db()
    if authorization and authorization.startswith("Bearer "):
        token = authorization[7:].strip()
        row = conn.execute(
            """SELECT u.* FROM sessions s
               JOIN users u ON u.id = s.user_id
               WHERE s.token = ?""",
            (token,),
        ).fetchone()
        if row:
            conn.close()
            return dict(row)
    # Default to seeded primary user only when viewing read-only endpoints? No: return None for auth check.
    conn.close()
    return None


# ---- Pydantic models ----
class RegisterIn(BaseModel):
    name: str
    email: str
    password: str
    role: str = "user"
    blood_group: str = "B+"
    coverage_type: str = "Wallet"


class LoginIn(BaseModel):
    email: str
    password: str


class CrashIn(BaseModel):
    speed_kmh: float = 72.0
    gforce: float = 8.2
    tilt_deg: float = 92.0
    no_movement: bool = True
    lat: float = 21.2514
    lng: float = 81.6296
    offline_mode: bool = False


class CaseActionIn(BaseModel):
    action: str  # accept | activate_backup | reach_spot | complete
    proof_photo_name: str = ""
    victim_code: str = ""
    proof_gps_ok: bool = True


class RechargeIn(BaseModel):
    amount: int = 500


class CoverageIn(BaseModel):
    coverage_type: str
    blood_group: str = "B+"


class BatteryAlertIn(BaseModel):
    battery_pct: int = 5
    lat: float = 21.2514
    lng: float = 81.6296
    speed_kmh: float = 68.0


class HospitalUpdateIn(BaseModel):
    icu_beds: int
    blood_available: bool
    trauma_surgeon: bool


class DutyToggleIn(BaseModel):
    is_online: bool


# ---- Auth Routes ----
@app.post("/api/register")
def register(payload: RegisterIn):
    email = payload.email.strip().lower()
    if payload.role not in ("user", "responder", "doctor"):
        raise HTTPException(400, "Invalid role")
    if len(payload.password) < 4:
        raise HTTPException(400, "Password must be at least 4 characters")
    conn = get_db()
    if conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        conn.close()
        raise HTTPException(409, "Account already exists with this email")
    salt = secrets.token_hex(8)
    pw_hash = hash_password(payload.password, salt)
    cred = {
        "user": "Protected Rider",
        "responder": "Medical Student · Verified",
        "doctor": "Licensed Doctor · Verified",
    }[payload.role]
    cur = conn.cursor()
    cur.execute(
        """INSERT INTO users
           (name, email, password_hash, salt, role, blood_group, coverage_type,
            wallet_balance, earning_balance, rating, credential, is_online, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1000, 0, 4.9, ?, 1, ?)""",
        (payload.name.strip(), email, pw_hash, salt, payload.role, payload.blood_group, payload.coverage_type, cred, now_iso()),
    )
    uid = cur.lastrowid
    cur.execute(
        "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, NULL, 'RECHARGE', 1000, 'Initial Safety Wallet Deposit', ?)",
        (uid, now_iso()),
    )
    token = secrets.token_hex(24)
    cur.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", (token, uid, now_iso()))
    cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'AUTH', ?, ?)", (f"New {payload.role} registered: {payload.name.strip()}", now_iso()))
    row = cur.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
    conn.commit()
    conn.close()
    return {"token": token, "user": user_public(row)}


@app.post("/api/login")
def login(payload: LoginIn):
    email = payload.email.strip().lower()
    conn = get_db()
    row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not row or hash_password(payload.password, row["salt"]) != row["password_hash"]:
        conn.close()
        raise HTTPException(401, "Invalid email or password")
    token = secrets.token_hex(24)
    conn.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", (token, row["id"], now_iso()))
    conn.commit()
    conn.close()
    return {"token": token, "user": user_public(row)}


@app.post("/api/logout")
def logout(authorization: Optional[str] = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization[7:].strip()
        conn = get_db()
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
        conn.commit()
        conn.close()
    return {"ok": True}


@app.get("/api/me")
def me(user=Depends(get_current_user)):
    if not user:
        conn = get_db()
        row = conn.execute("SELECT * FROM users WHERE email = 'user@gm.in'").fetchone()
        conn.close()
        return {"user": user_public(row) if row else None, "guest_preview": True}
    conn = get_db()
    row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    conn.close()
    return {"user": user_public(row), "guest_preview": False}


# ---- Core Emergency Routes ----
@app.get("/api/hospitals")
def list_hospitals(blood_group: str = "B+"):
    conn = get_db()
    rows = conn.execute("SELECT * FROM hospitals").fetchall()
    conn.close()
    ranked = [score_hospital(r, blood_group) for r in rows]
    ranked.sort(key=lambda x: (x["eligible"], x["score"]), reverse=True)
    for i, h in enumerate(ranked):
        h["selected"] = (i == 0 and h["eligible"])
    return {"hospitals": ranked}


@app.post("/api/crash")
def trigger_crash(payload: CrashIn, user=Depends(get_current_user)):
    conn = get_db()
    cur = conn.cursor()

    # Use authenticated user if logged in, else demo victim rahul@gm.in
    if user and user["role"] == "user":
        victim = cur.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    else:
        victim = cur.execute("SELECT * FROM users WHERE email = 'user@gm.in'").fetchone()
    if not victim:
        conn.close()
        raise HTTPException(404, "Victim account not found")

    css_score, severity = compute_css(payload.speed_kmh, payload.gforce, payload.tilt_deg, payload.no_movement)

    # Select best readiness-matched hospital
    hosp_rows = cur.execute("SELECT * FROM hospitals").fetchall()
    ranked = [score_hospital(h, victim["blood_group"]) for h in hosp_rows]
    ranked.sort(key=lambda x: (x["eligible"], x["score"]), reverse=True)
    best_hosp = ranked[0]
    nearest = min(ranked, key=lambda x: x["distance_km"])

    # Assign online main responder, backup responder, and doctor
    responders = cur.execute(
        "SELECT * FROM users WHERE role = 'responder' AND is_online = 1 ORDER BY rating DESC"
    ).fetchall()
    main_resp = responders[0] if len(responders) > 0 else None
    backup_resp = responders[1] if len(responders) > 1 else None
    doctor = cur.execute(
        "SELECT * FROM users WHERE role = 'doctor' AND is_online = 1 ORDER BY rating DESC"
    ).fetchone()

    # Escrow lock: Govt Scheme OR ₹300 from GoldenMinute Wallet
    lock_amt = 300
    if victim["coverage_type"] in ("PM-RAHAT", "Ayushman Bharat"):
        payment_source = f"Govt Scheme ({victim['coverage_type']})"
    elif victim["wallet_balance"] >= lock_amt:
        payment_source = "GoldenMinute Wallet"
        cur.execute("UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?", (lock_amt, victim["id"]))
    else:
        payment_source = "Emergency Credit (Govt/CSR Fallback)"

    count = cur.execute("SELECT COUNT(*) FROM cases").fetchone()[0] + 101
    case_code = f"GM-{count}"
    victim_code = f"{secrets.randbelow(9000) + 1000}"
    relay_packet = f"GM SOS | {payload.lat:.4f},{payload.lng:.4f} | CSS:{css_score} {severity} | {victim['blood_group']} | {int(payload.speed_kmh)}km/h | CODE:{victim_code}"

    ts = now_iso()
    cur.execute(
        """INSERT INTO cases
           (case_code, victim_id, victim_name, blood_group, coverage_type, lat, lng,
            speed_kmh, gforce, tilt_deg, no_movement, css_score, severity, status,
            payment_source, locked_amount, main_responder_id, backup_responder_id,
            doctor_id, hospital_id, victim_code, offline_mode, relay_packet, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Dispatched', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            case_code, victim["id"], victim["name"], victim["blood_group"], victim["coverage_type"],
            payload.lat, payload.lng, payload.speed_kmh, payload.gforce, payload.tilt_deg,
            1 if payload.no_movement else 0, css_score, severity, payment_source, lock_amt,
            main_resp["id"] if main_resp else None,
            backup_resp["id"] if backup_resp else None,
            doctor["id"] if doctor else None,
            best_hosp["id"],
            victim_code,
            1 if payload.offline_mode else 0,
            relay_packet,
            ts, ts,
        ),
    )
    case_id = cur.lastrowid

    # Record escrow lock transaction
    if payment_source == "GoldenMinute Wallet":
        cur.execute(
            "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, ?, 'ESCROW_LOCK', ?, ?, ?)",
            (victim["id"], case_id, -lock_amt, f"Escrow locked for {case_code} pending arrival proof", ts),
        )
    else:
        cur.execute(
            "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, ?, 'GOVT_GUARANTEE', ?, ?, ?)",
            (victim["id"], case_id, lock_amt, f"{payment_source} locked for {case_code}", ts),
        )

    # Rich chronological logs
    if payload.offline_mode:
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'BLE RELAY', ?, ?)",
                    (case_id, f"Offline SOS broadcast relayed via passing vehicle node: {relay_packet}", ts))
    cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'SENSOR AI', ?, ?)",
                (case_id, f"{case_code} confirmed: {int(payload.speed_kmh)}→0 km/h, {payload.gforce}G, tilt {int(payload.tilt_deg)}°. CSS {css_score}/100 ({severity}).", ts))
    if nearest["id"] != best_hosp["id"]:
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'HOSPITAL AI', ?, ?)",
                    (case_id, f"Nearest hospital {nearest['name']} ({nearest['distance_km']} km, score {nearest['score']}) rejected — {nearest['reason']}. Selected {best_hosp['name']} ({best_hosp['distance_km']} km, score {best_hosp['score']}).", ts))
    if main_resp:
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'DISPATCH', ?, ?)",
                    (case_id, f"₹{lock_amt} escrow locked. Main: {main_resp['name']} | Backup (₹100 standby): {backup_resp['name'] if backup_resp else 'N/A'} | Triage: {doctor['name'] if doctor else 'N/A'}.", ts))

    conn.commit()
    conn.close()
    return {"ok": True, "case_id": case_id, "case_code": case_code, "css_score": css_score, "severity": severity, "hospital": best_hosp["name"], "victim_code": victim_code}


@app.post("/api/case/{case_id}/action")
def case_action(case_id: int, payload: CaseActionIn):
    conn = get_db()
    cur = conn.cursor()
    case = cur.execute("SELECT * FROM cases WHERE id = ?", (case_id,)).fetchone()
    if not case:
        conn.close()
        raise HTTPException(404, "Case not found")
    ts = now_iso()

    if payload.action == "accept":
        cur.execute("UPDATE cases SET status = 'Responder En Route', updated_at = ? WHERE id = ?", (ts, case_id))
        resp = cur.execute("SELECT name FROM users WHERE id = ?", (case["main_responder_id"],)).fetchone()
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'RESPONDER', ?, ?)",
                    (case_id, f"{resp['name'] if resp else 'Responder'} accepted {case['case_code']} and is en route. Live tracking active.", ts))

    elif payload.action == "activate_backup":
        # Parallel backup instantly promoted to Main Responder!
        old_main = case["main_responder_id"]
        new_main = case["backup_responder_id"]
        if not new_main:
            conn.close()
            raise HTTPException(400, "No backup responder assigned")
        cur.execute(
            "UPDATE cases SET main_responder_id = ?, backup_responder_id = ?, status = 'Backup Activated', updated_at = ? WHERE id = ?",
            (new_main, old_main, ts, case_id),
        )
        nm = cur.execute("SELECT name FROM users WHERE id = ?", (new_main,)).fetchone()
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'BACKUP AI', ?, ?)",
                    (case_id, f"Main responder stalled/escalated. Backup {nm['name']} auto-promoted to MAIN with ₹{case['locked_amount']} escrow payout.", ts))

    elif payload.action == "reach_spot":
        code_ok = (payload.victim_code.strip() == case["victim_code"])
        if not code_ok:
            conn.close()
            raise HTTPException(400, f"Victim verification code mismatch. Expected {case['victim_code']} (shown on Victim/Case card for demo).")
        if case["status"] in ("Responder Reached", "Reached Hospital"):
            conn.close()
            return {"ok": True, "already_released": True}
        photo_name = payload.proof_photo_name.strip() or "spot_proof.jpg"
        cur.execute(
            """UPDATE cases
               SET status = 'Responder Reached', proof_gps_ok = ?, proof_photo_name = ?, proof_code_ok = 1, updated_at = ?
               WHERE id = ?""",
            (1 if payload.proof_gps_ok else 0, photo_name, ts, case_id),
        )
        # Release ₹300 escrow to main responder!
        if case["main_responder_id"]:
            cur.execute("UPDATE users SET earning_balance = earning_balance + ? WHERE id = ?",
                        (case["locked_amount"], case["main_responder_id"]))
            resp = cur.execute("SELECT name FROM users WHERE id = ?", (case["main_responder_id"],)).fetchone()
            cur.execute(
                "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, ?, 'PAYOUT_RELEASE', ?, ?, ?)",
                (case["main_responder_id"], case_id, case["locked_amount"], f"Escrow released for {case['case_code']} after 3-point proof ({photo_name})", ts),
            )
            cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'ESCROW', ?, ?)",
                        (case_id, f"3-point proof verified (GPS ✓ Photo ✓ Code ✓). ₹{case['locked_amount']} released to {resp['name']}.", ts))

    elif payload.action == "complete":
        cur.execute("UPDATE cases SET status = 'Reached Hospital', updated_at = ? WHERE id = ?", (ts, case_id))
        hosp = cur.execute("SELECT name FROM hospitals WHERE id = ?", (case["hospital_id"],)).fetchone()
        # Award video triage fee to doctor if assigned
        if case["doctor_id"] and case["status"] != "Reached Hospital":
            cur.execute("UPDATE users SET earning_balance = earning_balance + 400 WHERE id = ?", (case["doctor_id"],))
            cur.execute(
                "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, ?, 'TRIAGE_PAYOUT', 400, ?, ?)",
                (case["doctor_id"], case_id, f"Video triage fee for {case['case_code']}", ts),
            )
        cur.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (?, 'HOSPITAL', ?, ?)",
                    (case_id, f"{case['case_code']} completed — patient handed directly to {hosp['name'] if hosp else 'selected hospital'} trauma team. Zero transfer delay.", ts))
    else:
        conn.close()
        raise HTTPException(400, f"Unknown action: {payload.action}")

    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/wallet/recharge")
def wallet_recharge(payload: RechargeIn, user=Depends(get_current_user)):
    if payload.amount <= 0 or payload.amount > 50000:
        raise HTTPException(400, "Invalid recharge amount")
    conn = get_db()
    target = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone() if user else conn.execute("SELECT * FROM users WHERE email='user@gm.in'").fetchone()
    ts = now_iso()
    conn.execute("UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?", (payload.amount, target["id"]))
    conn.execute(
        "INSERT INTO transactions (user_id, case_id, tx_type, amount, note, created_at) VALUES (?, NULL, 'RECHARGE', ?, 'Safety Wallet Top-Up', ?)",
        (target["id"], payload.amount, ts),
    )
    conn.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'WALLET', ?, ?)",
                 (f"{target['name']} recharged ₹{payload.amount}.", ts))
    new_bal = conn.execute("SELECT wallet_balance FROM users WHERE id = ?", (target["id"],)).fetchone()[0]
    conn.commit()
    conn.close()
    return {"ok": True, "wallet_balance": new_bal}


@app.post("/api/coverage")
def update_coverage(payload: CoverageIn, user=Depends(get_current_user)):
    if payload.coverage_type not in ("Wallet", "PM-RAHAT", "Ayushman Bharat"):
        raise HTTPException(400, "Invalid coverage type")
    conn = get_db()
    target = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone() if user else conn.execute("SELECT * FROM users WHERE email='user@gm.in'").fetchone()
    conn.execute(
        "UPDATE users SET coverage_type = ?, blood_group = ? WHERE id = ?",
        (payload.coverage_type, payload.blood_group, target["id"]),
    )
    conn.execute("INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'PROFILE', ?, ?)",
                 (f"{target['name']} updated coverage to {payload.coverage_type} (Blood: {payload.blood_group}).", now_iso()))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/battery-alert")
def battery_alert(payload: BatteryAlertIn, user=Depends(get_current_user)):
    conn = get_db()
    target = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone() if user else conn.execute("SELECT * FROM users WHERE email='user@gm.in'").fetchone()
    ts = now_iso()
    conn.execute(
        "INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'BATTERY GUARD', ?, ?)",
        (f"LAST-GASP ALERT: {target['name']} at {payload.battery_pct}% battery | Last GPS: {payload.lat:.4f}, {payload.lng:.4f} | Speed: {int(payload.speed_kmh)} km/h.", ts),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "message": "Last-gasp location packet transmitted to family & control room."}


@app.post("/api/responder/toggle")
def toggle_duty(payload: DutyToggleIn, user=Depends(get_current_user)):
    conn = get_db()
    if not user:
        conn.close()
        raise HTTPException(401, "Sign in required")
    conn.execute("UPDATE users SET is_online = ? WHERE id = ?", (1 if payload.is_online else 0, user["id"]))
    conn.execute(
        "INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'DUTY', ?, ?)",
        (f"{user['name']} switched status to {'ONLINE' if payload.is_online else 'OFFLINE'}.", now_iso()),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "is_online": payload.is_online}


@app.post("/api/admin/hospital/{hosp_id}")
def admin_update_hospital(hosp_id: int, payload: HospitalUpdateIn, user=Depends(get_current_user)):
    conn = get_db()
    h = conn.execute("SELECT * FROM hospitals WHERE id = ?", (hosp_id,)).fetchone()
    if not h:
        conn.close()
        raise HTTPException(404, "Hospital not found")
    conn.execute(
        "UPDATE hospitals SET icu_beds = ?, blood_available = ?, trauma_surgeon = ? WHERE id = ?",
        (max(0, payload.icu_beds), 1 if payload.blood_available else 0, 1 if payload.trauma_surgeon else 0, hosp_id),
    )
    conn.execute(
        "INSERT INTO logs (case_id, actor, message, created_at) VALUES (NULL, 'HOSPITAL', ?, ?)",
        (f"Updated {h['name']}: {payload.icu_beds} ICU beds, Blood {'Yes' if payload.blood_available else 'No'}, Surgeon {'On Duty' if payload.trauma_surgeon else 'Off'}.", now_iso()),
    )
    conn.commit()
    conn.close()
    return {"ok": True}


@app.get("/api/state")
def get_state(user=Depends(get_current_user)):
    conn = get_db()
    active_user = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone() if user else conn.execute("SELECT * FROM users WHERE email='user@gm.in'").fetchone()

    users_rows = conn.execute("SELECT * FROM users ORDER BY role, id").fetchall()
    users_map = {r["id"]: user_public(r) for r in users_rows}

    hosp_rows = conn.execute("SELECT * FROM hospitals").fetchall()
    bg = active_user["blood_group"] if active_user else "B+"
    hospitals = [score_hospital(h, bg) for h in hosp_rows]
    hospitals.sort(key=lambda x: (x["eligible"], x["score"]), reverse=True)
    for i, h in enumerate(hospitals):
        h["selected"] = (i == 0 and h["eligible"])

    case_rows = conn.execute("SELECT * FROM cases ORDER BY id DESC LIMIT 20").fetchall()
    cases = []
    for c in case_rows:
        d = dict(c)
        d["main_responder"] = users_map.get(c["main_responder_id"])
        d["backup_responder"] = users_map.get(c["backup_responder_id"])
        d["doctor"] = users_map.get(c["doctor_id"])
        d["hospital"] = next((h for h in hospitals if h["id"] == c["hospital_id"]), None)
        cases.append(d)

    tx_rows = conn.execute(
        """SELECT t.*, u.name AS user_name FROM transactions t
           JOIN users u ON u.id = t.user_id
           ORDER BY t.id DESC LIMIT 40"""
    ).fetchall()
    log_rows = conn.execute("SELECT * FROM logs ORDER BY id DESC LIMIT 40").fetchall()
    conn.close()

    return {
        "user": user_public(active_user) if active_user else None,
        "authenticated": bool(user),
        "users": [user_public(r) for r in users_rows],
        "responders": [user_public(r) for r in users_rows if r["role"] in ("responder", "doctor")],
        "hospitals": hospitals,
        "cases": cases,
        "transactions": [dict(r) for r in tx_rows],
        "logs": [dict(r) for r in log_rows],
    }


@app.middleware("http")
async def no_cache_static(request, call_next):
    resp = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return resp


@app.get("/")
def serve_root():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

if __name__ == "__main__":
    import uvicorn
    print("\n  GoldenMinute AI server running at http://localhost:8000\n")
    uvicorn.run(app, host="127.0.0.1", port=8000)
