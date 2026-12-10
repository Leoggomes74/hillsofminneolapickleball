// Vercel serverless function — multi-tournament / multi-event store.
//
// GET  /api/data                          -> { t, db }
// POST /api/data { action, pin, ... }     -> { t, db }
//   tournament: create, update, remove, restore, duplicate, lock, setDefault, purge
//   event type: addEventType, renameEventType, removeEventType
//   directors:  addDirector, updateDirector, removeDirector
//   scores:     score, clearScore   (require eventId)
//   open:       note                (no passcode) / removeNote (passcode)
//
// Storage: Vercel KV / Upstash Redis REST API.
// SCORE_PASSCODE gates every write except `note` (defaults to 2074).
// Each tournament may set its own 4-digit results passcode (scorePin) that
// may only do score / clearScore on that tournament. It is never returned
// to non-organizers.

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PIN = process.env.SCORE_PASSCODE || "2074";
const DB_KEY = "hom:db";
const STAMP_KEY = "hom:updated";
const LEGACY_KEY = "hom2026:results";
// Email on new Say comments (optional). Two ways to send — no domain needed for Gmail:
//   GMAIL_USER + GMAIL_APP_PASSWORD — send from a Gmail account (app password, not your normal password)
//   RESEND_API_KEY + MAIL_FROM      — send via resend.com (needs a verified domain)
//   APP_URL                          — link back to the app in the email (optional)
// With neither configured, comments still post and no email is sent.
const GMAIL_USER = process.env.GMAIL_USER || "";
const GMAIL_PASS = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const MAIL_FROM = process.env.MAIL_FROM || "Tournament app <onboarding@resend.dev>";
const APP_URL = process.env.APP_URL || "";
const escH = s => String(s || "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function mailDirector(db, tour, note) {
  if (!GMAIL_USER && !RESEND_KEY) return;
  const nEv = note.ev ? (tour.events || []).find(e => e.id === note.ev) : null;
  const nType = nEv ? (db.eventTypes || []).find(x => x.id === nEv.eventTypeId) : null;
  const divName = nType ? nType.name : "";
  const d = (db.directors || []).find(x => x.id === tour.directorId);
  if (!d || !d.email) return;
  const html = '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#123524">' +
    '<p style="margin:0 0 6px;color:#5b6b60">New comment on <b>' + escH(tour.name) + '</b>' + (divName ? ' \u00b7 ' + escH(divName) : '') + '</p>' +
    '<p style="margin:0 0 4px"><b>' + escH(note.who) + '</b></p>' +
    '<p style="margin:0 0 16px;white-space:pre-wrap">' + escH(note.text) + '</p>' +
    (APP_URL ? '<p style="margin:0"><a href="' + escH(APP_URL) + '" style="color:#2f6b45">Open the tournament app</a></p>' : '') + '</div>';
  const subject = "New comment \u2014 " + tour.name + " (from " + note.who + ")";
  const text = tour.name + "\n\n" + note.who + ":\n" + note.text + (APP_URL ? "\n\n" + APP_URL : "");
  try {
    if (GMAIL_USER && GMAIL_PASS) {
      const nodemailer = (await import("nodemailer")).default;
      const tx = nodemailer.createTransport({ service: "gmail", auth: { user: GMAIL_USER, pass: GMAIL_PASS }, connectionTimeout: 5000, socketTimeout: 6000 });
      await tx.sendMail({ from: '"' + (tour.name || "Tournament app").replace(/"/g, "") + '" <' + GMAIL_USER + '>', to: d.email, subject, html, text });
      return;
    }
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 4000);
    await fetch("https://api.resend.com/emails", {
      method: "POST", signal: ctl.signal,
      headers: { Authorization: "Bearer " + RESEND_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: MAIL_FROM, to: [d.email], subject, html, text })
    });
    clearTimeout(tm);
  } catch (e) { console.error("comment email failed:", e && e.message); /* best-effort; comment already saved */ }
}

async function kv(command) {
  if (!URL_ || !TOKEN) throw new Error("KV not configured");
  const r = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store"
  });
  if (!r.ok) throw new Error(`KV ${r.status}`);
  return (await r.json()).result;
}

const DEFAULT_TYPES = [
  { id: "mens-singles", name: "Men's Singles", singles: true },
  { id: "womens-singles", name: "Women's Singles", singles: true },
  { id: "mens-doubles", name: "Men's Doubles", singles: false },
  { id: "womens-doubles", name: "Women's Doubles", singles: false },
  { id: "mixed-doubles", name: "Mixed Doubles", singles: false }
];

