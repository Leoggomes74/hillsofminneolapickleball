// Vercel serverless function — multi-tournament / multi-event store,
// optionally split into organizations (DinkCup).
//
// Without ?org=<slug> a request uses the original single store (hom:db) and
// SCORE_PASSCODE, exactly as before organizations existed. With ?org=<slug>
// it uses that organization's own store (org:<slug>:db), its own hashed
// organizer passcode, its own limits, backups and email cap. The DinkCup
// administrator passcode (DINKCUP_ADMIN_PASSCODE) opens every organization.
//
// GET  /api/data?orgs=1                   -> { orgs: [listed organizations] }
// GET  /api/data[?org=<slug>]             -> { t, db, org? }
// POST /api/data[?org=<slug>] { action, pin, ... } -> { t, db }
// POST /api/data { action: "org…", pin: <administrator passcode>, ... }
//   orgCheck, orgList, orgCreate, orgUpdate, orgSetPasscode, orgCopyLegacy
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
// SCORE_PASSCODE gates every write except the open ones (note, register,
// waitlist, signWaiver). It has no default: unset, organizer changes are off.
// 4 to 12 digits, typed on the page's keypad.
// Each tournament may set its own 4-12 digit results passcode (scorePin) that
// may only do score / clearScore on that tournament. It is never returned
// to non-organizers.

import crypto from "node:crypto";

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
// No built-in default: without SCORE_PASSCODE, organizer changes are switched off.
const PIN = String(process.env.SCORE_PASSCODE || "").trim();
// Vercel sets VERCEL_ENV to "production", "preview" or "development". Only
// production may change anything; previews (and `vercel dev`) read the live
// data but never save. Outside Vercel (no VERCEL_ENV) writes are allowed.
const VERCEL_ENV = process.env.VERCEL_ENV || "";
const READ_ONLY = VERCEL_ENV !== "" && VERCEL_ENV !== "production";
const READ_ONLY_MSG = "This is a preview copy of the site \u2014 it can't save. Use the live site.";
const DB_KEY = "hom:db";
const STAMP_KEY = "hom:updated";
const LEGACY_KEY = "hom2026:results";
// DinkCup organizations
const ADMIN_PIN = String(process.env.DINKCUP_ADMIN_PASSCODE || "").trim();
const ORGS_KEY = "dc:orgs", ORGS_STAMP = "dc:orgs:updated";
// Set when the original store has been copied into an organization: from then on the
// original only answers with where it moved, and refuses changes, so a page left open
// on the old site can't keep saving into data nobody sees any more.
// To undo (roll back to the original site): DEL hom:moved in the Upstash console.
const MOVED_KEY = "hom:moved";
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const RESERVED_SLUGS = new Set(["admin", "api", "app", "assets", "static", "public", "help", "about", "login", "logout", "signup", "new",
  "index", "favicon", "icon", "manifest", "robots", "sitemap", "www", "dinkcup", "org", "orgs", "settings", "support"]);
