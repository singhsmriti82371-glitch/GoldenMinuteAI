(() => {
  const $ = (id) => document.getElementById(id);

  // Separate Role Portals & Navigation
  const PORTALS = {
    user: {
      label: "Patient / Rider Portal",
      defaultPage: "p-overview",
      items: [
        { id: "p-overview", label: "Overview", icon: "grid", sub: "Protection status, live map, and active emergency response." },
        { id: "p-safety", label: "Safety & Sensors", icon: "shield", sub: "Live motion sensing, GPS coordinates, and medical profile." },
        { id: "p-wallet", label: "Safety Wallet", icon: "wallet", sub: "Prepaid balance, escrow hold, and coverage history." },
      ],
    },
    medical: {
      label: "Doctor & Responder Portal",
      defaultPage: "m-dispatch",
      items: [
        { id: "m-dispatch", label: "Dispatch Queue", icon: "clock", sub: "Active escrow-locked cases, backup escalation, and arrival proof." },
        { id: "m-triage", label: "Video Triage", icon: "pulse", sub: "Live medical guidance channel and voice first-aid protocols." },
        { id: "m-earnings", label: "Earnings & Payouts", icon: "wallet", sub: "Verified settlements and service fee schedule." },
      ],
    },
    admin: {
      label: "Admin Command Center",
      defaultPage: "a-command",
      items: [
        { id: "a-command", label: "Command Center", icon: "grid", sub: "City-wide live dispatch map, readiness metrics, and activity feed." },
        { id: "a-incidents", label: "Incidents", icon: "clock", sub: "Manage active cases, parallel backup promotion, and handovers." },
        { id: "a-hospitals", label: "Hospitals", icon: "plus", sub: "Live ICU capacity, blood stock, and trauma surgeon controls." },
        { id: "a-network", label: "Medical Network", icon: "users", sub: "Verified responders, trauma doctors, and platform ledger." },
      ],
    },
  };

  const ICONS = {
    grid: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
    shield: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
    clock: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l2.5 2.5"/></svg>`,
    pulse: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
    plus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>`,
    users: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>`,
    wallet: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M16 12h2"/></svg>`,
  };

  let token = localStorage.getItem("gm_token") || "";
  let state = null;
  let currentPortal = null; // 'user' | 'medical' | 'admin'
  let currentPage = null;
  let selectedGatePortal = "user";
  let countdownTimer = null;
  let countdownVal = 10;
  let pendingOffline = false;
  let liveCoords = { lat: 21.2514, lng: 81.6296 };
  let gSamples = Array(90).fill(1.0);
  let spikeTicks = 0;
  let mapZoom = 1.0;
  let triageActive = false;

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => t.classList.add("hidden"), 3400);
  }

  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Error (${res.status})`);
    return data;
  }

  function portalForRole(role) {
    if (role === "admin") return "admin";
    if (role === "doctor" || role === "responder") return "medical";
    return "user";
  }

  // ========== 100% OFFLINE INTERACTIVE RAIPUR VECTOR MAP ==========
  function project(lat, lng) {
    // Center around Raipur (21.2514, 81.6296) -> SVG 900x520
    const cx = 450, cy = 260;
    const scaleLng = 5200 * mapZoom;
    const scaleLat = 7600 * mapZoom;
    return [
      cx + (lng - 81.6296) * scaleLng,
      cy - (lat - 21.2514) * scaleLat,
    ];
  }

  function mountMapTo(pageId) {
    const wrap = $("shared-map-wrap");
    const slotName = { "p-overview": "patient", "m-dispatch": "medical", "a-command": "admin" }[pageId];
    if (!slotName) {
      wrap.classList.add("hidden");
      return;
    }
    const slot = document.querySelector(`.map-slot[data-map-slot="${slotName}"]`);
    if (slot) {
      slot.appendChild(wrap);
      wrap.classList.remove("hidden");
      renderVectorMap();
    }
  }

  function renderVectorMap() {
    const svg = $("live-vector-map");
    if (!svg || !state) return;

    const [cx, cy] = project(21.2514, 81.6296);
    const activeCase = state.cases.find((c) => c.status !== "Reached Hospital") || state.cases[0];

    // Grid & stylized Raipur highway corridors (zero external tiles needed!)
    let out = `
      <defs>
        <radialGradient id="mapBg" cx="50%" cy="48%" r="70%">
          <stop offset="0%" stop-color="#0d1b31"/>
          <stop offset="100%" stop-color="#060c17"/>
        </radialGradient>
        <filter id="glowBlue" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <rect x="0" y="0" width="900" height="520" fill="url(#mapBg)"/>
    `;

    // Subtle city blocks grid
    for (let x = 0; x <= 900; x += 60) out += `<line x1="${x}" y1="0" x2="${x}" y2="520" stroke="#132238" stroke-width="1"/>`;
    for (let y = 0; y <= 520; y += 60) out += `<line x1="0" y1="${y}" x2="900" y2="${y}" stroke="#132238" stroke-width="1"/>`;

    // Stylized parks / lakes
    const [lk1x, lk1y] = project(21.236, 81.648);
    const [lk2x, lk2y] = project(21.268, 81.608);
    out += `<ellipse cx="${lk1x}" cy="${lk1y}" rx="${44 * mapZoom}" ry="${26 * mapZoom}" fill="#0a223d" opacity="0.7"/>`;
    out += `<ellipse cx="${lk2x}" cy="${lk2y}" rx="${52 * mapZoom}" ry="${28 * mapZoom}" fill="#0b2434" opacity="0.55"/>`;

    // Major Raipur arterial roads (NH-53 GE Road, Ring Road, Jail Road)
    const roadPaths = [
      [[21.258, 81.555], [21.256, 81.585], [21.251, 81.629], [21.249, 81.665], [21.247, 81.700]], // GE Road / NH-53
      [[21.285, 81.655], [21.265, 81.662], [21.235, 81.664], [21.210, 81.655]],                  // Ring Road East
      [[21.285, 81.615], [21.253, 81.644], [21.224, 81.662]],                                    // Jail Road / Pachpedi
      [[21.282, 81.590], [21.251, 81.629], [21.220, 81.612]],                                    // North-South Connector
    ];
    roadPaths.forEach((pts, idx) => {
      const d = pts.map((p, i) => {
        const [px, py] = project(p[0], p[1]);
        return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
      }).join(" ");
      out += `<path d="${d}" fill="none" stroke="${idx === 0 ? "#1f3a60" : "#182b47"}" stroke-width="${idx === 0 ? 7 : 4}" stroke-linecap="round"/>`;
      if (idx === 0) out += `<path d="${d}" fill="none" stroke="#2a4c7a" stroke-width="1.2" stroke-dasharray="10 10"/>`;
    });

    // Subtle distance rings around crash / center
    [85, 165, 250].forEach((r) => {
      out += `<circle cx="${cx}" cy="${cy}" r="${r * mapZoom}" fill="none" stroke="#2563eb" stroke-opacity="0.14" stroke-dasharray="4 6"/>`;
    });

    // Neighborhood labels
    const labels = [
      ["TATIBANDH", 21.262, 81.580], ["CIVIL LINES", 21.240, 81.638],
      ["MOWA", 21.281, 81.666], ["PACHPEDI NAKA", 21.219, 81.664],
      ["NH-53 CORRIDOR", 21.245, 81.597],
    ];
    labels.forEach(([txt, lt, lg]) => {
      const [lx, ly] = project(lt, lg);
      out += `<text x="${lx}" y="${ly}" fill="#3f587d" font-size="10" font-weight="700" letter-spacing="1.4" text-anchor="middle">${txt}</text>`;
    });

    // Active routes (Hospital + Responder)
    if (activeCase) {
      const [vx, vy] = project(activeCase.lat, activeCase.lng);
      if (activeCase.hospital) {
        const [hx, hy] = project(activeCase.hospital.lat, activeCase.hospital.lng);
        out += `<line x1="${vx}" y1="${vy}" x2="${hx}" y2="${hy}" stroke="#4d9bff" stroke-width="3.5" stroke-dasharray="8 6" class="route-anim" filter="url(#glowBlue)"/>`;
      }
      if (activeCase.main_responder) {
        const [rx, ry] = project(activeCase.main_responder.lat, activeCase.main_responder.lng);
        out += `<line x1="${rx}" y1="${ry}" x2="${vx}" y2="${vy}" stroke="#f59e0b" stroke-width="3" stroke-dasharray="6 5" class="route-anim"/>`;
      }
    }

    // Hospitals
    state.hospitals.forEach((h) => {
      const [x, y] = project(h.lat, h.lng);
      const col = h.selected ? "#4d9bff" : (h.eligible ? "#22c55e" : "#64748b");
      const sz = h.selected ? 11 : 8;
      if (h.selected) out += `<circle cx="${x}" cy="${y}" r="22" fill="#2f81f7" opacity="0.22"/>`;
      out += `<g class="map-pin" data-kind="hosp" data-id="${h.id}" style="cursor:pointer;">
        <circle cx="${x}" cy="${y}" r="${sz}" fill="${col}" stroke="#060c17" stroke-width="2.5"/>
        <text x="${x}" y="${y + 3.5}" fill="#060c17" font-size="10" font-weight="800" text-anchor="middle">H</text>
        <rect x="${x - 48}" y="${y - 31}" width="96" height="17" rx="5" fill="#071020" stroke="${col}" stroke-opacity="0.65" stroke-width="1"/>
        <text x="${x}" y="${y - 19}" fill="#e6f0ff" font-size="9.5" font-weight="700" text-anchor="middle">${h.name.split(" ")[0]} · ${h.score}</text>
      </g>`;
    });

    // Responders & Doctors
    state.responders.forEach((r) => {
      if (!r.is_online) return;
      const [x, y] = project(r.lat, r.lng);
      const col = r.role === "doctor" ? "#38bdf8" : "#f59e0b";
      out += `<g class="map-pin" data-kind="resp" data-id="${r.id}" style="cursor:pointer;">
        <circle cx="${x}" cy="${y}" r="8" fill="${col}" stroke="#060c17" stroke-width="2"/>
        <text x="${x + 12}" y="${y + 3}" fill="${col}" font-size="9.5" font-weight="700">${r.name.split(" ")[0]}</text>
      </g>`;
    });

    // Crash beacon or protected rider marker
    if (activeCase) {
      const [vx, vy] = project(activeCase.lat, activeCase.lng);
      out += `<g class="map-pin" data-kind="case" data-id="${activeCase.id}" style="cursor:pointer;">
        <circle cx="${vx}" cy="${vy}" r="10" fill="none" stroke="#ef4444" stroke-width="2.5" class="radar-ring"/>
        <circle cx="${vx}" cy="${vy}" r="10" fill="#ef4444" stroke="#ffffff" stroke-width="2.5"/>
        <rect x="${vx - 38}" y="${vy + 15}" width="76" height="18" rx="5" fill="#3a1216" stroke="#ef4444" stroke-width="1"/>
        <text x="${vx}" y="${vy + 27}" fill="#fecaca" font-size="9.5" font-weight="800" text-anchor="middle">${activeCase.case_code}</text>
      </g>`;
    } else {
      out += `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="#22c55e" stroke-width="2" class="radar-ring"/>
              <circle cx="${cx}" cy="${cy}" r="7" fill="#22c55e" stroke="#ffffff" stroke-width="2"/>
              <text x="${cx}" y="${cy + 23}" fill="#86efac" font-size="9.5" font-weight="700" text-anchor="middle">Protected</text>`;
    }

    svg.innerHTML = out;
  }

  // Click popups on vector map pins
  $("live-vector-map").addEventListener("click", (e) => {
    const pin = e.target.closest(".map-pin");
    const pop = $("map-popup");
    if (!pin || !state) { pop.classList.add("hidden"); return; }
    const kind = pin.dataset.kind;
    const id = Number(pin.dataset.id);
    if (kind === "hosp") {
      const h = state.hospitals.find((x) => x.id === id);
      if (!h) return;
      pop.innerHTML = `<button class="mp-close">&times;</button>
        <strong>${h.name} (${h.selected ? "SELECTED" : h.eligible ? "Eligible" : "Rejected"})</strong>
        <div>${h.area} · ${h.distance_km} km · Score <b>${h.score}/100</b></div>
        <div style="color:#8fa3c2;margin-top:3px;">ICU Beds: ${h.icu_beds} · Blood: ${h.blood_groups} · Surgeon: ${h.trauma_surgeon ? "On Duty" : "Off"}</div>`;
    } else if (kind === "resp") {
      const r = state.responders.find((x) => x.id === id);
      if (!r) return;
      pop.innerHTML = `<button class="mp-close">&times;</button>
        <strong>${r.name} · ${r.role.toUpperCase()}</strong>
        <div>${r.credential}</div>
        <div style="color:#22c55e;margin-top:3px;">Rating ${r.rating} ★ · Earnings ₹${r.earning_balance}</div>`;
    } else if (kind === "case") {
      const c = state.cases.find((x) => x.id === id);
      if (!c) return;
      pop.innerHTML = `<button class="mp-close">&times;</button>
        <strong>${c.case_code} — ${c.severity} (CSS ${c.css_score}/100)</strong>
        <div>Patient: ${c.victim_name} (${c.blood_group}) · Status: ${c.status}</div>
        <div style="color:#5ca2ff;margin-top:3px;">Hospital: ${c.hospital ? c.hospital.name : "—"} · Escrow: ₹${c.locked_amount}</div>`;
    }
    pop.classList.remove("hidden");
    pop.querySelector(".mp-close").onclick = () => pop.classList.add("hidden");
  });

  // Zoom controls delegation
  document.addEventListener("click", (e) => {
    const zb = e.target.closest("[data-zoom]");
    if (!zb) return;
    const z = Number(zb.dataset.zoom);
    if (z === 0) mapZoom = 1.0;
    else mapZoom = Math.max(0.75, Math.min(2.1, mapZoom + z * 0.25));
    renderVectorMap();
  });

  // ========== NAVIGATION & PORTAL SWITCHING ==========
  function buildSidebar(portalKey) {
    const cfg = PORTALS[portalKey];
    $("sidebar-portal-label").textContent = cfg.label;
    $("sidebar-nav").innerHTML = cfg.items.map((it) => `
      <button class="nav-item" data-page="${it.id}">
        ${ICONS[it.icon]}
        <span>${it.label}</span>
        ${it.id === "m-dispatch" || it.id === "a-incidents" ? `<span class="nav-badge hidden" id="badge-${it.id}">0</span>` : ""}
      </button>
    `).join("");
    $("sidebar-nav").querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchPage(b.dataset.page)));
  }

  function renderTopActions() {
    const box = $("topbar-actions");
    if (currentPortal === "user") {
      box.innerHTML = `<div class="status-pill"><span class="dot live"></span> Protection Active</div>
        <button class="btn btn-danger btn-sm" id="top-sos-btn">Crash Alert</button>`;
      $("top-sos-btn").onclick = () => startCrashFlow(false);
    } else if (currentPortal === "medical") {
      const online = state && state.user ? state.user.is_online : true;
      box.innerHTML = `<button class="btn ${online ? "btn-safe" : "btn-outline"} btn-sm" id="duty-toggle-btn">${online ? "● On Duty (Online)" : "Go On Duty"}</button>`;
      $("duty-toggle-btn").onclick = async () => {
        try {
          await api("/api/responder/toggle", { method: "POST", body: JSON.stringify({ is_online: !online }) });
          showToast(!online ? "You are now online and receiving emergencies." : "Duty paused — you are offline.");
          refresh();
        } catch (err) { showToast(err.message); }
      };
    } else {
      box.innerHTML = `<div class="status-pill"><span class="dot live"></span> Network Healthy</div>
        <button class="btn btn-primary btn-sm" id="admin-sim-btn">Test Incident</button>`;
      $("admin-sim-btn").onclick = () => startCrashFlow(false);
    }
  }

  function switchPage(pageId) {
    currentPage = pageId;
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${pageId}`));
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.page === pageId));
    const item = PORTALS[currentPortal].items.find((x) => x.id === pageId);
    if (item) {
      $("page-title").textContent = item.label;
      $("page-subtitle").textContent = item.sub;
    }
    mountMapTo(pageId);
  }

  function enterApp(userObj) {
    currentPortal = portalForRole(userObj.role);
    $("portal-gate").classList.add("hidden");
    $("app-shell").classList.remove("hidden");
    buildSidebar(currentPortal);
    renderTopActions();
    switchPage(PORTALS[currentPortal].defaultPage);
    renderState();
  }

  // ========== CASE CARD BUILDER ==========
  function buildCaseCard(c, roleMode) {
    const sevChip = c.severity === "RED" ? "red" : (c.severity === "YELLOW" ? "amber" : "ok");
    const isDone = c.status === "Reached Hospital";
    const isReached = c.status === "Responder Reached" || isDone;
    return `
      <div class="case-card ${isDone ? "done" : ""}">
        <div class="case-top">
          <div class="case-title">
            <span>${c.case_code}</span>
            <span class="chip ${sevChip}">CSS ${c.css_score} · ${c.severity}</span>
            <span class="chip blue">${c.status}</span>
            ${c.offline_mode ? `<span class="chip amber">Offline Relay</span>` : ""}
          </div>
          ${roleMode === "patient" || roleMode === "admin" ? `<span class="otp-pill">Safety PIN: ${c.victim_code}</span>` : ""}
        </div>
        <div class="case-grid">
          <div class="case-cell"><small>Patient · Blood</small><strong>${c.victim_name} (${c.blood_group})</strong></div>
          <div class="case-cell"><small>Main Responder</small><strong>${c.main_responder ? c.main_responder.name : "Assigning..."}</strong></div>
          <div class="case-cell"><small>Standby Backup</small><strong>${c.backup_responder ? c.backup_responder.name : "—"}</strong></div>
          <div class="case-cell"><small>Destination Hospital</small><strong>${c.hospital ? `${c.hospital.name} (${c.hospital.score}/100)` : "—"}</strong></div>
        </div>
        <div style="font-size:12px;color:#8fa3c2;margin-bottom:12px;">
          Escrow: <strong style="color:#5ca2ff;">₹${c.locked_amount}</strong> (${c.payment_source})
        </div>
        ${roleMode !== "patient" ? `
          <div class="btn-row">
            ${(c.status === "Dispatched" || c.status === "Backup Activated") ? `<button class="btn btn-primary btn-sm case-act-btn" data-id="${c.id}" data-act="accept">Accept Dispatch</button>` : ""}
            ${!isReached ? `<button class="btn btn-outline btn-sm case-act-btn" data-id="${c.id}" data-act="activate_backup">Escalate to Backup</button>` : ""}
            ${!isReached ? `<button class="btn btn-safe btn-sm open-proof-btn" data-id="${c.id}">Verify Arrival &amp; Release ₹${c.locked_amount}</button>` : ""}
            ${c.status === "Responder Reached" ? `<button class="btn btn-primary btn-sm case-act-btn" data-id="${c.id}" data-act="complete">Complete Hospital Handover</button>` : ""}
          </div>
        ` : `<div style="font-size:12px;color:#86efac;">Share your <b>Safety PIN (${c.victim_code})</b> only when the responder reaches you.</div>`}
      </div>
    `;
  }

  // ========== RENDER STATE ==========
  function renderState() {
    if (!state || !state.user || !currentPortal) return;
    const u = state.user;
    const activeCases = state.cases.filter((c) => c.status !== "Reached Hospital");
    const selHosp = state.hospitals.find((h) => h.selected) || state.hospitals[0];

    $("sidebar-user-name").textContent = u.name;
    $("sidebar-user-role").textContent = u.credential;
    $("user-avatar").textContent = u.name.split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();

    // Update badge counts
    ["badge-m-dispatch", "badge-a-incidents"].forEach((bid) => {
      const el = $(bid);
      if (!el) return;
      el.textContent = activeCases.length;
      el.classList.toggle("hidden", activeCases.length === 0);
    });

    // Shared Tx tables
    const txHtml = state.transactions.map((tx) => `
      <tr>
        <td class="mono" style="font-size:11.5px;color:#8fa3c2;">${tx.created_at}</td>
        <td>${tx.user_name}</td>
        <td><span class="chip ${tx.tx_type === "ESCROW_LOCK" ? "amber" : "ok"}">${tx.tx_type.replace("_", " ")}</span></td>
        <td class="mono" style="color:${tx.amount < 0 ? "#f59e0b" : "#22c55e"};">${tx.amount < 0 ? `-₹${Math.abs(tx.amount)}` : `+₹${tx.amount}`}</td>
        <td>${tx.note}</td>
      </tr>
    `).join("") || `<tr><td colspan="5" style="text-align:center;color:#8fa3c2;">No transactions yet.</td></tr>`;
    document.querySelectorAll(".tx-tbody").forEach((tb) => { tb.innerHTML = txHtml; });

    // Patient fields
    $("p-kpi-wallet").textContent = `₹${u.wallet_balance.toLocaleString("en-IN")}`;
    $("w-balance").textContent = `₹${u.wallet_balance.toLocaleString("en-IN")}`;
    $("p-kpi-cov").textContent = u.coverage_type;
    $("w-cov-label").textContent = `${u.coverage_type} Active`;
    $("p-kpi-blood").textContent = u.blood_group;
    $("p-kpi-resp").textContent = state.responders.filter((r) => r.is_online).length;
    if (selHosp) {
      $("p-kpi-hosp").textContent = selHosp.name.split(" ").slice(0, 2).join(" ");
      $("p-kpi-hosp-sub").textContent = `${selHosp.distance_km} km · ${selHosp.icu_beds} ICU beds ready`;
    }
    $("prof-name").value = u.name;
    $("prof-blood").value = u.blood_group;
    $("prof-coverage").value = u.coverage_type;
    if (state.cases[0] && state.cases[0].relay_packet) $("last-packet").textContent = state.cases[0].relay_packet;

    if (activeCases.length > 0) {
      $("p-active-chip").textContent = activeCases[0].status;
      $("p-active-chip").className = "chip red";
      $("p-active-box").innerHTML = buildCaseCard(activeCases[0], "patient");
      $("p-hero-title").textContent = `Emergency ${activeCases[0].case_code} is active`;
      $("p-hero-sub").textContent = `${activeCases[0].main_responder ? activeCases[0].main_responder.name : "Responder"} dispatched · Routing to ${activeCases[0].hospital ? activeCases[0].hospital.name : "hospital"}.`;
    } else {
      $("p-active-chip").textContent = "Standby";
      $("p-active-chip").className = "chip ok";
      $("p-active-box").innerHTML = `<div class="empty-state">No active emergency. Your location monitoring and ₹300 escrow dispatch are standing by 24/7.</div>`;
      $("p-hero-title").textContent = "You are protected on every ride.";
      $("p-hero-sub").textContent = "Automatic impact sensing, offline SMS fallback, and ₹300 escrow dispatch ready.";
    }

    // Medical portal
    $("m-duty-val").textContent = u.is_online ? "ONLINE" : "OFFLINE";
    $("m-duty-val").className = `kpi-value ${u.is_online ? "ok" : ""}`;
    $("m-earn-val").textContent = `₹${(u.earning_balance || 0).toLocaleString("en-IN")}`;
    $("m-rating-val").textContent = `${u.rating.toFixed(1)} ★`;
    $("m-cases-val").textContent = activeCases.length;
    $("m-cases-list").innerHTML = state.cases.length
      ? state.cases.map((c) => buildCaseCard(c, "medical")).join("")
      : `<div class="empty-state">No active emergencies in your radius right now.</div>`;

    if (activeCases[0]) {
      $("triage-patient-title").textContent = `${activeCases[0].victim_name} · ${activeCases[0].case_code} (${activeCases[0].severity})`;
      $("triage-patient-meta").textContent = `Blood Group ${activeCases[0].blood_group} · CSS ${activeCases[0].css_score}/100 · Responder: ${activeCases[0].main_responder ? activeCases[0].main_responder.name : "Pending"}`;
    }

    // Admin portal
    const icuTotal = state.hospitals.reduce((acc, h) => acc + h.icu_beds, 0);
    const totalEarn = state.responders.reduce((acc, r) => acc + r.earning_balance, 0);
    $("a-kpi-active").textContent = activeCases.length;
    $("a-kpi-total").textContent = `${state.cases.length} incidents logged`;
    $("a-kpi-resp").textContent = state.responders.filter((r) => r.is_online).length;
    $("a-kpi-icu").textContent = icuTotal;
    $("a-kpi-payout").textContent = `₹${totalEarn.toLocaleString("en-IN")}`;
    if (selHosp) $("a-kpi-hosp-sel").textContent = `Primary: ${selHosp.name}`;

    $("a-logs").innerHTML = state.logs.map((l) => `
      <div class="log-item">
        <div class="log-top"><span class="log-actor">${l.actor}</span><span class="log-time">${l.created_at.slice(11)}</span></div>
        <div>${l.message}</div>
      </div>
    `).join("");

    $("a-cases-list").innerHTML = state.cases.length
      ? state.cases.map((c) => buildCaseCard(c, "admin")).join("")
      : `<div class="empty-state">All corridors clear. No active road incidents.</div>`;

    $("a-hospitals-tbody").innerHTML = state.hospitals.map((h) => `
      <tr>
        <td><strong>${h.name}</strong><div style="font-size:11px;color:#8fa3c2;">${h.area}</div></td>
        <td class="mono">${h.distance_km} km</td>
        <td>
          <div class="inline-ctrl">
            <button class="btn-chip hosp-icu-btn" data-id="${h.id}" data-icu="${Math.max(0, h.icu_beds - 1)}" data-blood="${h.blood_available ? 1 : 0}" data-surg="${h.trauma_surgeon ? 1 : 0}">−</button>
            <strong class="mono" style="min-width:22px;text-align:center;">${h.icu_beds}</strong>
            <button class="btn-chip hosp-icu-btn" data-id="${h.id}" data-icu="${h.icu_beds + 1}" data-blood="${h.blood_available ? 1 : 0}" data-surg="${h.trauma_surgeon ? 1 : 0}">+</button>
          </div>
        </td>
        <td>
          <button class="btn-chip hosp-icu-btn" data-id="${h.id}" data-icu="${h.icu_beds}" data-blood="${h.blood_available ? 0 : 1}" data-surg="${h.trauma_surgeon ? 1 : 0}">
            ${h.blood_available ? `✓ ${h.blood_groups}` : "✕ None"}
          </button>
        </td>
        <td>
          <button class="btn-chip hosp-icu-btn" data-id="${h.id}" data-icu="${h.icu_beds}" data-blood="${h.blood_available ? 1 : 0}" data-surg="${h.trauma_surgeon ? 0 : 1}">
            ${h.trauma_surgeon ? "✓ On Duty" : "✕ Off"}
          </button>
        </td>
        <td class="mono"><strong>${h.score}/100</strong></td>
        <td>${h.selected ? `<span class="chip blue">SELECTED</span>` : (h.eligible ? `<span class="chip ok">Standby</span>` : `<span class="chip red">REJECTED</span>`)}</td>
      </tr>
    `).join("");

    $("a-responders-grid").innerHTML = state.responders.map((r) => `
      <div class="resp-card">
        <div class="resp-top">
          <div><div class="resp-name">${r.name}</div><div class="resp-cred">${r.credential}</div></div>
          <span class="chip ${r.is_online ? "ok" : "amber"}">${r.is_online ? "ONLINE" : "OFFLINE"}</span>
        </div>
        <div class="resp-stats">
          <div class="resp-stat"><small>Rating</small><strong>${r.rating.toFixed(2)} ★</strong></div>
          <div class="resp-stat"><small>Total Earnings</small><strong class="ok mono">₹${r.earning_balance.toLocaleString("en-IN")}</strong></div>
        </div>
      </div>
    `).join("");

    renderTopActions();
    renderVectorMap();
  }

  async function refresh() {
    if (!token) return;
    try {
      state = await api("/api/state");
      renderState();
    } catch (e) {
      console.error(e);
    }
  }

  // ========== WAVEFORM ==========
  function drawWaveform() {
    const cv = $("gforce-canvas");
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);

    let val = 1.0 + (Math.random() - 0.5) * 0.22;
    if (spikeTicks > 0) {
      const wave = [3.4, 8.2, 7.6, 5.1, 2.8, 1.3, 0.9, 1.0];
      val = wave[Math.min(7, 8 - spikeTicks)];
      spikeTicks--;
      $("tel-gforce").textContent = `${val.toFixed(1)} G`;
    }
    gSamples.push(val);
    if (gSamples.length > 90) gSamples.shift();

    ctx.strokeStyle = "rgba(143, 163, 194, 0.12)";
    for (let y = 30; y < h; y += 36) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    const ty = h - (7.0 / 10.0) * (h - 24) - 12;
    ctx.strokeStyle = "rgba(239, 68, 68, 0.55)";
    ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(0, ty); ctx.lineTo(w, ty); ctx.stroke(); ctx.setLineDash([]);

    const mx = Math.max(...gSamples.slice(-15));
    ctx.strokeStyle = mx >= 7.0 ? "#ef4444" : "#5ca2ff";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    gSamples.forEach((v, i) => {
      const x = (i / (gSamples.length - 1)) * w;
      const y = h - Math.min(10, Math.max(0, v)) / 10.0 * (h - 24) - 12;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // ========== CRASH FLOW ==========
  function startCrashFlow(offline = false) {
    pendingOffline = offline;
    spikeTicks = 8;
    $("tel-speed").textContent = "72 → 0 km/h";
    $("countdown-meta").textContent = `Impact: 8.2G · Speed: 72 → 0 km/h · Critical Severity${offline ? " · Offline Relay" : ""}`;
    countdownVal = 10;
    $("countdown-num").textContent = countdownVal;
    $("countdown-modal").classList.remove("hidden");
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      countdownVal--;
      $("countdown-num").textContent = countdownVal;
      if (countdownVal <= 0) { clearInterval(countdownTimer); commitCrashSOS(); }
    }, 1000);
  }

  async function commitCrashSOS() {
    clearInterval(countdownTimer);
    $("countdown-modal").classList.add("hidden");
    try {
      const res = await api("/api/crash", {
        method: "POST",
        body: JSON.stringify({
          speed_kmh: 72, gforce: 8.2, tilt_deg: 92, no_movement: true,
          lat: liveCoords.lat, lng: liveCoords.lng, offline_mode: pendingOffline,
        }),
      });
      showToast(`${res.case_code} dispatched → ${res.hospital} (PIN: ${res.victim_code})`);
      await refresh();
      if (currentPortal === "admin") switchPage("a-command");
      else if (currentPortal === "medical") switchPage("m-dispatch");
      else switchPage("p-overview");
    } catch (e) { showToast(e.message); }
  }

  // ========== PORTAL LOGIN GATE ==========
  function openLoginModal(portalKey) {
    selectedGatePortal = portalKey;
    const meta = {
      user: ["Patient / Rider Sign In", "Access your crash protection, live tracking & wallet", [["Rahul Sharma", "user@gm.in"]]],
      medical: ["Doctor & Responder Sign In", "Accept dispatches, run triage & collect payouts", [["Priya (MBBS)", "priya@gm.in"], ["Arjun (BAMS)", "arjun@gm.in"], ["Dr. Ananya Rao", "doctor@gm.in"]]],
      admin: ["Admin Command Center", "City-wide operations, ICU controls & network ledger", [["Vikram (Admin)", "admin@gm.in"]]],
    }[portalKey];

    $("login-modal-title").textContent = meta[0];
    $("login-modal-sub").textContent = meta[1];
    $("login-email").value = meta[2][0][1];
    $("login-pass").value = "1234";
    $("quick-accounts").innerHTML = meta[2].map(([lbl, em]) => `<button type="button" class="chip-btn" data-fill="${em}">${lbl}</button>`).join("");
    $("auth-tabs").classList.toggle("hidden", portalKey === "admin");
    $("login-form").classList.remove("hidden");
    $("register-form").classList.add("hidden");
    $("login-modal").classList.remove("hidden");
  }

  document.querySelectorAll(".portal-card").forEach((c) => c.addEventListener("click", () => openLoginModal(c.dataset.portal)));
  $("close-login-btn").addEventListener("click", () => $("login-modal").classList.add("hidden"));
  $("quick-accounts").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fill]");
    if (b) { $("login-email").value = b.dataset.fill; $("login-pass").value = "1234"; }
  });
  document.querySelectorAll(".tab-btn").forEach((tb) => {
    tb.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((x) => x.classList.remove("active"));
      tb.classList.add("active");
      const isLogin = tb.dataset.tab === "login";
      $("login-form").classList.toggle("hidden", !isLogin);
      $("register-form").classList.toggle("hidden", isLogin);
    });
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/login", { method: "POST", body: JSON.stringify({ email: $("login-email").value, password: $("login-pass").value }) });
      token = res.token;
      localStorage.setItem("gm_token", token);
      state = await api("/api/state");
      $("login-modal").classList.add("hidden");
      enterApp(res.user);
      showToast(`Welcome back, ${res.user.name}`);
    } catch (err) { showToast(err.message); }
  });

  $("register-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/register", {
        method: "POST",
        body: JSON.stringify({
          name: $("reg-name").value, email: $("reg-email").value, password: $("reg-pass").value,
          role: $("reg-role").value, blood_group: $("reg-blood").value,
        }),
      });
      token = res.token;
      localStorage.setItem("gm_token", token);
      state = await api("/api/state");
      $("login-modal").classList.add("hidden");
      enterApp(res.user);
      showToast("Account created — ₹1,000 Safety Wallet active.");
    } catch (err) { showToast(err.message); }
  });

  $("signout-btn").addEventListener("click", async () => {
    try { await api("/api/logout", { method: "POST" }); } catch {}
    token = ""; state = null; currentPortal = null;
    localStorage.removeItem("gm_token");
    $("app-shell").classList.add("hidden");
    $("portal-gate").classList.remove("hidden");
  });

  // ========== GLOBAL ACTION DELEGATIONS ==========
  document.addEventListener("click", async (e) => {
    const act = e.target.closest(".case-act-btn");
    if (act) {
      try {
        await api(`/api/case/${act.dataset.id}/action`, { method: "POST", body: JSON.stringify({ action: act.dataset.act }) });
        showToast("Emergency dispatch updated.");
        refresh();
      } catch (err) { showToast(err.message); }
      return;
    }
    const proof = e.target.closest(".open-proof-btn");
    if (proof) {
      $("proof-case-id").value = proof.dataset.id;
      $("proof-code").value = "";
      $("proof-modal").classList.remove("hidden");
      return;
    }
    const rech = e.target.closest("[data-recharge]");
    if (rech) {
      try {
        await api("/api/wallet/recharge", { method: "POST", body: JSON.stringify({ amount: Number(rech.dataset.recharge) }) });
        showToast(`₹${rech.dataset.recharge} added to your Safety Wallet.`);
        refresh();
      } catch (err) { showToast(err.message); }
      return;
    }
    const hbtn = e.target.closest(".hosp-icu-btn");
    if (hbtn) {
      try {
        await api(`/api/admin/hospital/${hbtn.dataset.id}`, {
          method: "POST",
          body: JSON.stringify({
            icu_beds: Number(hbtn.dataset.icu),
            blood_available: hbtn.dataset.blood === "1",
            trauma_surgeon: hbtn.dataset.surg === "1",
          }),
        });
        showToast("Hospital readiness updated — routing recalculated.");
        refresh();
      } catch (err) { showToast(err.message); }
      return;
    }
    const sp = e.target.closest(".speak-btn");
    if (sp) {
      if (!("speechSynthesis" in window)) return showToast("Voice playback unavailable in this browser.");
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(sp.dataset.text);
      u.lang = "hi-IN"; u.rate = 0.95;
      window.speechSynthesis.speak(u);
      showToast("Playing Hindi voice first-aid guidance.");
    }
  });

  $("p-sos-btn").onclick = () => startCrashFlow(false);
  $("safety-sim-btn").onclick = () => startCrashFlow(false);
  $("safety-offline-btn").onclick = () => startCrashFlow(true);
  $("cancel-sos-btn").onclick = () => { clearInterval(countdownTimer); $("countdown-modal").classList.add("hidden"); showToast("Alert cancelled — stay safe."); };
  $("send-now-btn").onclick = commitCrashSOS;
  $("close-proof-btn").onclick = () => $("proof-modal").classList.add("hidden");

  $("proof-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("proof-case-id").value;
    const f = $("proof-photo").files[0];
    try {
      await api(`/api/case/${id}/action`, {
        method: "POST",
        body: JSON.stringify({
          action: "reach_spot",
          proof_gps_ok: $("proof-gps").checked,
          proof_photo_name: f ? f.name : "arrival_spot.jpg",
          victim_code: $("proof-code").value.trim(),
        }),
      });
      $("proof-modal").classList.add("hidden");
      showToast("Arrival verified — escrow payout released.");
      refresh();
    } catch (err) { showToast(err.message); }
  });

  $("enable-sensors-btn").addEventListener("click", async () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          liveCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          $("tel-gps").textContent = `${liveCoords.lat.toFixed(4)}, ${liveCoords.lng.toFixed(4)}`;
          showToast("Live GPS locked.");
        },
        () => showToast("Using active corridor coordinates (Raipur NH-53).")
      );
    }
    if (navigator.getBattery) {
      try {
        const b = await navigator.getBattery();
        $("tel-battery").textContent = `${Math.round(b.level * 100)}%`;
      } catch {}
    }
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      try { await DeviceMotionEvent.requestPermission(); } catch {}
    }
    window.addEventListener("devicemotion", (ev) => {
      const a = ev.accelerationIncludingGravity;
      if (!a) return;
      const g = Math.sqrt((a.x || 0) ** 2 + (a.y || 0) ** 2 + (a.z || 0) ** 2) / 9.81;
      $("tel-gforce").textContent = `${g.toFixed(1)} G`;
      gSamples.push(g);
    });
    $("sensor-mode-chip").textContent = "Sensors Active";
  });

  $("safety-battery-btn").addEventListener("click", async () => {
    try {
      const res = await api("/api/battery-alert", {
        method: "POST",
        body: JSON.stringify({ battery_pct: 5, lat: liveCoords.lat, lng: liveCoords.lng, speed_kmh: 68 }),
      });
      showToast(res.message);
      refresh();
    } catch (e) { showToast(e.message); }
  });

  $("profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/coverage", {
        method: "POST",
        body: JSON.stringify({ coverage_type: $("prof-coverage").value, blood_group: $("prof-blood").value }),
      });
      showToast("Medical profile updated.");
      refresh();
    } catch (err) { showToast(err.message); }
  });

  $("triage-toggle-btn").addEventListener("click", () => {
    triageActive = !triageActive;
    $("triage-live-chip").textContent = triageActive ? "● Connected Live" : "● Standby";
    $("triage-live-chip").className = `chip ${triageActive ? "ok" : "red"}`;
    $("triage-toggle-btn").textContent = triageActive ? "End Guidance Call" : "Start Guidance Call";
    showToast(triageActive ? "Live triage voice channel opened." : "Triage call ended.");
  });

  // Boot — restore session if valid, else show 3-portal login gate!
  (async function boot() {
    if (token) {
      try {
        state = await api("/api/state");
        if (state && state.authenticated && state.user) {
          enterApp(state.user);
        }
      } catch {
        token = "";
        localStorage.removeItem("gm_token");
      }
    }
    setInterval(refresh, 3000);
    setInterval(drawWaveform, 110);
  })();
})();