const HILLS_TEAMS = [
  ["Arepa con Pitorro", ["Jaime Morales", "Georgina"]],
  ["Caribe Smash", ["Rafael", "Jean"]],
  ["Dinking Couple", ["Mat", "Colby"]],
  ["Team Lionic", ["Nicci", "Gene"]],
  ["The Strangers", ["Sabrina", "Daniel"]],
  ["V Power", ["Sandra", "Carlos"]],
  ["Team Flame", ["Berta", "William"]],
  ["Team Venom", ["Raghu", "Gabby"]],
  ["Macho Camacho", ["Crystal", "Marcus"]],
  ["R&B", ["Rola", "Balbino"]]
];

// Old ids (GA1…GB10, SF1, SF2, B3, F1..F3) -> new deterministic ids.
const LEGACY_MAP = (() => {
  const order = {
    GA1: [0, 1], GA2: [2, 3], GA3: [0, 4], GA4: [1, 2], GA5: [3, 4],
    GA6: [0, 2], GA7: [1, 3], GA8: [2, 4], GA9: [0, 3], GA10: [1, 4],
    GB1: [0, 1], GB2: [2, 3], GB3: [0, 4], GB4: [1, 2], GB5: [3, 4],
    GB6: [0, 2], GB7: [1, 3], GB8: [2, 4], GB9: [0, 3], GB10: [1, 4]
  };
  const map = {};
  for (const [old, pair] of Object.entries(order)) {
    const pool = old[1] === "A" ? 0 : 1;
    map[old] = `P${pool}-${pair[0]}-${pair[1]}`;
  }
  map.SF1 = "SF1"; map.SF2 = "SF2"; map.B3 = "BR";
  map.F1 = "FN#1"; map.F2 = "FN#2"; map.F3 = "FN#3";
  return map;
})();

function hillsTournament(results) {
  return {
    id: "hills-2026",
    name: "Hills of Minneola Mixed Doubles",
    director: "",
    date: "2026-08-30",
    time: "08:00",
    events: [{
      id: "ev-hills-1",
      eventTypeId: "mixed-doubles",
      date: "2026-08-30",
      time: "08:00",
      poolCount: 2,
      knockout: true,
      poolFormat: "to11win1",
      koFormat: "to11win2",
      finalFormat: "bo3to11",
      teams: HILLS_TEAMS.map(([name, players], i) => ({ name, players, pool: i < 5 ? 0 : 1 })),
      results: results || {}
    }],
    notes: [],
    locked: false,
    archived: false,
    createdAt: Date.now()
  };
}

function migrate(legacyRaw) {
  let old = {};
  if (legacyRaw) { try { old = JSON.parse(legacyRaw) || {}; } catch { old = {}; } }
  const results = {};
  for (const [k, v] of Object.entries(old)) {
    const id = LEGACY_MAP[k];
    if (id) results[id] = v;
  }
  return { tournaments: [hillsTournament(results)], eventTypes: DEFAULT_TYPES.map(t => ({ ...t })), defaultId: "hills-2026", v: 3 };
}

// v2 (tournament owns teams/pools) -> v3 (tournament owns events)
function upgrade(db) {
  if (!Array.isArray(db.eventTypes) || !db.eventTypes.length) db.eventTypes = DEFAULT_TYPES.map(t => ({ ...t }));
  db.eventTypes.forEach(t => { if (typeof t.singles !== "boolean") t.singles = /singles/i.test(t.name || ""); });
  const matchType = name => {
    const s = slug(name || "");
    return (db.eventTypes.find(t => t.id === s) || db.eventTypes.find(t => slug(t.name) === s) || db.eventTypes[0]).id;
  };
  (db.tournaments || []).forEach(t => {
    if (!Array.isArray(t.events)) {
      t.events = [{
        id: "ev" + Math.random().toString(36).slice(2, 8),
        eventTypeId: matchType(t.category),
        date: t.date || "", time: t.time || "",
        poolCount: t.poolCount || 1,
        knockout: t.knockout !== false,
        poolFormat: t.poolFormat || "to11win1",
        koFormat: t.koFormat || "to11win2",
        finalFormat: t.finalFormat || "bo3to11",
        teams: Array.isArray(t.teams) ? t.teams : [],
        results: t.results || {}
      }];
      delete t.category; delete t.poolCount; delete t.knockout;
      delete t.poolFormat; delete t.koFormat; delete t.finalFormat;
      delete t.teams; delete t.results;
    }
  });
  db.v = 3;
  return db;
}