const PASS_RE = /^\d{4,12}$/;
// Email (waiver codes, join codes, Say comments to the director, Message players).
//   RESEND_API_KEY  — send through Resend from the verified dinkcup.com domain (used first)
//   MAIL_FROM       — optional sender, default "DinkCup <tournaments@dinkcup.com>"
//   MAIL_REPLY_TO   — optional reply address, default tournaments@dinkcup.com
//   GMAIL_USER + GMAIL_APP_PASSWORD — old fallback, only used while RESEND_API_KEY is missing
//   APP_URL         — link back to the app in the email (optional)
// With nothing configured, everything still works and no email is sent.
const GMAIL_USER = process.env.GMAIL_USER || "";
const GMAIL_PASS = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const MAIL_FROM = process.env.MAIL_FROM || "DinkCup <tournaments@dinkcup.com>";
const MAIL_REPLY_TO = process.env.MAIL_REPLY_TO || "tournaments@dinkcup.com";
const APP_URL = process.env.APP_URL || "";
const escH = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// At most this many comment emails per hour in total, so comment spam can't flood the inbox.
const MAIL_PER_HOUR = 30;
// Test-only: when MAIL_OUTBOX_KEY is set, emails are added to that Redis list
// instead of being sent. Never set it on Vercel.
const MAIL_OUTBOX = process.env.MAIL_OUTBOX_KEY || "";
const mailReady = () => !!(MAIL_OUTBOX || RESEND_KEY || (GMAIL_USER && GMAIL_PASS));
let RESEND = null;
const resend = async () => { if (!RESEND) { const { Resend } = await import("resend"); RESEND = new Resend(RESEND_KEY); } return RESEND; };
// A promise that gives up after ms, so a slow mail service can't hold a request.
const inTime = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);
const cleanReply = r => (r && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(r) ? r : MAIL_REPLY_TO);
// Sends one email. Returns true when the mail service accepted it.
async function sendMail({ to, subject, html, text, fromName, replyTo }) {
  try {
    if (MAIL_OUTBOX) { await kv(["RPUSH", MAIL_OUTBOX, JSON.stringify({ to, subject, text, from: MAIL_FROM, replyTo: cleanReply(replyTo) })]); return true; }
    if (RESEND_KEY) {
      const r = await inTime((await resend()).emails.send({ from: MAIL_FROM, to: [to], subject, html, text, replyTo: cleanReply(replyTo) }), 8000);
      if (r && r.error) { console.error("email failed:", r.error.name || "", r.error.message || ""); return false; }
      return true;
    }
    if (GMAIL_USER && GMAIL_PASS) {
      const nodemailer = (await import("nodemailer")).default;
      const tx = nodemailer.createTransport({ service: "gmail", auth: { user: GMAIL_USER, pass: GMAIL_PASS }, connectionTimeout: 5000, socketTimeout: 6000 });
      await tx.sendMail({ from: '"' + String(fromName || "DinkCup").replace(/["\r\n]/g, "") + '" <' + GMAIL_USER + '>', to, subject, html, text, replyTo: cleanReply(replyTo) });
      return true;
    }
    return false;
  } catch (e) { console.error("email failed:", e && e.message); return false; }
}
async function mailDirector(space, db, tour, note) {
  if (!mailReady()) return;
  try {
    const key = space.keyPrefix + "mail:" + new Date().toISOString().slice(0, 13);
    const n = Number(await kv(["INCR", key]));
    if (n === 1) await kv(["EXPIRE", key, 2 * 60 * 60]);
    if (n > MAIL_PER_HOUR) return;
  } catch { return; }
  const nEv = note.ev ? (tour.events || []).find(e => e.id === note.ev) : null;
  const nType = nEv ? (db.eventTypes || []).find(x => x.id === nEv.eventTypeId) : null;
  const divName = nType ? nType.name : "";
  const d = (db.directors || []).find(x => x.id === tour.directorId);
  if (!d || !d.email) return;
  const link = APP_URL ? APP_URL.replace(/\/+$/, "") + (space.org ? "/" + space.org : "") : "";
  const html = '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#123524">' +
    '<p style="margin:0 0 6px;color:#5b6b60">New comment on <b>' + escH(tour.name) + '</b>' + (divName ? ' \u00b7 ' + escH(divName) : '') + '</p>' +
    '<p style="margin:0 0 4px"><b>' + escH(note.who) + '</b></p>' +
    '<p style="margin:0 0 16px;white-space:pre-wrap">' + escH(note.text) + '</p>' +
    (link ? '<p style="margin:0"><a href="' + escH(link) + '" style="color:#2f6b45">Open the tournament app</a></p>' : '') + '</div>';
  const subject = (space.org ? "[" + space.name + "] " : "") + "New comment \u2014 " + tour.name + " (from " + note.who + ")";
  const text = tour.name + "\n\n" + note.who + ":\n" + note.text + (link ? "\n\n" + link : "");
  await sendMail({ to: d.email, subject, html, text, fromName: tour.name });   // best-effort; comment already saved
}

// ---- Game alerts and messages to players (Web Push) ------------------------
// Players turn on alerts on their phone (Me tab). The phone gives us a push
// address; we keep it with the player's name, per tournament, in
// <club>:push:<tournament>. When the organizer has started alerts, every save
// that can move the running order checks each court: the first game left on a
// court is "you're up", the second "on deck". Each alert goes out once.
// The VAPID key pair is made on first use and kept in Redis (dc:vapid), so
// nothing needs setting up in Vercel. Test-only: PUSH_OUTBOX_KEY puts pushes in
// a Redis list instead of sending them. Never set it on Vercel.
const PUSH_OUTBOX = process.env.PUSH_OUTBOX_KEY || "";
const PUSH_MAX_SUBS = 600;
// Push services of Chrome/Android, Firefox, Safari/iPhone and Edge. We only ever
// send to these, so a made-up address can't make the server call anywhere else.
const PUSH_HOST_RE = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
let VAPID = null;
const webpush = async () => (await import("web-push"));
async function vapidKeys() {
  if (VAPID) return VAPID;
  let raw = await kv(["GET", "dc:vapid"]);
  if (!raw) {
    const k = (await webpush()).generateVAPIDKeys();
    await kv(["SET", "dc:vapid", JSON.stringify(k), "NX"]);
    raw = await kv(["GET", "dc:vapid"]);
  }
  VAPID = JSON.parse(raw);
  return VAPID;
}
const pushKey = (space, tid) => space.keyPrefix + "push:" + String(tid).slice(0, 80);
const sentKey = (space, tid) => space.keyPrefix + "alertsent:" + String(tid).slice(0, 80);
const msgLogKey = (space, tid) => space.keyPrefix + "msglog:" + String(tid).slice(0, 80);
const pNorm = s => String(s || "").trim().toLowerCase();
// A push subscription as the browser gives it, checked; null when not acceptable.
function cleanSub(s) {
  if (!s || typeof s !== "object") return null;
  const endpoint = String(s.endpoint || "");
  if (endpoint.length > 800) return null;
  let u; try { u = new URL(endpoint); } catch { return null; }
  if (u.protocol !== "https:" || u.port || u.username || u.password || !PUSH_HOST_RE.test(u.hostname)) return null;
  const k = s.keys || {}, p256dh = String(k.p256dh || ""), auth = String(k.auth || "");
  if (!B64URL_RE.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null;
  if (!B64URL_RE.test(auth) || auth.length < 16 || auth.length > 32) return null;
  return { endpoint, keys: { p256dh, auth } };
}
async function readSubs(space, tid) {
  const flat = (await kv(["HGETALL", pushKey(space, tid)])) || [];
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) { try { out.push({ f: flat[i], ...JSON.parse(flat[i + 1]) }); } catch { /* skip */ } }
  return out;
}
// Sends one payload to some subscriptions. Gone ones (404/410) are removed.
async function pushTo(space, tid, subs, payload, ttl) {
  if (!subs.length) return { sent: 0, failed: 0 };
  let sent = 0, failed = 0;
  if (PUSH_OUTBOX) {
    for (const s of subs) await kv(["RPUSH", PUSH_OUTBOX, JSON.stringify({ to: s.n, endpoint: s.e, ...payload })]);
    return { sent: subs.length, failed: 0 };
  }
  const wp = await webpush(), v = await vapidKeys();
  const opts = { TTL: ttl || 900, urgency: "high", timeout: 6000,
    vapidDetails: { subject: "mailto:" + MAIL_REPLY_TO, publicKey: v.publicKey, privateKey: v.privateKey } };
  const body = JSON.stringify(payload);
  await Promise.all(subs.map(async s => {
    try { await wp.sendNotification({ endpoint: s.e, keys: s.k }, body, opts); sent++; }
    catch (e) {
      failed++;
      const c = e && e.statusCode;
      if (c === 404 || c === 410) await kv(["HDEL", pushKey(space, tid), s.f]).catch(() => {});
      else console.error("push failed:", c || (e && e.message));
    }
  }));
  return { sent, failed };
}
// The core model (app-core.js) runs here too, so alerts follow exactly the
// courts and running order the pages show.
let TMODEL = null;
async function tmodel() {
  if (TMODEL) return TMODEL;
  const fs = await import("node:fs"), vm = await import("node:vm");
  const src = fs.readFileSync(new URL("../app-core.js", import.meta.url), "utf8");
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(src, ctx, { filename: "app-core.js" });
  TMODEL = ctx.window.TModel;
  return TMODEL;
}
// Everyone in the tournament: name key -> display name. With the waitlist too.
function tourPeople(tour, withWait) {
  const out = new Map(), add = n => { const k = pNorm(n); if (k && !out.has(k)) out.set(k, String(n).trim()); };
  for (const ev of tour.events || []) {
    const mix = ev.format === "mixer";
    for (const tm of ev.teams || []) {
      const ps = (tm.players || []).filter(Boolean);
      (mix ? [ps[0] || tm.name] : (ps.length ? ps : [tm.name])).forEach(add);
    }
    if (withWait) for (const w of ev.waitlist || []) ((w.players || []).filter(Boolean).length ? w.players : [w.name]).forEach(add);
  }
  return out;
}
function rowSides(r) {
  const m = r.m, ev = r.ev;
  if (ev.format === "mixer") return [(m.pa || []).filter(Boolean), (m.pb || []).filter(Boolean)];
  const side = nm => { const tm = (ev.teams || []).find(x => x.name === nm); const ps = tm ? (tm.players || []).filter(Boolean) : []; return ps.length ? ps : [nm]; };
  return [side(m.teamA), side(m.teamB)];
}
// Which day of the tournament alerts follow: the day the organizer started them
// on, or a later day once a game of that day has a score.
function alertDay(rows, st) {
  let d = Number(st.day) || 0;
  rows.forEach(r => { if (r.m.status !== "upcoming" && r.day > d) d = r.day; });
  return d;
}
function firstOpenDay(rows) {
  const r = rows.find(x => x.m.status !== "done");
  return r ? r.day : 0;
}
async function runAlerts(space, db, tid) {
  try {
    const st = db.alerts && db.alerts[tid];
    if (!st || !st.on) return;
    const tour = (db.tournaments || []).find(x => x.id === tid);
    if (!tour || tour.locked || tour.archived) return;
    const subs = await readSubs(space, tid);
    if (!subs.length) return;
    const TM = await tmodel();
    const rows = TM.master(JSON.parse(JSON.stringify(tour)));
    const cn = TM.courtsOf(tour), day = alertDay(rows, st);
    const queues = new Map();
    rows.forEach(r => {
      if (r.day !== day || r.m.status === "done" || r.m.ready === false || !r.m.teamA || !r.m.teamB) return;
      const c = cn.length ? r.courtIdx : -1;
      if (!queues.has(c)) queues.set(c, []);
      queues.get(c).push(r);
    });
    const cands = [];
    queues.forEach((q, c) => {
      if (c === -1) q.slice(0, 4).forEach(r => cands.push({ kind: "soon", r }));
      else { if (q[0]) cands.push({ kind: "now", r: q[0] }); if (q[1]) cands.push({ kind: "deck", r: q[1] }); }
    });
    if (!cands.length) return;
    const sent = new Set((await kv(["SMEMBERS", sentKey(space, tid)])) || []);
    const typeName = id => { const x = (db.eventTypes || []).find(y => y.id === id); return x ? x.name : ""; };
    const url = "/" + (space.org || "") + "?t=" + encodeURIComponent(tid) + "&tab=me";
    // Players in a game that is up now hear about their next game when that one ends.
    const busy = new Set();
    cands.forEach(c => { if (c.kind === "now") rowSides(c.r).flat().forEach(n => busy.add(pNorm(n))); });
    let fresh = !sent.size;
    for (const { kind, r } of cands) {
      const m = r.m, gid = kind + ":" + sha([r.key, m.teamA, m.teamB].join("|")).slice(0, 16);
      const [a, b] = rowSides(r);
      const who = [...new Set([...a, ...b].map(pNorm))].filter(n => !(kind === "deck" && busy.has(n)));
      const to = [];
      for (const n of who) {
        const id = gid + ":" + sha(n).slice(0, 8);
        if (sent.has(id)) continue;
        const mine = subs.filter(s => s.n === n);
        // Already playing, or no phone: nothing to send, but don't send it later either.
        if (kind === "now" && m.status === "live") { if (mine.length) await kv(["SADD", sentKey(space, tid), id]); continue; }
        if (!mine.length) continue;
        if (Number(await kv(["SADD", sentKey(space, tid), id])) !== 1) continue;   // another save sent it
        if (fresh) { await kv(["EXPIRE", sentKey(space, tid), 14 * 24 * 3600]); fresh = false; }
        to.push(...mine);
      }
      if (!to.length) continue;
      const court = r.courtName || "", div = typeName(r.ev.eventTypeId);
      const game = "Game #" + m.no, match = a.join(" & ") + " vs " + b.join(" & ");
      const title = kind === "now" ? "You\u2019re up! " + game + (court ? " \u00b7 " + court : "")
        : kind === "deck" ? "On deck: " + game + (court ? " \u00b7 " + court : "")
        : "Get ready: " + game;
      const lead = kind === "now" ? (court ? "Head to " + court + " now." : "Your game is next.")
        : kind === "deck" ? "You play next" + (court ? " on " + court : "") + ", after the game now on court."
        : "Your game is coming up soon.";
      await pushTo(space, tid, to, { title, body: lead + "\n" + match + (div ? " \u00b7 " + div : ""), url, tag: "dc-" + tid + "-" + r.key }, kind === "now" ? 600 : 1800);
    }
  } catch (e) { console.error("alerts failed:", e && e.message); }
}
// Organizer messages: everyone in the tournament, a division or the waitlist.
function audience(tour, to) {
  if (to === "wait") {
    const out = new Map();
    for (const ev of tour.events || []) for (const w of ev.waitlist || []) ((w.players || []).filter(Boolean).length ? w.players : [w.name]).forEach(n => { const k = pNorm(n); if (k && !out.has(k)) out.set(k, String(n).trim()); });
    return out;
  }
  if (to && to !== "all") {
    const ev = (tour.events || []).find(e => e.id === to);
    return ev ? tourPeople({ events: [ev] }, false) : null;
  }
  return tourPeople(tour, false);
}
// Email for each name: the newest signed waiver in this tournament, then the
// club's player list (and, for an inter-club, the member clubs' lists).
async function emailsFor(space, db, tour, names) {
  const ok = e => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(e || "");
  const out = new Map(), lists = [db.players || []];
  if (space.rec && space.rec.inter && (space.rec.members || []).length) {
    const raws = (await kv(["MGET", ...space.rec.members.map(s => "org:" + s + ":db")])) || [];
    raws.forEach(x => { try { const d = x ? JSON.parse(x) : null; if (d && Array.isArray(d.players)) lists.push(d.players); } catch { /* skip */ } });
  }
  const wv = [...(tour.waivers || [])].sort((x, y) => (y.at || 0) - (x.at || 0));
  for (const [k] of names) {
    const w = wv.find(x => pNorm(x.player) === k && ok(x.email));
    if (w) { out.set(k, String(w.email).trim()); continue; }
    for (const l of lists) {
      const p = l.find(x => normName(x && x.name) === normName(k) && ok(x.email));
      if (p) { out.set(k, String(p.email).trim()); break; }
    }
  }
  return out;
}
async function sendMany(list, fromName, replyTo) {
  if (!list.length) return { sent: 0, failed: 0 };
  let sent = 0, failed = 0;
  if (MAIL_OUTBOX) {
    for (const m of list) (await sendMail({ ...m, fromName, replyTo })) ? sent++ : failed++;
    return { sent, failed };
  }
  if (RESEND_KEY) {
    // One request per 100 emails; each player still gets their own email.
    const rs = await resend(), rt = cleanReply(replyTo);
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100);
      try {
        const r = await inTime(rs.batch.send(chunk.map(m => ({ from: MAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text, replyTo: rt }))), 20000);
        if (r && r.error) { failed += chunk.length; console.error("email batch failed:", r.error.name || "", r.error.message || ""); }
        else sent += chunk.length;
      } catch (e) { failed += chunk.length; console.error("email batch failed:", e && e.message); }
    }
    return { sent, failed };
  }
  if (!(GMAIL_USER && GMAIL_PASS)) return { sent: 0, failed: list.length };
  const nodemailer = (await import("nodemailer")).default;
  const tx = nodemailer.createTransport({ service: "gmail", pool: true, maxConnections: 2, maxMessages: 200, auth: { user: GMAIL_USER, pass: GMAIL_PASS }, connectionTimeout: 8000, socketTimeout: 15000 });
  const from = '"' + String(fromName || "DinkCup").replace(/["\r\n]/g, "") + '" <' + GMAIL_USER + '>';
  await Promise.all(list.map(m => tx.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, replyTo: cleanReply(replyTo) })
    .then(() => { sent++; }, e => { failed++; console.error("email failed:", e && e.message); })));
  tx.close();
  return { sent, failed };
}
const MSG_PER_DAY = 20, MSG_MAX_PEOPLE = 250;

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

// ---- spaces: the original store, or one organization's store ----------------
// Every key a request touches comes from its space, so organizations never
// share data, save stamps, backups, limits or email caps. The original store's
// keys are exactly the ones used before organizations existed.
function legacySpace() {
  return { org: null, name: "", dbKey: DB_KEY, stampKey: STAMP_KEY, backupPrefix: "hom:backup:", keyPrefix: "hom:", rec: null };
}
function orgSpace(rec) {
  const p = "org:" + rec.slug + ":";
  return { org: rec.slug, name: rec.name, dbKey: p + "db", stampKey: p + "updated", backupPrefix: p + "backup:", keyPrefix: p, rec };
}
const freshOrgDb = () => ({ v: 3, tournaments: [], eventTypes: DEFAULT_TYPES.map(t => ({ ...t })), directors: [], themes: [], players: [], defaultId: null });

// ---- Player Master (one list per club) ---------------------------------------
// Teams keep their players' names (every screen uses them) plus, in step, the ids
// of the club's player records: team.pids[i] belongs to team.players[i]. Every save
// of a club links each name to a record, matched ignoring capitals, accents and
// punctuation ("José Castillo" = "jose castillo"), and creates a record for a new
// name. Contact details and rating live only on the record and only organizers see them.
const normName = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Waiver checks.
// A typed signature must be the signer's own name: same first and last word, every
// word of the name in order (a middle name or initial in between is fine).
function sigMatches(sig, name) {
  const s = normName(sig).split(" ").filter(Boolean), n = normName(name).split(" ").filter(Boolean);
  if (!s.length || !n.length || s[0] !== n[0] || s[s.length - 1] !== n[n.length - 1]) return false;
  let i = 0; for (const w of s) if (i < n.length && w === n[i]) i++;
  return i === n.length;
}
const emailKey = e => String(e || "").trim().toLowerCase();
const phoneKey = p => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : ""; };
// Other players (club list and any waiver in the club) already using this email or phone.
function contactClash(db, player, email, phone) {
  const me = normName(player), em = emailKey(email), ph = phoneKey(phone);
  const hit = { email: new Set(), phone: new Set() };
  const look = (who, e, p) => {
    if (!who || normName(who) === me) return;
    if (em && emailKey(e) === em) hit.email.add(String(who));
    if (ph && phoneKey(p) === ph) hit.phone.add(String(who));
  };
  (db.players || []).forEach(p => look(p.name, p.email, p.phone));
  (db.tournaments || []).forEach(t => (t.waivers || []).forEach(w => { if (w && !w.paper) look(w.player, w.email, w.phone); }));
  return hit;
}
// Emailed waiver codes: one per player per tournament, 15 minutes, 5 tries.
const WV_CODE_TTL = 15 * 60, WV_CODE_TRIES = 5;
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const wvCodeKey = (space, tourId, player) => space.keyPrefix + "wvcode:" + String(tourId).slice(0, 40) + ":" + sha(normName(player)).slice(0, 32);
const wvCodeHash = (key, code) => sha(key + "|" + code);
const RATING_RE = /^(?:[1-7](?:\.\d{1,3})?|8(?:\.0{1,3})?)$/;
function eachEntry(db, fn) {
  for (const t of db.tournaments || []) for (const e of t.events || [])
    for (const r of [...(e.teams || []), ...(e.waitlist || [])]) fn(r, e, t);
}
function linkPlayers(db) {
  db.players = Array.isArray(db.players) ? db.players : [];
  const byId = new Map(db.players.map(p => [p.id, p])), byName = new Map();
  db.players.forEach(p => { const k = normName(p.name); if (k && !byName.has(k)) byName.set(k, p); });
  const resolve = (name, pid) => {
    const k = normName(name); if (!k) return null;
    const cur = pid && byId.get(pid);
    if (cur && normName(cur.name) === k) return cur;
    let p = byName.get(k);
    if (!p) {
      p = { id: rid("pl"), name: String(name).trim().slice(0, 40), created: Date.now() };
      db.players.push(p); byId.set(p.id, p); byName.set(k, p);
    }
    return p;
  };
  eachEntry(db, r => {
    const ps = Array.isArray(r.players) ? r.players : [];
    r.pids = ps.map((n, i) => { const p = resolve(n, Array.isArray(r.pids) ? r.pids[i] : ""); return p ? p.id : ""; });
  });
}
// Contact details are never copied from waivers automatically: a waiver can carry
// someone else's details (a wrong name picked, a phone's auto-fill). Organizers see
// each player's waiver details on the player's page and choose what to keep.
// This finds details that match any waiver's, for the one-time clean-up of the
// copies an earlier version made.
const WAIVER_FIELDS = ["email", "phone", "ecName", "ecPhone"];
function clearWaiverCopies(db) {
  const seen = {}; WAIVER_FIELDS.forEach(k => { seen[k] = new Set(); });
  for (const t of db.tournaments || []) for (const w of t.waivers || []) if (w) WAIVER_FIELDS.forEach(k => { if (w[k]) seen[k].add(String(w[k]).trim().toLowerCase()); });
  let players = 0, fields = 0;
  for (const p of db.players || []) {
    let hit = false;
    WAIVER_FIELDS.forEach(k => { if (p[k] && seen[k].has(String(p[k]).trim().toLowerCase())) { delete p[k]; fields++; hit = true; } });
    if (hit) players++;
  }
  return { players, fields };
}
// Every place a player's name is written gets the target's name: teams and waitlists
// (by id), automatic team names, byes, mixer schedules and waivers (by any spelling used).
function retargetPlayer(db, fromIds, target) {
  const norms = new Set();
  (db.players || []).forEach(p => { if (fromIds.has(p.id)) norms.add(normName(p.name)); });
  eachEntry(db, r => (r.players || []).forEach((n, i) => { if (Array.isArray(r.pids) && fromIds.has(r.pids[i])) norms.add(normName(n)); }));
  norms.delete("");
  const swap = v => (typeof v === "string" && norms.has(normName(v)) ? target.name : v);
  const deep = v => Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : swap(v);
  for (const t of db.tournaments || []) {
    for (const e of t.events || []) {
      const auto = e.format === "mixer" || t.requireTeamName === false;
      for (const r of [...(e.teams || []), ...(e.waitlist || [])]) {
        const before = r.name;
        r.players = (r.players || []).map((n, i) => {
          const hit = (Array.isArray(r.pids) && fromIds.has(r.pids[i])) || norms.has(normName(n));
          if (hit) { if (!Array.isArray(r.pids)) r.pids = []; r.pids[i] = target.id; return target.name; }
          return n;
        });
        if (auto && r.players.length) {
          r.name = r.players.join(" / ");
          if (Array.isArray(e.byeTeams)) e.byeTeams = e.byeTeams.map(b => b === before ? r.name : b);
        }
      }
      if (e.mixSched) e.mixSched = deep(e.mixSched);
    }
    if (Array.isArray(t.waivers)) t.waivers.forEach(w => { if (w && norms.has(normName(w.player))) w.player = target.name; });
  }
}

// Each record read from KV remembers where it came from and the save stamp it
// was read at; writeRecord only saves if nobody else has saved since
// (compare-and-set), else it throws a conflict and the request is replayed.
const BASE = new WeakMap();
class SaveConflict extends Error { constructor() { super("save conflict"); this.conflict = true; } }

async function readDb(space) {
  space = space || legacySpace();
  // One MGET so the data and its stamp are read at the same instant.
  const [raw, stamp] = (await kv(["MGET", space.dbKey, space.stampKey])) || [null, null];
  if (raw == null) {
    // Nothing stored. Only seed a brand-new store: if a save stamp exists, data was
    // there before and has gone missing — refuse rather than overwrite with a seed.
    if (stamp != null) throw new Error("stored data is missing; not reseeding (restore a backup)");
    const db = space.org ? freshOrgDb() : migrate(await kv(["GET", LEGACY_KEY]));
    BASE.set(db, { space, stamp: null });
    await writeDb(db);
    return { db, t: Number(BASE.get(db).stamp) || Date.now() };
  }
  let db;
  try { db = JSON.parse(raw); } catch { db = null; }
  // Unreadable or malformed data is never replaced automatically.
  if (!db || !Array.isArray(db.tournaments)) throw new Error("stored data is unreadable; not overwriting it (restore a backup)");
  BASE.set(db, { space, stamp });
  if (db.v !== 3) { upgrade(db); await writeDb(db); }
  // A club without a player list yet gets one built from its tournaments.
  if (space.org && !Array.isArray(db.players)) {
    linkPlayers(db);
    if (!READ_ONLY) await writeDb(db);
  }
  return { db, t: Number(BASE.get(db).stamp) || 0 };
}

// Hide results passcodes, waiver details and directors' emails from anyone but the organizer.
function pub(db, isAdmin) {
  if (isAdmin) return db;
  return { ...db,
    // Directors' emails are private: the public only sees their names.
    directors: (db.directors || []).map(d => ({ id: d.id, first: d.first, last: d.last })),
    // Club players: names only. Contact details and ratings are for organizers.
    players: (db.players || []).map(p => ({ id: p.id, name: p.name })),
    tournaments: (db.tournaments || []).map(x => { const { scorePin, waivers, partners, ...rest } = x; return { ...rest, partners: (partners || []).map(({ kh, ...pp }) => pp), waivers: (waivers || []).map(w => ({ player: w.player, at: w.at, paper: !!w.paper })) }; }) };
}

// Atomic compare-and-set save. Also keeps one backup per day (UTC): the first
// save of a day copies the previous data to hom:backup:YYYY-MM-DD for 30 days.
const SAVE_LUA = `
local cur = redis.call('GET', KEYS[2])
if (cur or '') ~= ARGV[1] then return 0 end
local old = redis.call('GET', KEYS[1])
if old and redis.call('EXISTS', KEYS[3]) == 0 then
  redis.call('SET', KEYS[3], old, 'EX', 2592000)
end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
return 1`;
// Saves any record read through readDb/readOrgs back to where it came from.
async function writeRecord(obj, dataKey, stampKey, backupPrefix) {
  if (READ_ONLY) throw new Error("read-only deployment: not saving");
  if (!BASE.has(obj)) throw new Error("writeRecord: record was not read first");
  const base = BASE.get(obj).stamp;
  const t = Math.max(Date.now(), (Number(base) || 0) + 1);
  const backupKey = backupPrefix + new Date().toISOString().slice(0, 10);
  const ok = await kv(["EVAL", SAVE_LUA, "3", dataKey, stampKey, backupKey, base == null ? "" : String(base), JSON.stringify(obj), String(t)]);
  if (Number(ok) !== 1) throw new SaveConflict();
  BASE.get(obj).stamp = String(t);
  return t;
}
async function writeDb(db) {
  if (!BASE.has(db)) throw new Error("writeDb: db was not read first");
  const sp = BASE.get(db).space;
  if (sp.org) linkPlayers(db);
  return writeRecord(db, sp.dbKey, sp.stampKey, sp.backupPrefix);
}

// ---- the organization list (dc:orgs) ---------------------------------------
async function readOrgs() {
  const [raw, stamp] = (await kv(["MGET", ORGS_KEY, ORGS_STAMP])) || [null, null];
  let reg = null;
  if (raw != null) { try { reg = JSON.parse(raw); } catch { reg = null; } if (!reg || !Array.isArray(reg.orgs)) throw new Error("organization list is unreadable; not overwriting it"); }
  else if (stamp != null) throw new Error("organization list is missing; not recreating it (restore a backup)");
  reg = reg || { v: 1, orgs: [] };
  BASE.set(reg, { stamp });
  return reg;
}
const writeOrgs = reg => writeRecord(reg, ORGS_KEY, ORGS_STAMP, "dc:orgs:backup:");
// An inter-club ("inter") club runs tournaments between its member clubs. The page
// gets the member clubs' names; their player lists come from ?roster=1 (names only).
const orgPublic = (o, reg) => ({ slug: o.slug, name: o.name, city: o.city || "", state: o.state || "",
  ...(o.inter ? { inter: true, members: (o.members || []).map(s => { const m = reg && reg.orgs.find(x => x.slug === s); return { slug: s, name: m ? m.name : s }; }) } : {}) });
const orgForAdmin = o => ({ ...orgPublic(o), inter: !!o.inter, members: o.inter ? (o.members || []).slice() : [],
  listed: o.listed !== false, disabled: !!o.disabled, hasPasscode: !!o.pass, created: o.created || "" });
// Member clubs' player names (names only: contact details never leave a club).
async function memberRosters(space) {
  const mem = (space && space.rec && space.rec.inter && space.rec.members) || [];
  if (!mem.length) return [];
  const raws = (await kv(["MGET", ...mem.map(s => "org:" + s + ":db")])) || [];
  return mem.map((s, i) => {
    let d = null; try { d = raws[i] ? JSON.parse(raws[i]) : null; } catch { d = null; }
    const m = space.reg && space.reg.orgs.find(o => o.slug === s);
    const names = [...new Set(((d && d.players) || []).map(p => String((p && p.name) || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return { slug: s, name: m ? m.name : s, players: names };
  });
}
// Inter-club registration: the team's club must be a member club, and no player may be
// on another member club's list (both players play for the same club). Guests (on no
// list) are fine. Names are saved with their club's spelling.
async function interCheck(space, clubIn, names) {
  if (!space || !space.rec || !space.rec.inter) return { club: "", names };
  const club = String(clubIn || "").trim().toLowerCase();
  if (!(space.rec.members || []).includes(club)) return { error: "choose the club you play for" };
  const ros = await memberRosters(space), mine = ros.find(r => r.slug === club) || { players: [] };
  const out = [], guests = [];
  for (const n of names) {
    const k = normName(n), own = mine.players.find(x => normName(x) === k);
    if (own) { out.push(own); continue; }
    const other = ros.find(r => r.slug !== club && r.players.some(x => normName(x) === k));
    if (other) return { error: n + " plays for " + other.name + " \u2014 both players must be from the same club" };
    out.push(n); guests.push(n);
  }
  return { club, names: out, guests };
}
// Guests who registered for an inter-club tournament are added to the player list of
// the club they picked, marked "review" so that club's organizers can keep, fix or
// delete them. Names only. Runs after the registration is saved; a failure here
// never undoes the registration.
async function addGuestsToClub(space, club, guests, tourName) {
  if (!club || !guests || !guests.length || !space.reg) return 0;
  const rec = space.reg.orgs.find(o => o.slug === club && !o.inter); if (!rec) return 0;
  const msp = orgSpace(rec);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { db: mdb } = await readDb(msp);
      mdb.players = Array.isArray(mdb.players) ? mdb.players : [];
      let added = 0;
      guests.forEach(n => {
        const name = String(n || "").trim().slice(0, 40), k = normName(name);
        if (!k || mdb.players.some(p => normName(p.name) === k)) return;
        mdb.players.push({ id: rid("pl"), name, created: Date.now(),
          review: { from: String(space.name || "").slice(0, 80), org: space.org, tour: String(tourName || "").slice(0, 80), at: Date.now() } });
        added++;
      });
      if (!added) return 0;
      await writeDb(mdb);
      return added;
    } catch (e) {
      if (!(e instanceof SaveConflict)) { console.error("adding guests to " + club + " failed:", e && e.message); return 0; }
    }
  }
  return 0;
}
// Pool for a new team. In an inter-club tournament, keep teams of the same club apart:
// among the pools that keep sizes even, take the one with fewest teams of that club.
function pickPool(ev, club) {
  const pc = Math.max(1, ev.poolCount || 1), counts = new Array(pc).fill(0), same = new Array(pc).fill(0);
  (ev.teams || []).forEach(t => { const p = Math.min(pc - 1, Math.max(0, t.pool || 0)); counts[p]++; if (club && t.club === club) same[p]++; });
  const min = Math.min(...counts);
  let best = -1;
  for (let i = 0; i < pc; i++) {
    if (club ? counts[i] > min + 1 : counts[i] !== min) continue;
    if (best < 0 || same[i] < same[best] || (same[i] === same[best] && counts[i] < counts[best])) best = i;
  }
  return Math.max(0, best);
}

// ---- passcodes ----------------------------------------------------------------
// Organization passcodes are stored only as a salted scrypt hash. A small
// per-instance cache avoids re-hashing on every poll; it keys on a digest,
// never on the passcode itself.
function hashPass(pin) {
  const salt = crypto.randomBytes(16);
  return "s1$" + salt.toString("hex") + "$" + crypto.scryptSync(pin, salt, 32).toString("hex");
}
const passCache = new Map();
function passMatches(stored, pin) {
  if (!stored || !pin) return false;
  const ck = crypto.createHash("sha256").update(stored + "\u0000" + pin).digest("hex");
  if (passCache.has(ck)) return passCache.get(ck);
  const parts = String(stored).split("$");
  let ok = false;
  if (parts.length === 3 && parts[0] === "s1") {
    const want = Buffer.from(parts[2], "hex");
    const got = crypto.scryptSync(pin, Buffer.from(parts[1], "hex"), want.length || 32);
    ok = want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  if (passCache.size > 500) passCache.clear();
  passCache.set(ck, ok);
  return ok;
}
// Constant-time comparison for passcodes kept in environment variables.
function sameSecret(a, b) {
  if (!a || !b) return false;
  const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
// Is pin this space's organizer passcode? (The administrator passcode is judged separately.)
const isOrganizerCode = (space, pin) => space.org ? passMatches(space.rec && space.rec.pass, pin) : (!!PIN && sameSecret(pin, PIN));

const clampScore = n => Math.max(0, Math.min(99, parseInt(n, 10) || 0));
const clean = (s, max) => String(s == null ? "" : s).slice(0, max).trim();
const slug = s => clean(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
// Ids: a time part and 8 random characters (from the crypto source), so records
// created in the same instant never share an id.
const rid = p => p + Date.now().toString(36).slice(-4) + crypto.randomBytes(6).toString("base64").replace(/[^a-z0-9]/gi, "").toLowerCase().padEnd(8, "0").slice(0, 8);

function sanitizeEvent(body, existing, requireTeamName) {
  const mixer = body.format === "mixer";
  if (mixer) requireTeamName = false;
  const teams = Array.isArray(body.teams) ? body.teams.slice(0, 32).map((t, i) => {
    const players = (Array.isArray(t && t.players) ? t.players : []).slice(0, 2).map(p => clean(p, 40)).filter(Boolean);
    return {
      name: requireTeamName === false ? (players.join(" / ") || `Entry ${i + 1}`) : (clean(t && t.name, 40) || `Team ${i + 1}`),
      players,
      pool: Math.max(0, Math.min(7, parseInt(t && t.pool, 10) || 0)),
      registered: t && t.registered ? Number(t.registered) || 0 : 0,
      ...(t && SLUG_RE.test(String(t.club || "")) ? { club: String(t.club) } : {})
    };
  }) : [];
  return {
    id: existing ? existing.id : rid("ev"),
    eventTypeId: slug(body.eventTypeId || "mixed-doubles"),
    date: clean(body.date, 10),
    endDate: clean(body.endDate, 10),
    time: clean(body.time, 5),
    format: body.format === "elim" || mixer ? body.format : "pools",
    mixRounds: Math.max(1, Math.min(30, parseInt(body.mixRounds, 10) || 6)),
    mixGames: Math.max(1, Math.min(30, parseInt(body.mixGames, 10) || 5)),
    mixSched: existing && existing.mixSched ? existing.mixSched : null,
    advancePerBracket: Math.max(1, Math.min(16, parseInt(body.advancePerBracket, 10) || 1)),
    // How many times each pair in a pool plays (pool play only; 1 = single round robin).
    poolRepeat: body.format === "elim" || mixer ? 1 : Math.max(1, Math.min(4, parseInt(body.poolRepeat, 10) || 1)),
    regOpen: body.regOpen !== false,
    maxTeams: Math.max(0, Math.min(32, parseInt(body.maxTeams, 10) || 0)),
    crossClub: !mixer && body.format !== "elim" && !!body.crossClub,
    elimType: body.format === "elim" && (body.elimType === "double" || body.elimType === "cons") ? body.elimType : "single",
    deReset: body.deReset !== false,
    poolCount: mixer || (body.format !== "elim" && body.crossClub) || (body.format === "elim" && (body.elimType === "double" || body.elimType === "cons")) ? 1 : Math.max(1, Math.min(8, parseInt(body.poolCount, 10) || 1)),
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

// Dates: the tournament ends on or after its start day, and each division starts and
// ends within the tournament's days (a division ends on or after it starts).
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function datesErr(t, db) {
  const day = d => DAY_RE.test(String(d || "")) ? String(d) : "";
  const s = day(t.date), e = day(t.endDate) || s;
  if (s && day(t.endDate) && day(t.endDate) < s) return "The tournament's end date can't be before its start date.";
  for (const ev of t.events || []) {
    const ty = ((db && db.eventTypes) || []).find(x => x.id === ev.eventTypeId), nm = ty ? ty.name : "A division";
    const ds = day(ev.date), de = day(ev.endDate);
    if (s && ds && ds < s) return nm + ": the division can't start before the tournament starts.";
    if (e && ds && ds > e) return nm + ": the division can't start after the tournament ends.";
    if (e && de && de > e) return nm + ": the division can't end after the tournament ends.";
    if (ds && de && de < ds) return nm + ": the division's end date can't be before its start date.";
  }
  return "";
}
function cleanClubScore(x) {
  if (!x || typeof x !== "object") return null;
  const n = (v, d, max) => { const f = Number(v); return Number.isFinite(f) ? Math.max(0, Math.min(max, Math.round(f * 2) / 2)) : d; };
  const p = Array.isArray(x.p) ? x.p : [];
  return { p: [n(p[0], 10, 100), n(p[1], 7, 100), n(p[2], 5, 100), n(p[3], 3, 100)], win: n(x.win, 1, 10) };
}
function sanitizeTournament(body, existing, organizerCode) {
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
    playerScoring: body.playerScoring == null ? !!(existing && existing.playerScoring) : !!body.playerScoring,
    scorePin: (() => { const p = String(body.scorePin == null ? (existing ? existing.scorePin || "" : "") : body.scorePin).trim(); return /^\d{4,12}$/.test(p) && !(organizerCode && organizerCode(p)) ? p : ""; })(),
    events: events.length ? events : prev,
    requireTeamName,
    waiverOn: body.waiverOn !== false,
    // Inter-club scoring: points for 1st-4th in each division, plus points per match won.
    clubScore: cleanClubScore(body.clubScore != null ? body.clubScore : existing && existing.clubScore),
    waiverText: String(body.waiverText == null ? (existing ? existing.waiverText || "" : "") : body.waiverText).slice(0, 12000).trim(),
    // Set when the club's waiver was locked in at the first signature; kept while the text is unchanged.
    waiverFromClub: !!(existing && existing.waiverFromClub && existing.waiverText &&
      String(body.waiverText == null ? existing.waiverText : body.waiverText).slice(0, 12000).trim() === existing.waiverText),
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

// ---- passcode guess limits ---------------------------------------------------
// Wrong passcodes are counted in KV. Limits:
//   per device (IP)            10 wrong in 15 min  -> that device gets 429 for any passcode
//   per tournament results pin 50 wrong in 1 hour  -> that tournament's results passcode is paused
//   organizer passcode, total  1000 wrong in 24 h  -> organizer passcode paused for everyone
// A correct passcode is never counted. Requests without a passcode are never limited.
const LIMITS = { ip: [10, 15 * 60], tour: [50, 60 * 60], all: [1000, 24 * 60 * 60] };
const clientIp = req => String(req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || "").trim().slice(0, 45) || "unknown";
// The per-device count is shared by every organization (and the administrator
// screens), so a guesser can't get fresh tries by switching organizations. The
// organizer and results counts belong to one organization.
const failKeys = (space, ip, tid) => ({ ip: "hom:fail:ip:" + ip, all: space.keyPrefix + "fail:all", tour: tid ? space.keyPrefix + "fail:t:" + String(tid).slice(0, 80) : "" });
async function failCounts(keys) {
  const list = [keys.ip, keys.all].concat(keys.tour ? [keys.tour] : []);
  const r = (await kv(["MGET", ...list])) || [];
  return { ip: Number(r[0]) || 0, all: Number(r[1]) || 0, tour: keys.tour ? Number(r[2]) || 0 : 0 };
}
async function noteFailure(keys, countTour) {
  const bump = async (key, ttl) => { const n = await kv(["INCR", key]); if (Number(n) === 1) await kv(["EXPIRE", key, ttl]); };
  await bump(keys.ip, LIMITS.ip[1]);
  await bump(keys.all, LIMITS.all[1]);
  if (countTour && keys.tour) await bump(keys.tour, LIMITS.tour[1]);
}
// Decides what a passcode grants, applying the limits. tourPin: that tournament's results passcode or "".
// Returns { isAdmin, scoreOk, limited } — limited: true means answer 429.
async function judgePin(space, req, pin, tid, tourPin) {
  if (!pin) return { isAdmin: false, scoreOk: false, limited: false };
  const keys = failKeys(space, clientIp(req), tourPin ? tid : "");
  const c = await failCounts(keys);
  if (c.ip >= LIMITS.ip[0]) return { isAdmin: false, scoreOk: false, limited: true };
  const adminPaused = c.all >= LIMITS.all[0], tourPaused = c.tour >= LIMITS.tour[0];
  // The DinkCup administrator passcode opens every organization (and the original store).
  const adminMatch = isOrganizerCode(space, pin) || sameSecret(pin, ADMIN_PIN), scoreMatch = !!tourPin && sameSecret(pin, tourPin);
  if (adminMatch) return adminPaused ? { isAdmin: false, scoreOk: false, limited: true } : { isAdmin: true, scoreOk: false, limited: false };
  if (scoreMatch) return tourPaused ? { isAdmin: false, scoreOk: false, limited: true } : { isAdmin: false, scoreOk: true, limited: false };
  await noteFailure(keys, !!tourPin);
  return { isAdmin: false, scoreOk: false, limited: false };
}
const TOO_MANY = { error: "Too many wrong passcodes. Wait 15 minutes and try again." };

// ---- limits on the forms anyone can use (no passcode) -------------------------
// Per device (IP), per 10 minutes. Organizers (correct passcode) are not limited.
// Generous enough for a few players sharing one Wi-Fi; they slow down mass fakes.
const OPEN_LIMITS = { register: 8, waitlist: 8, note: 6, signWaiver: 30, waiverCode: 10, joinCode: 10, joinClub: 20, pushSub: 40, pushUnsub: 40, pushTest: 10, scoreReport: 30, checkSelf: 40, partnerAdd: 8, partnerDel: 20 };
const OPEN_WINDOW = 10 * 60;
async function openLimited(space, req, action) {
  const max = OPEN_LIMITS[action];
  if (!max) return false;
  const key = space.keyPrefix + "open:" + action + ":" + clientIp(req);
  const n = Number(await kv(["INCR", key]));
  if (n === 1) await kv(["EXPIRE", key, OPEN_WINDOW]);
  return n > max;
}
const TOO_MANY_OPEN = { error: "Too many requests from this device. Wait a few minutes and try again." };

// Which organization a request is for: ?org=<slug> (or body.org). None = the original store.
function orgParam(req, body) {
  let v = req.query && req.query.org;
  if (v == null && req.url) { try { v = new URL(req.url, "http://x").searchParams.get("org"); } catch { v = null; } }
  if (v == null && body && body.org != null) v = body.org;
  return v == null || v === "" ? null : String(Array.isArray(v) ? v[0] : v).toLowerCase().slice(0, 60);
}
function queryVal(req, name) {
  let v = req.query && req.query[name];
  if (v == null && req.url) { try { v = new URL(req.url, "http://x").searchParams.get(name); } catch { v = null; } }
  return v == null ? "" : String(Array.isArray(v) ? v[0] : v).slice(0, 40);
}
function queryFlag(req, name) {
  let v = req.query && req.query[name];
  if (v == null && req.url) { try { v = new URL(req.url, "http://x").searchParams.get(name); } catch { v = null; } }
  return v != null && v !== "" && v !== "0";
}
// Resolves the space, or answers 404 and returns null.
async function resolveSpace(req, res, body) {
  const slugIn = orgParam(req, body);
  if (slugIn == null) return legacySpace();
  if (!SLUG_RE.test(slugIn)) { res.status(404).json({ error: "No such club" }); return null; }
  const reg = await readOrgs();
  const rec = reg.orgs.find(o => o.slug === slugIn);
  if (!rec) { res.status(404).json({ error: "No such club" }); return null; }
  // A disabled club opens only with the DinkCup administrator passcode. Wrong
  // tries count against the same limits as every other passcode.
  if (rec.disabled) {
    const pin = String((req.method === "GET" ? req.headers["x-pin"] : body && body.pin) || "").slice(0, 16);
    const g = pin ? await judgeAdmin(req, pin) : { ok: false, limited: false };
    if (g.limited) { res.status(429).json(TOO_MANY); return null; }
    if (!g.ok && pin && req.method !== "GET") { res.status(401).json({ error: "bad passcode" }); return null; }
    if (!g.ok) { res.status(403).json({ error: "This club is not available right now.", disabled: true }); return null; }
  }
  const sp = orgSpace(rec); sp.reg = reg;
  return sp;
}

export default async function (req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      // The public list of organizations, for the landing page.
      if (queryFlag(req, "orgs")) {
        const reg = await readOrgs();
        return res.status(200).json({ orgs: reg.orgs.filter(o => o.listed !== false && !o.disabled).map(o => orgPublic(o, reg)).sort((a, b) => a.name.localeCompare(b.name)) });
      }
      // The public half of the push key, for phones turning on game alerts.
      if (queryFlag(req, "vapid")) return res.status(200).json({ key: (await vapidKeys()).publicKey });
      const space = await resolveSpace(req, res, null);
      if (!space) return;
      if (!space.org) {
        const moved = await kv(["GET", MOVED_KEY]);
        if (moved) return res.status(200).json({ moved: String(moved) });
      }
      const { db, t } = await readDb(space);
      // Inter-club: member clubs' player names, asked for once when the page opens.
      if (queryFlag(req, "roster")) {
        if (!space.org || !space.rec.inter) return res.status(404).json({ error: "not an inter-club" });
        return res.status(200).json({ clubs: await memberRosters(space) });
      }
      // Score cards: when a club keeps them private, a shared card link carries the
      // player's card key; this says whether the key is right (nothing else).
      if (queryFlag(req, "card")) {
        const p = space.org && (db.players || []).find(x => x.id === queryVal(req, "card"));
        const k = queryVal(req, "k");
        const ok = !!(p && p.cardKey && k && k.length === p.cardKey.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(p.cardKey)));
        return res.status(200).json({ ok });
      }
      const org = space.org ? orgPublic(space.rec, space.reg) : undefined;
      // Previews only ever get the public view, and touch no counters.
      if (READ_ONLY) return res.status(200).json({ t, db: pub(db, false), org, readOnly: true });
      // A wrong x-pin just gets the public view, but it counts as a wrong guess.
      const g = await judgePin(space, req, String(req.headers["x-pin"] || "").slice(0, 16), "", "");
      return res.status(200).json({ t, db: pub(db, g.isAdmin), org });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "method not allowed" });
    }

    // Previews refuse every change before reading anything or counting anything.
    if (READ_ONLY) return res.status(403).json({ error: READ_ONLY_MSG });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const isOrgAdmin = typeof body.action === "string" && ORG_ACTIONS.has(body.action);
    const space = isOrgAdmin ? null : await resolveSpace(req, res, body);
    if (!isOrgAdmin && !space) return;
    if (space && !space.org) {
      const moved = await kv(["GET", MOVED_KEY]);
      if (moved) return res.status(409).json({ error: "This site has moved. Reload the page.", moved: String(moved) });
    }
    // Replay on a save conflict (someone else saved between our read and write).
    for (let attempt = 0; ; attempt++) {
      try { return isOrgAdmin ? await handleOrgAdmin(req, res, body, attempt) : await handlePost(space, req, res, body, attempt); }
      catch (e) {
        if (!(e && e.conflict) || attempt >= 9) throw e;
        await new Promise(r => setTimeout(r, Math.random() * Math.min(1000, 25 * 2 ** attempt)));
      }
    }
  } catch (e) {
    console.error("api/data failed:", e && e.message);
    if (e && e.conflict) return res.status(503).json({ error: "Busy — please try again" });
    return res.status(500).json({ error: "server error" });
  }
}

// ---- DinkCup administrator actions (organizations) ------------------------------
// Only the DINKCUP_ADMIN_PASSCODE may use these. Wrong guesses count against the
// same per-device limit as every other passcode, plus their own daily total.
const ORG_ACTIONS = new Set(["orgCheck", "orgList", "orgCreate", "orgUpdate", "orgSetPasscode", "orgCopyLegacy", "orgDelete"]);
const ADMIN_FAIL_ALL = "dc:fail:admin";
async function judgeAdmin(req, pin) {
  if (!pin) return { ok: false, limited: false };
  const keys = { ip: "hom:fail:ip:" + clientIp(req), all: ADMIN_FAIL_ALL, tour: "" };
  const c = await failCounts(keys);
  if (c.ip >= LIMITS.ip[0]) return { ok: false, limited: true };
  if (sameSecret(pin, ADMIN_PIN)) return c.all >= LIMITS.all[0] ? { ok: false, limited: true } : { ok: true, limited: false };
  await noteFailure(keys, false);
  return { ok: false, limited: false };
}
// A short count of everything in a store, to compare a copy with its original.
function countDb(db) {
  const n = { tournaments: 0, events: 0, teams: 0, results: 0, waivers: 0, notes: 0, eventTypes: 0, directors: 0, themes: 0 };
  if (!db) return n;
  n.tournaments = (db.tournaments || []).length;
  n.eventTypes = (db.eventTypes || []).length; n.directors = (db.directors || []).length; n.themes = (db.themes || []).length;
  for (const t of db.tournaments || []) {
    n.waivers += (t.waivers || []).length; n.notes += (t.notes || []).length;
    for (const e of t.events || []) { n.events++; n.teams += (e.teams || []).length; n.results += Object.keys(e.results || {}).length; }
  }
  return n;
}
async function handleOrgAdmin(req, res, body, attempt) {
  if (!ADMIN_PIN) return res.status(403).json({ error: "Clubs are switched off: DINKCUP_ADMIN_PASSCODE is not set." });
  const g = await judgeAdmin(req, String(body.pin || "").slice(0, 16));
  if (g.limited) return res.status(429).json(TOO_MANY);
  if (!g.ok) return res.status(401).json({ error: "bad passcode" });
  const a = body.action;
  if (a === "orgCheck") return res.status(200).json({ ok: true, role: "dinkcup" });
  const reg = await readOrgs();
  const list = () => reg.orgs.map(orgForAdmin).sort((x, y) => x.name.localeCompare(y.name));
  if (a === "orgList") {
    // Also how many tournaments each organization holds (null = no data saved yet).
    const all = list();
    if (all.length) {
      const raws = (await kv(["MGET", ...all.map(o => "org:" + o.slug + ":db")])) || [];
      all.forEach((o, i) => { let n = null; try { const d = raws[i] ? JSON.parse(raws[i]) : null; n = d && Array.isArray(d.tournaments) ? d.tournaments.length : null; if (d && d.copiedFromOriginal) o.copiedFromOriginal = d.copiedFromOriginal; } catch { n = null; } o.tournaments = n; });
    }
    const legacy = await kv(["GET", DB_KEY]);
    let legacyTours = null; try { const d = legacy ? JSON.parse(legacy) : null; legacyTours = d && Array.isArray(d.tournaments) ? d.tournaments.length : null; } catch { legacyTours = null; }
    return res.status(200).json({ orgs: all, original: { tournaments: legacyTours } });
  }

  const slugIn = clean(body.slug, 60).toLowerCase();
  const rec = reg.orgs.find(o => o.slug === slugIn);
  const passIn = body.passcode == null ? "" : String(body.passcode).trim();
  const badPass = p => !PASS_RE.test(p) ? "The passcode must be 4 to 12 digits." : sameSecret(p, ADMIN_PIN) ? "Use a passcode different from the DinkCup administrator passcode." : "";
  // Member clubs of an inter-club: existing, ordinary clubs, not itself, at least two.
  const memberList = (list, self) => {
    const out = [];
    (Array.isArray(list) ? list : []).forEach(x => { const s = clean(x, 60).toLowerCase(); const m = reg.orgs.find(o => o.slug === s); if (m && !m.inter && s !== self && !out.includes(s)) out.push(s); });
    return out.slice(0, 20);
  };
  const memberOf = s => reg.orgs.filter(o => o.inter && (o.members || []).includes(s)).map(o => o.name);

  if (a === "orgCreate") {
    if (!SLUG_RE.test(slugIn)) return res.status(400).json({ error: "The link name must be 1 to 40 lowercase letters, numbers or dashes." });
    if (RESERVED_SLUGS.has(slugIn)) return res.status(400).json({ error: "That link name is reserved. Choose another." });
    if (rec) return res.status(409).json({ error: "A club already uses that link name." });
    const name = clean(body.name, 80);
    if (!name) return res.status(400).json({ error: "The club needs a name." });
    const pe = badPass(passIn); if (pe) return res.status(400).json({ error: pe });
    // Never hand a new organization someone else's leftover data.
    const left = (await kv(["MGET", "org:" + slugIn + ":db", "org:" + slugIn + ":updated"])) || [];
    if (left[0] != null || left[1] != null) return res.status(409).json({ error: "Data already exists under that link name. Choose another." });
    const inter = !!body.inter, members = inter ? memberList(body.members, slugIn) : [];
    if (inter && members.length < 2) return res.status(400).json({ error: "Pick at least two member clubs." });
    reg.orgs.push({ slug: slugIn, name, city: clean(body.city, 60), state: clean(body.state, 40), listed: body.listed !== false,
      pass: hashPass(passIn), created: new Date().toISOString(), ...(inter ? { inter: true, members } : {}) });
    await writeOrgs(reg);
    return res.status(200).json({ ok: true, org: orgForAdmin(reg.orgs[reg.orgs.length - 1]), orgs: list() });
  }
  if (!rec) return res.status(404).json({ error: "No such club" });
  if (a === "orgUpdate") {
    if (body.name != null) { const nm = clean(body.name, 80); if (!nm) return res.status(400).json({ error: "The club needs a name." }); rec.name = nm; }
    if (body.city != null) rec.city = clean(body.city, 60);
    if (body.state != null) rec.state = clean(body.state, 40);
    if (body.listed != null) rec.listed = !!body.listed;
    if (body.disabled != null) { if (body.disabled) rec.disabled = new Date().toISOString(); else delete rec.disabled; }
    if (body.inter != null || body.members != null) {
      const inter = body.inter != null ? !!body.inter : !!rec.inter;
      if (inter) {
        const by = memberOf(rec.slug);
        if (by.length) return res.status(409).json({ error: "This club is a member of " + by.join(", ") + ", so it can't be an inter-club itself." });
        const members = memberList(body.members != null ? body.members : rec.members, rec.slug);
        if (members.length < 2) return res.status(400).json({ error: "Pick at least two member clubs." });
        rec.inter = true; rec.members = members;
      } else { delete rec.inter; delete rec.members; }
    }
    await writeOrgs(reg);
    return res.status(200).json({ ok: true, org: orgForAdmin(rec), orgs: list() });
  }
  if (a === "orgDelete") {
    // Removes the club and everything filed under it: its data, save stamp,
    // backups and counters. Permanent. The administrator types the link name.
    if (clean(body.confirm, 60).toLowerCase() !== rec.slug) return res.status(400).json({ error: "Type the club\u2019s link name exactly to confirm." });
    if ((await kv(["GET", MOVED_KEY])) === rec.slug) return res.status(409).json({ error: "This club holds the original Hills of Minneola data and the old address forwards to it, so it can\u2019t be deleted here." });
    const keys = []; let cursor = "0";
    do {
      const r = await kv(["SCAN", cursor, "MATCH", "org:" + rec.slug + ":*", "COUNT", "500"]);
      cursor = String(r[0]); keys.push(...(r[1] || []));
    } while (cursor !== "0" && keys.length < 100000);
    for (let i = 0; i < keys.length; i += 200) await kv(["DEL", ...keys.slice(i, i + 200)]);
    reg.orgs = reg.orgs.filter(o => o !== rec);
    reg.orgs.forEach(o => { if (o.inter && Array.isArray(o.members)) o.members = o.members.filter(s => s !== rec.slug); });
    await writeOrgs(reg);
    return res.status(200).json({ ok: true, deleted: rec.slug, keys: keys.length, orgs: list() });
  }
  if (a === "orgSetPasscode") {
    const pe = badPass(passIn); if (pe) return res.status(400).json({ error: pe });
    // A tournament's results passcode must never also be the organizer passcode.
    const cur = await kv(["GET", "org:" + rec.slug + ":db"]);
    let curDb = null; try { curDb = cur ? JSON.parse(cur) : null; } catch { curDb = null; }
    const clash = ((curDb && curDb.tournaments) || []).find(t => t.scorePin && sameSecret(String(t.scorePin), passIn));
    if (clash) return res.status(400).json({ error: "\u201c" + clash.name + "\u201d uses that as its results passcode. Choose a different organizer passcode." });
    rec.pass = hashPass(passIn);
    await writeOrgs(reg);
    return res.status(200).json({ ok: true, org: orgForAdmin(rec) });
  }
  if (a === "orgCopyLegacy") {
    // Copies the original store (hom:db) into an organization that has no data yet.
    // The original is read only, never changed. Returns both counts side by side.
    const sp = orgSpace(rec);
    const [have, stamp] = (await kv(["MGET", sp.dbKey, sp.stampKey])) || [];
    const raw = await kv(["GET", DB_KEY]);
    if (raw == null) return res.status(404).json({ error: "The original store has no data to copy." });
    // Only one organization ever receives the original data.
    const others = reg.orgs.filter(o => o.slug !== rec.slug).map(o => "org:" + o.slug + ":db");
    if (others.length) {
      const raws = (await kv(["MGET", ...others])) || [];
      const taken = raws.some(x => { try { return !!(x && JSON.parse(x).copiedFromOriginal); } catch { return false; } });
      if (taken) return res.status(409).json({ error: "The original data was already copied into another club." });
    }
    let src; try { src = JSON.parse(raw); } catch { src = null; }
    if (!src || !Array.isArray(src.tournaments)) return res.status(500).json({ error: "The original store is unreadable; nothing copied." });
    if (have != null || stamp != null) {
      let cur = null; try { cur = JSON.parse(have); } catch { cur = null; }
      return res.status(409).json({ error: "This club already has data; nothing copied.", original: countDb(src), copy: countDb(cur) });
    }
    const copy = JSON.parse(raw);
    if (copy.v !== 3) upgrade(copy);
    const clash = (copy.tournaments || []).find(t => t.scorePin && passMatches(rec.pass, String(t.scorePin)));
    if (clash) return res.status(409).json({ error: "\u201c" + clash.name + "\u201d has a results passcode equal to this club\u2019s organizer passcode. Change the club\u2019s passcode first; nothing was copied." });
    copy.copiedFromOriginal = new Date().toISOString();
    linkPlayers(copy);
    BASE.set(copy, { space: sp, stamp: null });
    await writeDb(copy);
    await kv(["SET", MOVED_KEY, rec.slug]);
    const back = JSON.parse(await kv(["GET", sp.dbKey]));
    const original = countDb(src), copied = countDb(back);
    return res.status(200).json({ ok: true, same: JSON.stringify(original) === JSON.stringify(copied), original, copy: copied });
  }
  return res.status(400).json({ error: "unknown action" });
}

async function handlePost(space, req, res, body, attempt) {
  {
    const OPEN = new Set(["note", "register", "waitlist", "signWaiver", "waiverCode", "joinCode", "joinClub", "pushSub", "pushUnsub", "pushTest", "scoreReport", "checkSelf", "partnerAdd", "partnerDel"]);   // actions that need no passcode
    const SCORE_ONLY = new Set(["score", "clearScore", "scoreApprove", "scoreReject", "checkSet"]);      // actions a tournament's results passcode may do
    const pin = String(body.pin || "").slice(0, 16);
    const { db } = await readDb(space);
    const organizerCode = p => isOrganizerCode(space, p) || sameSecret(p, ADMIN_PIN);
    const tourPin = (() => { const x = (db.tournaments || []).find(y => y.id === body.tournamentId); return x && /^\d{4,12}$/.test(x.scorePin || "") ? x.scorePin : ""; })();
    const g = await judgePin(space, req, pin, body.tournamentId, tourPin);
    if (g.limited) return res.status(429).json(TOO_MANY);
    const isAdmin = g.isAdmin;
    // Count open-form use once per request (not again on a conflict replay).
    if (OPEN.has(body.action) && !isAdmin && attempt === 0 && await openLimited(space, req, body.action)) return res.status(429).json(TOO_MANY_OPEN);
    if (body.action === "checkScorePin") {
      return g.scoreOk ? res.status(200).json({ ok: true }) : res.status(401).json({ error: "bad passcode" });
    }
    // The page asks here which passcode it was given; it never holds a passcode itself.
    if (body.action === "checkPin") {
      if (isAdmin) return res.status(200).json({ ok: true, role: "admin" });
      if (g.scoreOk) return res.status(200).json({ ok: true, role: "score" });
      return res.status(401).json({ error: "bad passcode" });
    }
    const okPin = isAdmin || (SCORE_ONLY.has(body.action) && g.scoreOk);
    if (!OPEN.has(body.action) && !okPin) {
      return res.status(401).json({ error: "bad passcode" });
    }

    // A results passcode equal to the organizer passcode used to be dropped silently;
    // the page can no longer check this itself, so say so.
    if (body.action === "create" || body.action === "update") {
      const sp = body.tournament && body.tournament.scorePin != null ? String(body.tournament.scorePin).trim() : "";
      if (sp && organizerCode(sp)) return res.status(409).json({ error: "Results passcode must be different from the organizer passcode." });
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

    // ---- club waiver template (organizers) ---------------------------------------------
    // The text every tournament of the club uses unless the tournament has its own.
    // "" means the app's standard waiver.
    // Score cards: players can look up any score card (default), or only organizers and
    // people given a card link can.
    if (a === "clubScoreCards") {
      if (!space.org) return res.status(409).json({ error: "score cards belong to clubs" });
      if (body.on === false) db.scoreCards = false; else delete db.scoreCards;
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    // The key in a player's shared card link (made once, kept).
    if (a === "playerCardLink") {
      if (!space.org) return res.status(409).json({ error: "score cards belong to clubs" });
      const p = (db.players || []).find(x => x.id === clean(body.id, 24));
      if (!p) return res.status(404).json({ error: "no such player" });
      if (!p.cardKey) { p.cardKey = crypto.randomBytes(9).toString("base64url"); await writeDb(db); }
      return res.status(200).json({ key: p.cardKey });
    }
    if (a === "clubWaiver") {
      if (!space.org) return res.status(409).json({ error: "waiver templates belong to clubs" });
      db.waiverTemplate = String(body.text == null ? "" : body.text).slice(0, 12000).trim();
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- club player master list (organizers) ----------------------------------------
    if (a === "playerAdd" || a === "playerUpdate" || a === "playerMerge" || a === "playerDelete" || a === "playerNotDup" || a === "playerClearWaiverCopies" || a === "playerReviewOk") {
      if (!space.org) return res.status(409).json({ error: "player lists belong to clubs" });
      linkPlayers(db);
      const P = db.players, byId = id => P.find(p => p.id === clean(id, 24));
      const fields = () => {
        const out = { name: clean(body.name, 40), email: clean(body.email, 80), phone: clean(body.phone, 30),
          ecName: clean(body.ecName, 60), ecPhone: clean(body.ecPhone, 30), rating: clean(body.rating, 5),
          duprId: clean(body.duprId, 12).replace(/\s+/g, "").toUpperCase() };
        if (!out.name) return [null, "the player needs a name"];
        if (out.duprId && !/^[A-Z0-9]{4,12}$/.test(out.duprId)) return [null, "a DUPR ID is letters and numbers only, like ABC123"];
        if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return [null, "check the email address"];
        if (out.rating && !RATING_RE.test(out.rating)) return [null, "rating must be a number from 1.0 to 8.0"];
        return [out, ""];
      };
      const nameTaken = (name, exceptId) => P.find(p => p.id !== exceptId && normName(p.name) === normName(name));
      let id = "";
      // Players added from an inter-club registration: organizers keep them (one or all).
      if (a === "playerReviewOk") {
        const ids = new Set((Array.isArray(body.ids) ? body.ids : [body.id]).map(x => clean(x, 24)).filter(Boolean));
        let n = 0; P.forEach(p => { if (p.review && (body.all === true || ids.has(p.id))) { delete p.review; n++; } });
        if (!n) return res.status(409).json({ error: "nothing to review" });
        const t = await writeDb(db);
        return res.status(200).json({ t, db: pub(db, isAdmin), kept: n });
      }
      if (a === "playerAdd") {
        const [f, err] = fields(); if (err) return res.status(400).json({ error: err });
        const other = nameTaken(f.name); if (other) return res.status(409).json({ error: "\u201c" + other.name + "\u201d is already in the list" });
        const p = { id: rid("pl"), created: Date.now() }; Object.keys(f).forEach(k => { if (f[k]) p[k] = f[k]; });
        P.push(p); id = p.id;
      } else if (a === "playerUpdate") {
        const p = byId(body.id); if (!p) return res.status(404).json({ error: "no such player" });
        const [f, err] = fields(); if (err) return res.status(400).json({ error: err });
        const other = nameTaken(f.name, p.id); if (other) return res.status(409).json({ error: "\u201c" + other.name + "\u201d already has that name \u2014 merge the two instead" });
        ["email", "phone", "ecName", "ecPhone", "rating", "duprId"].forEach(k => { if (f[k]) p[k] = f[k]; else delete p[k]; });
        delete p.review;   // an organizer saved it: reviewed
        if (f.name !== p.name) { retargetPlayer(db, new Set([p.id]), { id: p.id, name: f.name }); p.name = f.name; }
        id = p.id;
      } else if (a === "playerMerge") {
        const from = byId(body.id), into = byId(body.into);
        if (!from || !into) return res.status(404).json({ error: "no such player" });
        if (from === into) return res.status(400).json({ error: "pick two different players" });
        retargetPlayer(db, new Set([from.id]), into);
        ["email", "phone", "ecName", "ecPhone", "rating", "duprId"].forEach(k => { if (!into[k] && from[k]) into[k] = from[k]; });
        db.players = P.filter(p => p !== from);
        db.notDup = (db.notDup || []).filter(k => !k.split("|").includes(from.id));
        id = into.id;
      } else if (a === "playerDelete") {
        const p = byId(body.id); if (!p) return res.status(404).json({ error: "no such player" });
        let used = false; eachEntry(db, r => { if ((r.pids || []).includes(p.id)) used = true; });
        if (used) return res.status(409).json({ error: "this player is on a team \u2014 merge them into another player instead" });
        db.players = P.filter(x => x !== p);
        db.notDup = (db.notDup || []).filter(k => !k.split("|").includes(p.id));
      } else if (a === "playerClearWaiverCopies") {
        const r = clearWaiverCopies(db);
        const t = await writeDb(db);
        return res.status(200).json({ t, db: pub(db, isAdmin), cleared: r });
      } else {
        const x = byId(body.id), y = byId(body.into); if (!x || !y) return res.status(404).json({ error: "no such player" });
        const key = [x.id, y.id].sort().join("|");
        db.notDup = Array.isArray(db.notDup) ? db.notDup : [];
        if (!db.notDup.includes(key)) db.notDup.push(key);
        if (db.notDup.length > 2000) db.notDup = db.notDup.slice(-2000);
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin), id });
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
    // A 6-digit code emailed to the signer: signing needs it, so the email is theirs.
    if (a === "waiverCode") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (tour.waiverOn === false) return res.status(409).json({ error: "this tournament does not use a waiver" });
      const want = normName(clean(body.player, 40));
      let hit = "";
      (tour.events || []).forEach(e => [...(e.teams || []), ...(e.waitlist || [])].forEach(t => (t.players || []).forEach(p => { if (!hit && normName(p) === want) hit = p; })));
      if (!want || !hit) return res.status(409).json({ error: "that player is not registered in this tournament" });
      if ((tour.waivers || []).some(w => w && normName(w.player) === want)) return res.status(409).json({ error: "this player has already signed \u2014 ask the director to reset it" });
      const email = emailKey(clean(body.email, 80));
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(409).json({ error: "a valid email is needed" });
      if (!mailReady()) return res.status(409).json({ error: "codes can't be emailed right now \u2014 ask the tournament director to sign you in at the desk" });
      const per = async (k, max, ttl) => { const n = Number(await kv(["INCR", k])); if (n === 1) await kv(["EXPIRE", k, ttl]); return n > max; };
      if (await per(space.keyPrefix + "wvmail:" + sha(email).slice(0, 32), 4, 3600)) return res.status(429).json({ error: "Too many codes sent to this email. Wait an hour, or ask the director at the desk." });
      if (await per(space.keyPrefix + "wvhour:" + new Date().toISOString().slice(0, 13), 150, 7200)) return res.status(429).json({ error: "Too many codes right now. Wait a few minutes, or ask the director at the desk." });
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0"), key = wvCodeKey(space, tour.id, hit);
      await kv(["SET", key, JSON.stringify({ e: email, h: wvCodeHash(key, code) }), "EX", WV_CODE_TTL]);
      await kv(["DEL", key + ":t"]);
      const club = space.org ? space.name : "";
      const ok = await sendMail({
        to: email, fromName: club || tour.name,
        subject: code + " is your waiver code \u2014 " + tour.name,
        text: "Your code to sign the " + tour.name + " waiver as " + hit + ":\n\n" + code + "\n\nIt expires in 15 minutes. If you didn't ask for it, you can ignore this email.",
        html: '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#123524"><p style="margin:0 0 8px">Your code to sign the <b>' + escH(tour.name) + '</b> waiver as <b>' + escH(hit) + '</b>:</p>' +
          '<p style="margin:0 0 12px;font-size:30px;font-weight:700;letter-spacing:6px">' + code + '</p>' +
          '<p style="margin:0;color:#5b6b60">It expires in 15 minutes. If you didn\'t ask for it, you can ignore this email.</p></div>'
      });
      if (!ok) { await kv(["DEL", key]); return res.status(409).json({ error: "we couldn't send the email \u2014 check the address, or ask the director to sign you in at the desk" }); }
      return res.status(200).json({ ok: true });
    }
    // ---- join the club: players add themselves to the club's player list -----------
    // The club's link (?join) asks for name and contact details, confirmed by a 6-digit
    // code emailed to the player. A new name is added marked "review"; a name already on
    // the list only sends its details for the organizers to accept (review.pending).
    if (a === "joinCode" || a === "joinClub") {
      if (!space.org || space.rec.inter) return res.status(409).json({ error: "this club doesn't take player sign-ups" });
      const name = clean(body.name, 40), email = emailKey(clean(body.email, 80));
      if (!name || normName(name).split(" ").length < 2) return res.status(409).json({ field: "name", error: "type your first and last name" });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(409).json({ field: "email", error: "a valid email is needed" });
      const key = space.keyPrefix + "joincode:" + sha(email).slice(0, 32);
      if (a === "joinCode") {
        if (!mailReady()) return res.status(409).json({ error: "codes can't be emailed right now \u2014 ask the club's organizers to add you" });
        const per = async (k, max, ttl) => { const n = Number(await kv(["INCR", k])); if (n === 1) await kv(["EXPIRE", k, ttl]); return n > max; };
        if (await per(space.keyPrefix + "joinmail:" + sha(email).slice(0, 32), 4, 3600)) return res.status(429).json({ error: "Too many codes sent to this email. Wait an hour and try again." });
        if (await per(space.keyPrefix + "joinhour:" + new Date().toISOString().slice(0, 13), 150, 7200)) return res.status(429).json({ error: "Too many codes right now. Wait a few minutes and try again." });
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
        await kv(["SET", key, JSON.stringify({ h: wvCodeHash(key, code) }), "EX", WV_CODE_TTL]);
        await kv(["DEL", key + ":t"]);
        const ok = await sendMail({
          to: email, fromName: space.name,
          subject: code + " is your code to join " + space.name,
          text: "Your code to join the " + space.name + " player list as " + name + ":\n\n" + code + "\n\nIt expires in 15 minutes. If you didn't ask for it, you can ignore this email.",
          html: '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#123524"><p style="margin:0 0 8px">Your code to join the <b>' + escH(space.name) + '</b> player list as <b>' + escH(name) + '</b>:</p>' +
            '<p style="margin:0 0 12px;font-size:30px;font-weight:700;letter-spacing:6px">' + code + '</p>' +
            '<p style="margin:0;color:#5b6b60">It expires in 15 minutes. If you didn\'t ask for it, you can ignore this email.</p></div>'
        });
        if (!ok) { await kv(["DEL", key]); return res.status(409).json({ error: "we couldn't send the email \u2014 check the address and try again" }); }
        return res.status(200).json({ ok: true });
      }
      // joinClub
      const det = { email, phone: clean(body.phone, 30), ecName: clean(body.ecName, 60), ecPhone: clean(body.ecPhone, 30), rating: clean(body.rating, 5) };
      if (!det.phone) return res.status(409).json({ field: "phone", error: "a phone number is needed" });
      if (det.rating && !RATING_RE.test(det.rating)) return res.status(409).json({ field: "rating", error: "rating must be a number from 1.0 to 8.0" });
      if (body.consent !== true) return res.status(409).json({ error: "tick the box to agree" });
      const code = String(body.code || "").replace(/\D/g, "");
      if (!/^\d{6}$/.test(code)) return res.status(409).json({ field: "code", error: "enter the 6-digit code we emailed you" });
      if (attempt === 0) {
        const n = Number(await kv(["INCR", key + ":t"]));
        if (n === 1) await kv(["EXPIRE", key + ":t", WV_CODE_TTL]);
        if (n > WV_CODE_TRIES) return res.status(409).json({ field: "code", error: "too many tries \u2014 ask for a new code" });
      }
      let rec = null; try { rec = JSON.parse(await kv(["GET", key]) || "null"); } catch { rec = null; }
      if (!rec) return res.status(409).json({ field: "code", error: "the code has expired \u2014 ask for a new one" });
      const a1 = Buffer.from(String(rec.h)), b1 = Buffer.from(wvCodeHash(key, code));
      if (a1.length !== b1.length || !crypto.timingSafeEqual(a1, b1)) return res.status(409).json({ field: "code", error: "that code is not right" });
      db.players = Array.isArray(db.players) ? db.players : [];
      const k = normName(name), cur = db.players.find(p => normName(p.name) === k);
      const filled = {}; Object.keys(det).forEach(f => { if (det[f]) filled[f] = det[f]; });
      if (cur) cur.review = { join: true, at: Date.now(), pending: filled };
      else db.players.push({ id: rid("pl"), name, created: Date.now(), ...filled, review: { join: true, at: Date.now() } });
      const t = await writeDb(db);
      await kv(["DEL", key, key + ":t"]).catch(() => {});
      return res.status(200).json({ ok: true, existing: !!cur, t });
    }
    // A director confirms a waiver whose contact details matched another player's.
    if (a === "waiverFlagOk") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const w = (tour.waivers || []).find(x => x && normName(x.player) === normName(clean(body.player, 40)));
      if (!w) return res.status(409).json({ error: "no waiver for that player" });
      delete w.flag; delete w.flagWith; w.flagOk = Date.now();
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    if (a === "signWaiver" || a === "waiverPaper" || a === "waiverClear") {
      let codeUsed = "";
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
        // The first signature locks the club's waiver into the tournament, so a later
        // change to the club's template never changes what players already signed.
        if (space.org && !tour.waiverText && db.waiverTemplate) { tour.waiverText = db.waiverTemplate; tour.waiverFromClub = true; }
        if (tour.waiverOn === false) return res.status(409).json({ error: "this tournament does not use a waiver" });
        if (prev && !isAdmin) return res.status(409).json({ error: "this player has already signed \u2014 ask the director to reset it" });
        const minor = !!body.minor, sig = clean(body.sig, 60), guardian = minor ? clean(body.guardian, 60) : "";
        const email = clean(body.email, 80), phone = clean(body.phone, 30), ecName = clean(body.ecName, 60), ecPhone = clean(body.ecPhone, 30);
        if (body.agree !== true) return res.status(409).json({ error: "you must agree to the waiver" });
        if (sig.length < 3) return res.status(409).json({ error: "type your full name to sign" });
        if (minor && !guardian) return res.status(409).json({ error: "a parent or guardian must sign for a minor" });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(409).json({ error: "a valid email is needed" });
        if (!phone || !ecName || !ecPhone) return res.status(409).json({ error: "phone and emergency contact are needed" });
        // 1. The signature is the signer's own name: the player's, or the parent's for a minor.
        if (!sigMatches(sig, minor ? guardian : hit)) return res.status(409).json({ field: "sig",
          error: minor ? "the signature must be the parent or guardian's name, as typed above" : "sign with your name as registered: " + hit + " (ask the director if it is registered wrong)" });
        // 2. Signing needs the code emailed to this address; an organizer signing at the desk doesn't.
        let verified = "desk";
        if (!isAdmin) {
          const code = String(body.code || "").replace(/\D/g, "");
          if (!/^\d{6}$/.test(code)) return res.status(409).json({ field: "code", error: "enter the 6-digit code we emailed you" });
          const key = wvCodeKey(space, tour.id, hit);
          if (attempt === 0) {
            const n = Number(await kv(["INCR", key + ":t"]));
            if (n === 1) await kv(["EXPIRE", key + ":t", WV_CODE_TTL]);
            if (n > WV_CODE_TRIES) return res.status(409).json({ field: "code", error: "too many tries \u2014 ask for a new code" });
          }
          let rec = null; try { rec = JSON.parse(await kv(["GET", key]) || "null"); } catch { rec = null; }
          if (!rec) return res.status(409).json({ field: "code", error: "the code has expired \u2014 ask for a new one" });
          if (rec.e !== emailKey(email)) return res.status(409).json({ field: "code", error: "the email changed after the code was sent \u2014 ask for a new code" });
          const a1 = Buffer.from(String(rec.h)), b1 = Buffer.from(wvCodeHash(key, code));
          if (a1.length !== b1.length || !crypto.timingSafeEqual(a1, b1)) return res.status(409).json({ field: "code", error: "that code is not right" });
          verified = "email"; codeUsed = key;
        }
        // 3. Email or phone already used by another player: the signer confirms it is shared,
        // and the waiver is marked for the director to check. Other players' names stay private.
        const clash = contactClash(db, hit, email, phone);
        const flag = [...(clash.email.size ? ["email"] : []), ...(clash.phone.size ? ["phone"] : [])];
        if (flag.length && body.shared !== true) return res.status(409).json({ clash: flag,
          error: "this " + flag.join(" and ") + " is already on file for another player" });
        const flagWith = [...new Set([...clash.email, ...clash.phone])].slice(0, 6);
        tour.waivers = tour.waivers.filter(w => lower(w.player) !== want);
        tour.waivers.push({
          id: rid("wv"), player: hit, sig, minor, guardian, email, phone, ecName, ecPhone,
          ver: clean(body.ver, 16), at: Date.now(),
          ip: String(req.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 45),
          ua: String(req.headers["user-agent"] || "").slice(0, 160),
          verified, ...(flag.length ? { flag, flagWith } : {})
        });

      } else if (a === "waiverPaper") {
        if (!prev) tour.waivers.push({ id: rid("wv"), player: hit, paper: true, at: Date.now() });
      } else {
        tour.waivers = tour.waivers.filter(w => lower(w.player) !== want);
      }
      const t = await writeDb(db);
      if (codeUsed) await kv(["DEL", codeUsed, codeUsed + ":t"]).catch(() => {});   // a code signs once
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
      // A name that matches a club player is saved with the club's spelling.
      const canon = n => { if (!n || !space.org) return n; const k = normName(n); const hit = (db.players || []).find(p => normName(p.name) === k); return hit ? hit.name : n; };
      let p1 = canon(clean(body.p1, 40)), p2 = mixR ? "" : canon(clean(body.p2, 40));
      if (!p1 || (!single && !p2)) return res.status(400).json({ error: single ? "player name is required" : "your name and your partner's name are required" });
      const ic = await interCheck(space, body.club, single ? [p1] : [p1, p2]);
      if (ic.error) return res.status(409).json({ error: ic.error });
      p1 = ic.names[0]; if (!single) p2 = ic.names[1];
      const name = tour.requireTeamName === false || mixR ? (single ? p1 : (p1 + " / " + p2)) : clean(body.team, 40);
      if (tour.requireTeamName !== false && !mixR && !name) return res.status(400).json({ error: "name, player and partner are required" });
      ev.teams = Array.isArray(ev.teams) ? ev.teams : [];
      const cap = ev.maxTeams ? Math.min(ev.maxTeams, 32) : 32;
      if (ev.teams.length >= cap) return res.status(409).json({ error: "this event is full" });
      const lower = s => String(s).toLowerCase();
      if (name && ev.teams.some(t => lower(t.name) === lower(name))) return res.status(409).json({ error: "that name is already taken" });
      const already = ev.teams.some(t => (t.players || []).some(p => lower(p) === lower(p1) || (p2 && lower(p) === lower(p2))));
      if (already) return res.status(409).json({ error: "one of those players is already entered" });
      ev.teams.push({ name, players: single ? [p1] : [p1, p2], pool: pickPool(ev, ic.club), registered: Date.now(), ...(ic.club ? { club: ic.club } : {}) });
      const t = await writeDb(db);
      await addGuestsToClub(space, ic.club, ic.guests, tour.name);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- waitlist ------------------------------------------------------------
    if (a === "waitlist" || a === "promoteWait" || a === "removeWait") {
      let guestAdd = null;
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
        ev.teams.push({ name: w.name, players: w.players || [], pool: pickPool(ev, w.club || ""), registered: Date.now(), ...(w.club ? { club: w.club } : {}) });
        ev.waitlist = ev.waitlist.filter(x => x.id !== w.id);
      } else {
        if (tour.locked) return res.status(423).json({ error: "this tournament is locked" });
        if (tour.regActive === false) return res.status(409).json({ error: "registration is closed for this tournament" });
        if (ev.regOpen === false) return res.status(409).json({ error: "registration is closed for this event" });
        if (ev.teams.length < cap) return res.status(409).json({ error: "there are still spots open — register normally" });
        const canonW = n => { if (!n || !space.org) return n; const k = normName(n); const hit = (db.players || []).find(p => normName(p.name) === k); return hit ? hit.name : n; };
        let wp1 = canonW(clean(body.p1, 40)), wp2 = mixW ? "" : canonW(clean(body.p2, 40));
        if (!wp1 || (!single && !wp2)) return res.status(400).json({ error: single ? "player name is required" : "your name and your partner's name are required" });
        const icw = await interCheck(space, body.club, single ? [wp1] : [wp1, wp2]);
        if (icw.error) return res.status(409).json({ error: icw.error });
        wp1 = icw.names[0]; if (!single) wp2 = icw.names[1];
        const name = tour.requireTeamName === false || mixW ? (single ? wp1 : (wp1 + " / " + wp2)) : clean(body.team, 40);
        if (tour.requireTeamName !== false && !mixW && !name) return res.status(400).json({ error: "name, player and partner are required" });
        if (ev.waitlist.length >= 32) return res.status(409).json({ error: "the waitlist is full too" });
        if (ev.teams.some(t => lower(t.name) === lower(name)) || ev.waitlist.some(w => lower(w.name) === lower(name)))
          return res.status(409).json({ error: "that name is already taken" });
        const dup = r => (r.players || []).some(p => lower(p) === lower(wp1) || (wp2 && lower(p) === lower(wp2)));
        if (ev.teams.some(dup) || ev.waitlist.some(dup)) return res.status(409).json({ error: "one of those players is already entered" });
        ev.waitlist.push({
          id: "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          name, players: single ? [wp1] : [wp1, wp2], at: Date.now(), ...(icw.club ? { club: icw.club } : {})
        });
        guestAdd = { club: icw.club, guests: icw.guests };
      }
      const t = await writeDb(db);
      if (guestAdd) await addGuestsToClub(space, guestAdd.club, guestAdd.guests, tour.name);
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
      if (a === "note") await mailDirector(space, db, tour, tour.notes[tour.notes.length - 1]);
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
        if (space.rec && space.rec.inter) {
          const icu = await interCheck(space, body.club != null ? body.club : ev.teams[i].club, single ? [p1] : [p1, p2]);
          if (icu.error) return res.status(409).json({ error: icu.error });
          ev.teams[i].club = icu.club;
        }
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

    // ---- tournament-day check-in -------------------------------------------
    if (a === "checkSelf" || a === "checkSet" || a === "checkOpen") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (tour.archived) return res.status(409).json({ error: "This tournament is over." });
      tour.checkin = tour.checkin && typeof tour.checkin === "object" ? tour.checkin : {};
      if (a === "checkOpen") tour.checkinOpen = !!body.on;
      else {
        const people = tourPeople(tour, false), k = pNorm(body.name);
        if (!people.has(k)) return res.status(404).json({ error: "That name isn\u2019t in this tournament." });
        if (a === "checkSelf") {
          if (!tour.checkinOpen || tour.locked) return res.status(409).json({ error: "Check-in isn\u2019t open." });
          if (!tour.checkin[k]) tour.checkin[k] = { at: Date.now(), self: true };
        } else if (body.on) tour.checkin[k] = { at: Date.now() };
        else delete tour.checkin[k];
      }
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    // ---- partner finder ---------------------------------------------------
    if (a === "partnerAdd" || a === "partnerDel") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      tour.partners = Array.isArray(tour.partners) ? tour.partners : [];
      if (a === "partnerDel") {
        const id = clean(body.id, 24), tok = String(body.token || "").slice(0, 64);
        const i = tour.partners.findIndex(x => x.id === id);
        if (i < 0) return res.status(404).json({ error: "Already removed." });
        if (!isAdmin && !(tok && tour.partners[i].kh === sha(tok))) return res.status(403).json({ error: "Only the person who posted it can remove it." });
        tour.partners.splice(i, 1);
        const t = await writeDb(db);
        return res.status(200).json({ t, db: pub(db, isAdmin) });
      }
      const ev = findEv(tour, body.eventId);
      if (!ev) return res.status(404).json({ error: "no such division" });
      if (tour.locked || tour.archived || tour.regActive === false || ev.regOpen === false) return res.status(409).json({ error: "Registration is closed." });
      const name = clean(body.name, 40), note = clean(body.note, 100), contact = clean(body.contact, 60);
      if (name.split(/\s+/).length < 2) return res.status(400).json({ error: "Enter your first and last name." });
      // Posts from people now registered in that division go away.
      const inDiv = e => tourPeople({ events: [e] }, false);
      tour.partners = tour.partners.filter(x => { const e = findEv(tour, x.eid); return e && !inDiv(e).has(pNorm(x.name)); });
      if (inDiv(ev).has(pNorm(name))) return res.status(409).json({ error: "You\u2019re already registered in this division." });
      tour.partners = tour.partners.filter(x => !(x.eid === ev.id && pNorm(x.name) === pNorm(name)));
      if (tour.partners.length >= 80) return res.status(409).json({ error: "The partner list is full." });
      const token = crypto.randomBytes(16).toString("hex"), id = rid("pf");
      tour.partners.push({ id, eid: ev.id, name, note, contact, at: Date.now(), kh: sha(token) });
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin), id, token });
    }
    // ---- DUPR results file ----------------------------------------------------
    if (a === "duprExport") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const lists = [db.players || []];
      if (space.rec && space.rec.inter && (space.rec.members || []).length) {
        const raws = (await kv(["MGET", ...space.rec.members.map(x => "org:" + x + ":db")])) || [];
        raws.forEach(x => { try { const d = x ? JSON.parse(x) : null; if (d && Array.isArray(d.players)) lists.push(d.players); } catch { /* skip */ } });
      }
      const dupr = n => { for (const l of lists) { const p = l.find(x => x && normName(x.name) === normName(n) && x.duprId); if (p) return p.duprId; } return ""; };
      const typeName = id => { const x = (db.eventTypes || []).find(y => y.id === id); return x ? x.name : ""; };
      const TM = await tmodel();
      const rows = TM.master(JSON.parse(JSON.stringify(tour))).filter(r => r.m.status === "done" && r.m.winner);
      const q = v => { const x = String(v == null ? "" : v); return /^[=+\-@\t\r]/.test(x) ? "'" + x : x; };
      const csvCell = v => '"' + q(v).replace(/"/g, '""') + '"';
      const head = ["Match Type", "Event", "Bracket", "Date", "Year", "Month", "Day",
        "Team A Player 1", "Team A Player 1 DUPR ID", "Team A Player 2", "Team A Player 2 DUPR ID",
        "Team B Player 1", "Team B Player 1 DUPR ID", "Team B Player 2", "Team B Player 2 DUPR ID", "Winning Team"];
      for (let i = 1; i <= 5; i++) head.push("Team A Game " + i + " Score", "Team B Game " + i + " Score");
      const out = [head.map(csvCell).join(",")], missing = new Set();
      let skipped = 0;
      for (const r of rows) {
        const [sa, sb] = rowSides(r), m = r.m;
        const okSide = x => x.length >= 1 && x.length <= 2 && x.every(n => String(n).trim().split(/\s+/).length >= 2);
        if (!okSide(sa) || !okSide(sb) || sa.length !== sb.length) { skipped++; continue; }
        const day = r.ev.date || tour.date || "", d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
        const games = (m.games || []).filter(g => g.status === "done").slice(0, 5);
        const cells = [sa.length === 1 ? "S" : "D", tour.name, typeName(r.ev.eventTypeId) + (m.stageLabel ? " - " + m.stageLabel : ""), day,
          d ? +d[1] : "", d ? +d[2] : "", d ? +d[3] : ""];
        [sa, sb].forEach(side => { for (let i = 0; i < 2; i++) { const n = side[i] || "", id = n ? dupr(n) : ""; if (n && !id) missing.add(n); cells.push(n, id); } });
        cells.push(m.winner === m.teamA ? "A" : "B");
        for (let i = 0; i < 5; i++) cells.push(games[i] ? games[i].a : "", games[i] ? games[i].b : "");
        out.push(cells.map(csvCell).join(","));
      }
      return res.status(200).json({ ok: true, csv: out.join("\r\n") + "\r\n", matches: out.length - 1, skipped, missing: [...missing].sort() });
    }
    // ---- players enter their own scores; the desk approves each -------------
    if (a === "scoreReport") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      if (!tour.playerScoring) return res.status(403).json({ error: "Scores for this tournament are entered at the desk." });
      if (tour.locked || tour.archived) return res.status(423).json({ error: "Scoring is closed for this tournament." });
      const TM = await tmodel();
      const row = TM.master(JSON.parse(JSON.stringify(tour))).find(r => r.ev.id === body.eventId && r.m.id === String(body.id || ""));
      if (!row || row.m.ready === false || !row.m.teamA || !row.m.teamB) return res.status(404).json({ error: "That game isn\u2019t ready yet." });
      if (row.m.status === "done") return res.status(409).json({ error: "This game already has an official score." });
      const [sa, sb] = rowSides(row), n = pNorm(body.name);
      if (!sa.concat(sb).some(x => pNorm(x) === n)) return res.status(403).json({ error: "Only players in this game can send its score." });
      const open = (row.m.games || []).filter(gm => gm.status !== "done").map(gm => gm.id);
      const games = (Array.isArray(body.games) ? body.games : []).slice(0, 5)
        .map(gm => ({ id: String(gm && gm.id || ""), a: clampScore(gm && gm.a), b: clampScore(gm && gm.b) }))
        .filter(gm => open.includes(gm.id) && (gm.a || gm.b));
      if (!games.length) return res.status(400).json({ error: "Enter the score first." });
      if (games.some(gm => gm.a === gm.b)) return res.status(400).json({ error: "A game can\u2019t end in a tie." });
      tour.reports = tour.reports && typeof tour.reports === "object" ? tour.reports : {};
      tour.reports[row.ev.id + "|" + row.m.id] = { eid: row.ev.id, mid: row.m.id, games, by: [...sa, ...sb].find(x => pNorm(x) === n), at: Date.now() };
      const t = await writeDb(db);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    if (a === "scoreApprove" || a === "scoreReject") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const key = String(body.key || ""), rep = tour.reports && tour.reports[key];
      if (!rep) return res.status(404).json({ error: "That score was already handled." });
      if (a === "scoreApprove") {
        if (tour.locked) return res.status(423).json({ error: "tournament locked" });
        const ev = findEv(tour, rep.eid);
        if (!ev) return res.status(404).json({ error: "no such event" });
        ev.results = ev.results || {};
        rep.games.forEach(gm => { ev.results[gm.id] = { a: gm.a, b: gm.b, status: "done" }; });
      }
      delete tour.reports[key];
      const t = await writeDb(db);
      if (a === "scoreApprove") await runAlerts(space, db, tour.id);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }

    // ---- game alerts and messages -------------------------------------------
    if (a === "pushTest") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const ep = String(body.endpoint || "").slice(0, 800);
      const raw = ep ? await kv(["HGET", pushKey(space, tour.id), sha(ep).slice(0, 32)]) : null;
      if (!raw) return res.status(404).json({ error: "Alerts are off for this phone." });
      const sub = { f: sha(ep).slice(0, 32), ...JSON.parse(raw) };
      const r = await pushTo(space, tour.id, [sub], { title: "DinkCup alerts work \ud83c\udfbe", body: "This is how you\u2019ll hear when you\u2019re up in " + tour.name + ".", url: "/" + (space.org || "") + "?t=" + encodeURIComponent(tour.id) + "&tab=me", tag: "dc-test" }, 300);
      return res.status(200).json({ ok: true, sent: r.sent });
    }
    if (a === "pushSub" || a === "pushUnsub") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const key = pushKey(space, tour.id);
      if (a === "pushUnsub") {
        const ep = String(body.endpoint || "").slice(0, 800);
        if (ep) await kv(["HDEL", key, sha(ep).slice(0, 32)]);
        return res.status(200).json({ ok: true });
      }
      if (tour.archived || tour.locked) return res.status(409).json({ error: "This tournament is over." });
      const sub = cleanSub(body.sub);
      if (!sub) return res.status(400).json({ error: "This phone\u2019s browser can\u2019t get alerts from DinkCup." });
      const people = tourPeople(tour, true), n = pNorm(body.name);
      if (!people.has(n)) return res.status(409).json({ error: "Pick your name from this tournament first." });
      const f = sha(sub.endpoint).slice(0, 32);
      if (Number(await kv(["HLEN", key])) >= PUSH_MAX_SUBS && !(await kv(["HEXISTS", key, f]))) return res.status(409).json({ error: "This tournament has too many phones with alerts." });
      await kv(["HSET", key, f, JSON.stringify({ e: sub.endpoint, k: sub.keys, n, at: Date.now() })]);
      await kv(["EXPIRE", key, 60 * 24 * 3600]);
      // A phone that turns alerts on mid-tournament gets its next alert straight away.
      await runAlerts(space, db, tour.id);
      return res.status(200).json({ ok: true, name: people.get(n) });
    }
    if (a === "alertsOn") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      db.alerts = db.alerts && typeof db.alerts === "object" ? db.alerts : {};
      if (body.on) {
        if (tour.locked || tour.archived) return res.status(409).json({ error: "This tournament is over." });
        const TM = await tmodel();
        db.alerts[tour.id] = { on: true, at: Date.now(), day: firstOpenDay(TM.master(JSON.parse(JSON.stringify(tour)))) };
      } else delete db.alerts[tour.id];
      const t = await writeDb(db);
      if (body.on) await runAlerts(space, db, tour.id);
      return res.status(200).json({ t, db: pub(db, isAdmin) });
    }
    if (a === "msgInfo" || a === "message") {
      const tour = find(body.tournamentId);
      if (!tour) return res.status(404).json({ error: "no such tournament" });
      const subs = await readSubs(space, tour.id);
      const all = tourPeople(tour, true), mails = await emailsFor(space, db, tour, all);
      const sum = ppl => ({ people: ppl.size, emails: [...ppl.keys()].filter(k => mails.has(k)).length,
        phones: subs.filter(s => ppl.has(s.n)).length, noEmail: [...ppl].filter(([k]) => !mails.has(k)).map(([, v]) => v).sort() });
      if (a === "msgInfo") {
        const groups = { all: sum(audience(tour, "all")), wait: sum(audience(tour, "wait")) };
        (tour.events || []).forEach(e => { groups[e.id] = sum(audience(tour, e.id)); });
        const log = ((await kv(["LRANGE", msgLogKey(space, tour.id), 0, 19])) || []).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
        return res.status(200).json({ ok: true, groups, mail: mailReady(), log });
      }
      const ppl = audience(tour, clean(body.to, 40) || "all");
      if (!ppl) return res.status(404).json({ error: "no such division" });
      const subject = clean(body.subject, 120), text = clean(body.text, 2000);
      if (!text) return res.status(400).json({ error: "Write a message first." });
      const byMail = !!body.email && mailReady(), byPush = !!body.push;
      if (!byMail && !byPush) return res.status(400).json({ error: "Choose email or phone alerts." });
      if (ppl.size > MSG_MAX_PEOPLE) return res.status(409).json({ error: "Too many players for one message." });
      const dk = space.keyPrefix + "msgday:" + tour.id + ":" + new Date().toISOString().slice(0, 10);
      const n = Number(await kv(["INCR", dk])); if (n === 1) await kv(["EXPIRE", dk, 2 * 24 * 3600]);
      if (n > MSG_PER_DAY) return res.status(429).json({ error: "That\u2019s " + MSG_PER_DAY + " messages today for this tournament \u2014 try again tomorrow." });
      const origin = APP_URL ? APP_URL.replace(/\/+$/, "") : "https://" + String(req.headers["x-forwarded-host"] || req.headers.host || "dinkcup.com").split(",")[0].trim();
      const path = "/" + (space.org || "") + "?t=" + encodeURIComponent(tour.id);
      const subj = subject || "Message from " + tour.name;
      let em = { sent: 0, failed: 0 }, ph = { sent: 0, failed: 0 };
      if (byMail) {
        const foot = "Sent by the organizer of " + tour.name + (space.name ? " (" + space.name + ")" : "") + " through DinkCup.";
        const list = [...ppl.keys()].filter(k => mails.has(k)).map(k => ({
          to: mails.get(k), subject: subj,
          text: "Hi " + ppl.get(k) + ",\n\n" + text + "\n\n" + tour.name + ": " + origin + path + "\n\n" + foot,
          html: '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#123524;line-height:1.5">' +
            '<p style="margin:0 0 12px">Hi ' + escH(ppl.get(k)) + ',</p><p style="margin:0 0 16px;white-space:pre-wrap">' + escH(text) + '</p>' +
            '<p style="margin:0 0 16px"><a href="' + escH(origin + path) + '" style="color:#2f6b45">Open ' + escH(tour.name) + '</a></p>' +
            '<p style="margin:0;font-size:12px;color:#5b6b60">' + escH(foot) + '</p></div>'
        }));
        const rt = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(tour.email || "") ? tour.email : "";
        em = await sendMany(list, tour.name, rt);
      }
      if (byPush) ph = await pushTo(space, tour.id, subs.filter(s => ppl.has(s.n)), { title: subject || tour.name, body: text.slice(0, 240), url: path, tag: "dc-msg-" + Date.now() }, 24 * 3600);
      const entry = { at: Date.now(), to: clean(body.to, 40) || "all", subject, text: text.slice(0, 300), emails: em.sent, phones: ph.sent, failed: em.failed + ph.failed };
      await kv(["LPUSH", msgLogKey(space, tour.id), JSON.stringify(entry)]);
      await kv(["LTRIM", msgLogKey(space, tour.id), 0, 19]);
      return res.status(200).json({ ok: true, emails: em.sent, phones: ph.sent, failed: em.failed + ph.failed, noEmail: byMail ? sum(ppl).noEmail : [] });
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
      // An official score replaces a player's report for that match.
      if (tour.reports) delete tour.reports[ev.id + "|" + id.split("#")[0]];
    } else if (a === "create") {
      const t = sanitizeTournament(body.tournament || {}, null, organizerCode);
      const de1 = datesErr(t, db); if (de1) return res.status(400).json({ error: de1 });
      db.tournaments.push(t);
      if (!db.defaultId) db.defaultId = t.id;
      res.setHeader("X-New-Id", t.id);
    } else if (a === "update") {
      const cur = find(body.tournamentId);
      if (!cur) return res.status(404).json({ error: "no such tournament" });
      const next = sanitizeTournament(body.tournament || {}, cur, organizerCode);
      const de2 = datesErr(next, db); if (de2) return res.status(400).json({ error: de2 });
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
      copy.reports = {};
      copy.partners = []; copy.checkin = {}; copy.checkinOpen = false;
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
      if (db.alerts && body.tournamentId) delete db.alerts[body.tournamentId];
      if (body.tournamentId) await kv(["DEL", pushKey(space, body.tournamentId), sentKey(space, body.tournamentId), msgLogKey(space, body.tournamentId)]).catch(() => {});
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
    // Anything that can change who is next on a court checks the game alerts.
    if (ALERT_ACTIONS.has(a) && body.tournamentId) await runAlerts(space, db, body.tournamentId);
    return res.status(200).json({ t, db: pub(db, isAdmin) });
  }
}
const ALERT_ACTIONS = new Set(["scoreApprove", "score", "clearScore", "update", "setOrder", "setCourts", "setQual", "setMix", "toggleBye", "setGameNo"]);