async function readDb() {
  const [raw, t] = await Promise.all([kv(["GET", DB_KEY]), kv(["GET", STAMP_KEY])]);
  if (raw) {
    try {
      const db = JSON.parse(raw);
      if (db && Array.isArray(db.tournaments)) {
        const before = db.v;
        upgrade(db);
        if (before !== 3) await writeDb(db);
        return { db, t: Number(t) || 0 };
      }
    } catch { /* fall through to migration */ }
  }
  const legacy = await kv(["GET", LEGACY_KEY]);
  const db = migrate(legacy);
  await writeDb(db);
  return { db, t: Date.now() };
}

// Hide each tournament's results passcode from anyone but the organizer.
function pub(db, isAdmin) {
  if (isAdmin) return db;
  return { ...db, tournaments: (db.tournaments || []).map(x => { const { scorePin, waivers, ...rest } = x; return { ...rest, waivers: (waivers || []).map(w => ({ player: w.player, at: w.at, paper: !!w.paper })) }; }) };
}

async function writeDb(db) {
  const t = Date.now();
  await Promise.all([
    kv(["SET", DB_KEY, JSON.stringify(db)]),
    kv(["SET", STAMP_KEY, String(t)])
  ]);
  return t;
}

const clampScore = n => Math.max(0, Math.min(99, parseInt(n, 10) || 0));
const clean = (s, max) => String(s == null ? "" : s).slice(0, max).trim();
const slug = s => clean(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
const rid = p => p + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5);

function sanitizeEvent(body, existing, requireTeamName) {
  const mixer = body.format === "mixer";
  if (mixer) requireTeamName = false;
  const teams = Array.isArray(body.teams) ? body.teams.slice(0, 32).map((t, i) => {
    const players = (Array.isArray(t && t.players) ? t.players : []).slice(0, 2).map(p => clean(p, 40)).filter(Boolean);
    return {
      name: requireTeamName === false ? (players.join(" / ") || `Entry ${i + 1}`) : (clean(t && t.name, 40) || `Team ${i + 1}`),
      players,
      pool: Math.max(0, Math.min(7, parseInt(t && t.pool, 10) || 0)),
      registered: t && t.registered ? Number(t.registered) || 0 : 0
    };
  }) : [];
  return {
    id: existing ? existing.id : rid("ev"),
    eventTypeId: slug(body.eventTypeId || "mixed-doubles"),
    date: clean(body.date, 10),
    time: clean(body.time, 5),
    format: body.format === "elim" || mixer ? body.format : "pools",
    mixRounds: Math.max(1, Math.min(30, parseInt(body.mixRounds, 10) || 6)),
    mixGames: Math.max(1, Math.min(30, parseInt(body.mixGames, 10) || 5)),
    mixSched: existing && existing.mixSched ? existing.mixSched : null,
    advancePerBracket: Math.max(1, Math.min(16, parseInt(body.advancePerBracket, 10) || 1)),
    regOpen: body.regOpen !== false,
    maxTeams: Math.max(0, Math.min(32, parseInt(body.maxTeams, 10) || 0)),
    poolCount: mixer ? 1 : Math.max(1, Math.min(8, parseInt(body.poolCount, 10) || 1)),
    knockout: mixer ? false : body.knockout !== false,
    thirdPlace: body.thirdPlace != null ? !!body.thirdPlace : (existing && existing.thirdPlace != null ? !!existing.thirdPlace : body.format !== "elim"),
    courts: (Array.isArray(body.courts) ? body.courts : []).map(n => parseInt(n, 10)).filter((n, i, a) => Number.isInteger(n) && n >= 0 && n < 12 && a.indexOf(n) === i).slice(0, 12),
    poolFormat: clean(body.poolFormat, 12) || "to11win1",
    koFormat: clean(body.koFormat, 12) || "to11win2",
    finalFormat: clean(body.finalFormat, 12) || "to11win2",
    teams,
    waitlist: existing && Array.isArray(existing.waitlist) ? existing.waitlist : [],
    qualOverride: existing && existing.qualOverride && typeof existing.qualOverride === "object" ? existing.qualOverride : {},
    byeTeams: existing && Array.isArray(existing.byeTeams) ? existing.byeTeams : [],
    gameNo: existing && existing.gameNo && typeof existing.gameNo === "object" ? existing.gameNo : {},
    results: existing ? existing.results || {} : {}
  };
}

function sanitizeTournament(body, existing) {
  const prev = existing ? (existing.events || []) : [];
  const requireTeamName = body.requireTeamName !== false;
  const events = (Array.isArray(body.events) ? body.events : []).slice(0, 12)
    .map(e => sanitizeEvent(e, prev.find(p => p.id === (e && e.id)), requireTeamName));
  return {
    id: existing ? existing.id : `${slug(body.name)}-${Date.now().toString(36).slice(-4)}`,
    name: clean(body.name, 60) || "Untitled tournament",
    director: clean(body.director, 60),
    directorId: clean(body.directorId, 40),
    fee: clean(body.fee, 40),
    date: clean(body.date, 10),
    time: clean(body.time, 5),
    endDate: clean(body.endDate, 10),
    endTime: clean(body.endTime, 5),
    address: clean(body.address, 120),
    city: clean(body.city, 60),
    state: clean(body.state, 2).toUpperCase(),
    zip: clean(body.zip, 10),
    phone: clean(body.phone, 30),
    email: clean(body.email, 80),
    scorePin: (() => { const p = String(body.scorePin == null ? (existing ? existing.scorePin || "" : "") : body.scorePin).trim(); return /^\d{4}$/.test(p) && p !== String(PIN) ? p : ""; })(),
    events: events.length ? events : prev,
    requireTeamName,
    waiverOn: body.waiverOn !== false,
    waiverText: String(body.waiverText == null ? (existing ? existing.waiverText || "" : "") : body.waiverText).slice(0, 12000).trim(),
    waivers: existing ? existing.waivers || [] : [],
    order: Array.isArray(body.order) ? body.order.slice(0, 600).map(k => clean(k, 60)) : (existing ? existing.order || [] : []),
    courtCount: Math.max(0, Math.min(12, parseInt(body.courtCount, 10) || 0)),
    courtNames: (Array.isArray(body.courtNames) ? body.courtNames : []).slice(0, 12).map(n => clean(n, 24)),
    courtMap: existing ? existing.courtMap || {} : {},
    themeId: clean(body.themeId, 40) || "default",
    seqMode: body.seqMode === "block" ? "block" : "alternate",
    seqDivOrder: body.seqDivOrder === "time" ? "time" : "setup",
    seqByDay: body.seqByDay !== false,
    seqStages: body.seqStages !== false,
    notes: existing ? existing.notes || [] : [],
    regActive: body.regActive !== false,
    locked: existing ? !!existing.locked : false,
    archived: existing ? !!existing.archived : false,
    createdAt: existing ? existing.createdAt : Date.now()
  };
}

export default async function (req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const { db, t } = await readDb();
      const isAdmin = String(req.headers["x-pin"] || "") === String(PIN);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "method not allowed" });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const OPEN = new Set(["note", "register", "waitlist", "signWaiver"]);   // actions that need no passcode
    const SCORE_ONLY = new Set(["score", "clearScore"]);      // actions a tournament's results passcode may do
    const pin = String(body.pin || "");
    const isAdmin = pin === String(PIN);
    const { db } = await readDb();
    const tourPin = (() => { const x = (db.tournaments || []).find(y => y.id === body.tournamentId); return x && /^\d{4}$/.test(x.scorePin || "") ? x.scorePin : ""; })();
    if (body.action === "checkScorePin") {
      return tourPin && pin === tourPin ? res.status(200).json({ ok: true }) : res.status(401).json({ error: "bad passcode" });
    }
    const okPin = isAdmin || (SCORE_ONLY.has(body.action) && !!tourPin && pin === tourPin);
    if (!OPEN.has(body.action) && !okPin) {
      return res.status(401).json({ error: "bad passcode" });
    }

    const find = id => db.tournaments.find(x => x.id === id);
    const findEv = (tour, id) => (tour.events || []).find(e => e.id === id) || (tour.events || [])[0];
    const a = body.action;

    // ---- event type table ---------------------------------------------------
    if (a === "addEventType" || a === "renameEventType" || a === "removeEventType") {
      db.eventTypes = Array.isArray(db.eventTypes) ? db.eventTypes : DEFAULT_TYPES.map(t => ({ ...t }));
      if (a === "addEventType") {
        const name = clean(body.name, 40);
        if (!name) return res.status(400).json({ error: "name required" });
        let id = slug(name);
        while (db.eventTypes.some(t => t.id === id)) id = id + "-2";
        db.eventTypes.push({ id, name, singles: !!body.singles });
      } else if (a === "renameEventType") {
        const cur = db.eventTypes.find(t => t.id === body.id);
        if (!cur) return res.status(404).json({ error: "no such event type" });
        const name = clean(body.name, 40);
        if (!name) return res.status(400).json({ error: "name required" });
        cur.name = name;
        if (typeof body.singles === "boolean") cur.singles = body.singles;
      } else {
        const used = db.tournaments.some(t => (t.events || []).some(e => e.eventTypeId === body.id));
        if (used) return res.status(409).json({ error: "event type is in use" });
        db.eventTypes = db.eventTypes.filter(t => t.id !== body.id);
        if (!db.eventTypes.length) return res.status(409).json({ error: "keep at least one event type" });
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- themes master list -----------------------------------------------------
    if (a === "addTheme" || a === "updateTheme" || a === "removeTheme") {
      db.themes = Array.isArray(db.themes) ? db.themes : [];
      const HEX = /^#[0-9a-f]{6}$/i, PAT = ["none", "snow", "candy", "confetti", "stars"];
      let newId = "";
      if (a !== "removeTheme") {
        const th = { name: clean(body.name, 40), dark: String(body.dark || ""), primary: String(body.primary || ""), accent: String(body.accent || ""), bg: String(body.bg || ""), pattern: PAT.includes(body.pattern) ? body.pattern : "none" };
        if (!th.name) return res.status(400).json({ error: "theme name required" });
        if (![th.dark, th.primary, th.accent, th.bg].every(c => HEX.test(c))) return res.status(400).json({ error: "invalid color" });
        if (a === "addTheme") {
          newId = "th" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
          db.themes.push({ id: newId, ...th });
        } else {
          const cur = db.themes.find(x => x.id === body.id);
          if (!cur) return res.status(404).json({ error: "no such theme" });
          Object.assign(cur, th);
        }
      } else {
        if (db.tournaments.some(t => t.themeId === body.id)) return res.status(409).json({ error: "theme is used by a tournament" });
        db.themes = db.themes.filter(x => x.id !== body.id);
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin), id: newId });
    }

    // ---- tournament director master list ---------------------------------------
    if (a === "addDirector" || a === "updateDirector" || a === "removeDirector") {
      db.directors = Array.isArray(db.directors) ? db.directors : [];
      const first = clean(body.first, 40), last = clean(body.last, 40), email = clean(body.email, 80);
      let newId = "";
      if (a === "addDirector" || a === "updateDirector") {
        if (!first || !last) return res.status(400).json({ error: "first and last name required" });
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "invalid email" });
      }
      if (a === "addDirector") {
        newId = "td" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        db.directors.push({ id: newId, first, last, email });
      } else if (a === "updateDirector") {
        const cur = db.directors.find(d => d.id === body.id);
        if (!cur) return res.status(404).json({ error: "no such director" });
        Object.assign(cur, { first, last, email });
        db.tournaments.forEach(t => { if (t.directorId === cur.id) t.director = first + " " + last; });
      } else {
        if (db.tournaments.some(t => t.directorId === body.id)) return res.status(409).json({ error: "director is assigned to a tournament" });
        db.directors = db.directors.filter(d => d.id !== body.id);
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin), id: newId });
    }

    // ---- player waivers ------------------------------------------------------
    if (a === "signWaiver" || a === "waiverPaper" || a === "waiverClear") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      tour.waivers = Array.isArray(tour.waivers) ? tour.waivers : [];
      const lower = s => String(s || "").trim().toLowerCase();
      const want = lower(clean(body.player, 40));
      let hit = "";
      (tour.events || []).forEach(e => [...(e.teams || []), ...(e.waitlist || [])].forEach(t => (t.players || []).forEach(p => { if (!hit && lower(p) === want) hit = p; })));
      if (!hit) return res.status(409).json({ error: "that player is not registered in this tournament" });
      const prev = tour.waivers.find(w => lower(w.player) === want);
      if (a === "signWaiver") {
        if (tour.waiverOn === false) return res.status(409).json({ error: "this tournament does not use a waiver" });
        if (prev && !isAdmin) return res.status(409).json({ error: "this player has already signed \u2014 ask the director to reset it" });
        const minor = !!body.minor, sig = clean(body.sig, 60), guardian = minor ? clean(body.guardian, 60) : "";
        const email = clean(body.email, 80), phone = clean(body.phone, 30), ecName = clean(body.ecName, 60), ecPhone = clean(body.ecPhone, 30);
        if (body.agree !== true) return res.status(409).json({ error: "you must agree to the waiver" });
        if (sig.length < 3) return res.status(409).json({ error: "type your full name to sign" });
        if (minor && !guardian) return res.status(409).json({ error: "a parent or guardian must sign for a minor" });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(409).json({ error: "a valid email is needed" });
        if (!phone || !ecName || !ecPhone) return res.status(409).json({ error: "phone and emergency contact are needed" });
        tour.waivers = tour.waivers.filter(w => lower(w.player) !== want);
        tour.waivers.push({
          id: rid("wv"), player: hit, sig, minor, guardian, email, phone, ecName, ecPhone,
          ver: clean(body.ver, 16), at: Date.now(),
          ip: String(req.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 45),
          ua: String(req.headers["user-agent"] || "").slice(0, 160)
        });
      } else if (a === "waiverPaper") {
        if (!prev) tour.waivers.push({ id: rid("wv"), player: hit, paper: true, at: Date.now() });
      } else {
        tour.waivers = tour.waivers.filter(w => lower(w.player) !== want);
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- public self-registration -------------------------------------------
    if (a === "register") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (tour.locked) return res.status(423).json({ error: "this tournament is locked" });
      if (tour.regActive === false) return res.status(409).json({ error: "registration is closed for this tournament" });
      const ev = (tour.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      if (ev.regOpen === false) return res.status(409).json({ error: "registration is closed for this event" });
      const type = (db.eventTypes || []).find(x => x.id === ev.eventTypeId);
      const mixR = ev.format === "mixer", single = mixR || (type ? !!type.singles : false);
      const p1 = clean(body.p1, 40), p2 = mixR ? "" : clean(body.p2, 40);
      if (!p1 || (!single && !p2)) return res.status(400).json({ error: single ? "player name is required" : "your name and your partner's name are required" });
      const name = tour.requireTeamName === false || mixR ? (single ? p1 : (p1 + " / " + p2)) : clean(body.team, 40);
      if (tour.requireTeamName !== false && !mixR && !name) return res.status(400).json({ error: "name, player and partner are required" });
      ev.teams = Array.isArray(ev.teams) ? ev.teams : [];
      const cap = ev.maxTeams ? Math.min(ev.maxTeams, 32) : 32;
      if (ev.teams.length >= cap) return res.status(409).json({ error: "this event is full" });
      const lower = s => String(s).toLowerCase();
      if (name && ev.teams.some(t => lower(t.name) === lower(name))) return res.status(409).json({ error: "that name is already taken" });
      const already = ev.teams.some(t => (t.players || []).some(p => lower(p) === lower(p1) || (p2 && lower(p) === lower(p2))));
      if (already) return res.status(409).json({ error: "one of those players is already entered" });
      const pc = Math.max(1, ev.poolCount || 1), counts = new Array(pc).fill(0);
      ev.teams.forEach(t => { counts[Math.min(pc - 1, Math.max(0, t.pool || 0))]++; });
      let pool = 0;
      for (let i = 1; i < pc; i++) if (counts[i] < counts[pool]) pool = i;
      ev.teams.push({ name, players: single ? [p1] : [p1, p2], pool, registered: Date.now() });
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- waitlist ------------------------------------------------------------
    if (a === "waitlist" || a === "promoteWait" || a === "removeWait") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const ev = (tour.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      ev.teams = Array.isArray(ev.teams) ? ev.teams : [];
      ev.waitlist = Array.isArray(ev.waitlist) ? ev.waitlist : [];
      const type = (db.eventTypes || []).find(x => x.id === ev.eventTypeId);
      const mixW = ev.format === "mixer", single = mixW || (type ? !!type.singles : false);
      const cap = ev.maxTeams ? Math.min(ev.maxTeams, 32) : 32;
      const lower = s => String(s).toLowerCase();

      if (a === "removeWait") {
        ev.waitlist = ev.waitlist.filter(w => w.id !== clean(body.id, 24));
      } else if (a === "promoteWait") {
        if (ev.teams.length >= cap) return res.status(409).json({ error: "no free spot yet" });
        const w = ev.waitlist.find(x => x.id === clean(body.id, 24));
        if (!w) return res.status(404).json({ error: "not on the waitlist" });
        const pc = Math.max(1, ev.poolCount || 1), counts = new Array(pc).fill(0);
        ev.teams.forEach(t => { counts[Math.min(pc - 1, Math.max(0, t.pool || 0))]++; });
        let pool = 0;
        for (let i = 1; i < pc; i++) if (counts[i] < counts[pool]) pool = i;
        ev.teams.push({ name: w.name, players: w.players || [], pool, registered: Date.now() });
        ev.waitlist = ev.waitlist.filter(x => x.id !== w.id);
      } else {
        if (tour.locked) return res.status(423).json({ error: "this tournament is locked" });
        if (tour.regActive === false) return res.status(409).json({ error: "registration is closed for this tournament" });
        if (ev.regOpen === false) return res.status(409).json({ error: "registration is closed for this event" });
        if (ev.teams.length < cap) return res.status(409).json({ error: "there are still spots open — register normally" });
        const wp1 = clean(body.p1, 40), wp2 = mixW ? "" : clean(body.p2, 40);
        if (!wp1 || (!single && !wp2)) return res.status(400).json({ error: single ? "player name is required" : "your name and your partner's name are required" });
        const name = tour.requireTeamName === false || mixW ? (single ? wp1 : (wp1 + " / " + wp2)) : clean(body.team, 40);
        if (tour.requireTeamName !== false && !mixW && !name) return res.status(400).json({ error: "name, player and partner are required" });
        if (ev.waitlist.length >= 32) return res.status(409).json({ error: "the waitlist is full too" });
        if (ev.teams.some(t => lower(t.name) === lower(name)) || ev.waitlist.some(w => lower(w.name) === lower(name)))
          return res.status(409).json({ error: "that name is already taken" });
        const dup = r => (r.players || []).some(p => lower(p) === lower(wp1) || (wp2 && lower(p) === lower(wp2)));
        if (ev.teams.some(dup) || ev.waitlist.some(dup)) return res.status(409).json({ error: "one of those players is already entered" });
        ev.waitlist.push({
          id: "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          name, players: single ? [wp1] : [wp1, wp2], at: Date.now()
        });
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    if (a === "note" || a === "removeNote") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      tour.notes = Array.isArray(tour.notes) ? tour.notes : [];
      if (a === "removeNote") {
        tour.notes = tour.notes.filter(n => n.id !== clean(body.id, 24));
      } else {
        const who = clean(body.who, 40);
        const text = clean(body.text, 600);
        if (!who || !text) return res.status(400).json({ error: "name and comment required" });
        if (tour.notes.length >= 500) tour.notes.shift();
        const nev = clean(body.ev, 60);
        const evOk = nev && (tour.events || []).some(e => e.id === nev);
        tour.notes.push({ id: "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), who, text, at: Date.now(), ...(evOk ? { ev: nev } : {}) });
      }
      const t = await writeDb(db);
      if (a === "note") await mailDirector(db, tour, tour.notes[tour.notes.length - 1]);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    if (a === "updateTeam" || a === "removeTeam") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (tour.locked) return res.status(423).json({ error: "this tournament is locked" });
      const ev = (tour.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      ev.teams = Array.isArray(ev.teams) ? ev.teams : [];
      const i = parseInt(body.index, 10);
      if (!(i >= 0 && i < ev.teams.length)) return res.status(404).json({ error: "no such entry" });
      const pc = Math.max(1, ev.poolCount || 1);
      if (a === "removeTeam") {
        const pool = Math.min(pc - 1, Math.max(0, ev.teams[i].pool || 0));
        ev.teams.splice(i, 1);
        // Pool match ids are positional, so that pool's results no longer line up.
        ev.results = ev.results || {};
        for (const k of Object.keys(ev.results)) if (k.indexOf(`P${pool}-`) === 0) delete ev.results[k];
      } else {
        const type = (db.eventTypes || []).find(x => x.id === ev.eventTypeId);
        const mixU = ev.format === "mixer", single = mixU || (type ? !!type.singles : false);
        const p1 = clean(body.p1, 40), p2 = mixU ? "" : clean(body.p2, 40);
        if (!p1 || (!single && !p2)) return res.status(400).json({ error: "player name(s) required" });
        const name = tour.requireTeamName === false || mixU ? (single ? p1 : (p1 + " / " + p2)) : clean(body.name, 40);
        if (tour.requireTeamName !== false && !mixU && !name) return res.status(400).json({ error: "name and player(s) required" });
        const lower = s => String(s).toLowerCase();
        if (ev.teams.some((t, j) => j !== i && lower(t.name) === lower(name))) return res.status(409).json({ error: "that team name is already taken" });
        const before = Math.min(pc - 1, Math.max(0, ev.teams[i].pool || 0));
        const pool = Math.min(pc - 1, Math.max(0, parseInt(body.pool, 10) || 0));
        const oldP = (ev.teams[i].players || [])[0];
        ev.teams[i].name = name;
        ev.teams[i].players = single ? [p1] : [p1, p2];
        // Individual draws store player names, so carry a rename through.
        if (mixU && oldP && oldP !== p1 && ev.mixSched && Array.isArray(ev.mixSched.rounds)) {
          ev.mixSched.rounds.forEach(r => (r || []).forEach(g => ["a", "b"].forEach(s => { g[s] = (g[s] || []).map(p => p === oldP ? p1 : p); })));
        }
        if (pool !== before) {
          ev.teams[i].pool = pool;
          ev.results = ev.results || {};
          for (const k of Object.keys(ev.results)) {
            if (k.indexOf(`P${before}-`) === 0 || k.indexOf(`P${pool}-`) === 0) delete ev.results[k];
          }
        }
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    if (a === "score" || a === "clearScore") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (tour.locked) return res.status(423).json({ error: "tournament locked" });
      const ev = findEv(tour, body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      const id = clean(body.id, 24).replace(/[^A-Za-z0-9#-]/g, "");
      if (!id) return res.status(400).json({ error: "missing match id" });
      ev.results = ev.results || {};
      if (a === "clearScore") delete ev.results[id];
      else ev.results[id] = { a: clampScore(body.a), b: clampScore(body.b), status: body.status === "live" ? "live" : "done" };
    } else if (a === "create") {
      const t = sanitizeTournament(body.tournament || {}, null);
      db.tournaments.push(t);
      if (!db.defaultId) db.defaultId = t.id;
      res.setHeader("X-New-Id", t.id);
    } else if (a === "update") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const next = sanitizeTournament(body.tournament || {}, cur);
      Object.assign(cur, next);
    } else if (a === "duplicate") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const copy = JSON.parse(JSON.stringify(cur));
      copy.id = `${slug(cur.name)}-${Date.now().toString(36).slice(-4)}`;
      copy.name = clean(body.name, 60) || `${cur.name} (copy)`;
      copy.order = [];
      copy.courtMap = {};
      (copy.events || []).forEach(e => { e.id = rid("ev"); e.results = {}; e.waitlist = []; });
      copy.notes = [];
      copy.waivers = [];
      copy.locked = false;
      copy.archived = false;
      copy.createdAt = Date.now();
      db.tournaments.push(copy);
    } else if (a === "remove" || a === "restore") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      cur.archived = a === "remove";
    } else if (a === "purge") {
      db.tournaments = db.tournaments.filter(x => x.id !== body.tournamentId);
      if (db.defaultId === body.tournamentId) db.defaultId = (db.tournaments[0] || {}).id || null;
    } else if (a === "lock") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      cur.locked = !!body.locked;
    } else if (a === "setGameNo") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const map = body.map && typeof body.map === "object" ? body.map : {};
      (cur.events || []).forEach(ev => {
        const src = map[ev.id] && typeof map[ev.id] === "object" ? map[ev.id] : {}, out = {};
        Object.keys(src).slice(0, 600).forEach(k => { const n = parseInt(src[k], 10); if (n > 0 && n < 10000) out[clean(k, 30)] = n; });
        ev.gameNo = out;
      });
    } else if (a === "setOrder") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      cur.order = (Array.isArray(body.order) ? body.order : []).slice(0, 600).map(k => clean(k, 60));
    } else if (a === "setCourts") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const src = body.courtMap && typeof body.courtMap === "object" ? body.courtMap : {};
      const out = {};
      Object.keys(src).slice(0, 600).forEach(k => {
        const i = parseInt(src[k], 10);
        const ev = (cur.events || []).find(e => e.id === String(k).split("|")[0]);
        const ok = ev && Array.isArray(ev.courts) && ev.courts.length ? ev.courts : null;
        if (Number.isInteger(i) && i >= 0 && i < 12 && (!ok || ok.includes(i))) out[clean(k, 60)] = i;
      });
      cur.courtMap = out;
    } else if (a === "setQual") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const ev = (cur.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      ev.qualOverride = ev.qualOverride && typeof ev.qualOverride === "object" ? ev.qualOverride : {};
      const slot = clean(body.slot, 20), team = clean(body.team, 40);
      if (!slot) return res.status(400).json({ error: "no such slot" });
      if (!team) delete ev.qualOverride[slot];
      else {
        Object.keys(ev.qualOverride).forEach(k => { if (ev.qualOverride[k] === team) delete ev.qualOverride[k]; });
        ev.qualOverride[slot] = team;
      }
    } else if (a === "setMix") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      if (cur.locked) return res.status(423).json({ error: "tournament locked" });
      const ev = (cur.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      const side = x => (Array.isArray(x) ? x : []).slice(0, 2).map(p => clean(p, 40));
      const rounds = (Array.isArray(body.rounds) ? body.rounds : []).slice(0, 30)
        .map(r => (Array.isArray(r) ? r : []).slice(0, 16).map(g => ({ a: side(g && g.a), b: side(g && g.b) })));
      ev.mixSched = { rounds, at: Date.now() };
      ev.results = ev.results || {};
      for (const k of Object.keys(ev.results)) if (k.charAt(0) === "X") delete ev.results[k];
      ev.gameNo = {};
    } else if (a === "toggleBye") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const ev = (cur.events || []).find(e => e.id === body.eventId);
      if (!ev) return res.status(404).json({ error: "no such event" });
      ev.byeTeams = Array.isArray(ev.byeTeams) ? ev.byeTeams : [];
      const team = clean(body.team, 40);
      if (!team) return res.status(400).json({ error: "no such team" });
      const i = ev.byeTeams.indexOf(team);
      if (i === -1) ev.byeTeams.push(team); else ev.byeTeams.splice(i, 1);
    } else if (a === "setDefault") {
      db.defaultId = body.tournamentId || null;
    } else {
      return res.status(400).json({ error: "unknown action" });
    }

    const t = await writeDb(db);
    return res.status(200).json({ t, db: pub(db, isAdmin) });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
