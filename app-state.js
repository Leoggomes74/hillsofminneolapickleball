// State, API access, routing, event handling.
var API = dcApi();          // "/api/data", or "/api/data?org=<link-name>" on an organization's page
var LKEY = dcKey("db");
var CLOUD = location.protocol !== "file:";

var S = {
  screen: "home",           // home | event | new | edit | types
  tab: "now",
  tourId: null,
  evId: null,
  db: { tournaments: [], eventTypes: [], defaultId: null },
  sync: CLOUD ? "loading" : "local",
  toast: "",
  unlocked: false, scorer: false, gateScore: false, pinUsed: "", gate: null, gateThen: null, pin: "", bad: false,
  editing: null, draft: [],
  menu: null,
  form: null,
  confirm: null,
  note: { who: "", text: "" },
  noteBusy: false,
  reg: { team: "", p1: "", p2: "" },
  regBusy: false,
  wl: { team: "", p1: "", p2: "" },
  wlBusy: false,
  teamEdit: null,
  inv: null,
  grpAll: true,
  schedAll: true,
  typeDraft: {}, newType: { name: "", singles: false }
};

try { S.unlocked = sessionStorage.getItem(dcKey("unlocked")) === "1"; } catch (e) {}
try { S.pinUsed = sessionStorage.getItem(dcKey("pin")) || ""; S.scorer = sessionStorage.getItem(dcKey("role")) === "score"; S.scorerFor = sessionStorage.getItem(dcKey("scoreTour")) || ""; } catch (e) {}
try { var c = localStorage.getItem(LKEY); if (c) S.db = JSON.parse(c); } catch (e) {}

// ---- shape guards ----------------------------------------------------------
function upgradeDb(db) {
  if (!db || !Array.isArray(db.tournaments)) return db;
  if (!Array.isArray(db.eventTypes) || !db.eventTypes.length) {
    db.eventTypes = TModel.DEFAULT_TYPES.map(function (t) { return { id: t.id, name: t.name, singles: t.singles }; });
  }
  db.tournaments.forEach(function (t) {
    if (!Array.isArray(t.events)) {
      var sl = String(t.category || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      var hit = db.eventTypes.filter(function (x) { return x.id === sl; })[0] || db.eventTypes[0];
      t.events = [{
        id: "ev" + Math.random().toString(36).slice(2, 8),
        eventTypeId: hit.id, date: t.date || "", time: t.time || "",
        poolCount: t.poolCount || 1, knockout: t.knockout !== false,
        poolFormat: t.poolFormat || "to11win1", koFormat: t.koFormat || "to11win2", finalFormat: t.finalFormat || "bo3to11",
        teams: t.teams || [], results: t.results || {}
      }];
    }
  });
  return db;
}

// Offline / first-run fallback so the original site is never an empty shell.
// An organization's page starts empty until its own data arrives.
if (DC.org) {
  if (!S.db || !Array.isArray(S.db.tournaments)) S.db = { tournaments: [], eventTypes: TModel.DEFAULT_TYPES.map(function (t) { return { id: t.id, name: t.name, singles: t.singles }; }), defaultId: null, v: 3 };
} else if (!S.db || !Array.isArray(S.db.tournaments) || !S.db.tournaments.length) {
  S.db = { tournaments: [demoTournament()], eventTypes: TModel.DEFAULT_TYPES.map(function (t) { return { id: t.id, name: t.name, singles: t.singles }; }), defaultId: "hills-2026", v: 3 };
}
upgradeDb(S.db);

function demoTournament() {
  var roster = [
    ["Arepa con Pitorro", ["Jaime Morales", "Georgina"]], ["Caribe Smash", ["Rafael", "Jean"]],
    ["Dinking Couple", ["Mat", "Colby"]], ["Team Lionic", ["Nicci", "Gene"]],
    ["The Strangers", ["Sabrina", "Daniel"]], ["V Power", ["Sandra", "Carlos"]],
    ["Team Flame", ["Berta", "William"]], ["Team Venom", ["Raghu", "Gabby"]],
    ["Macho Camacho", ["Crystal", "Marcus"]], ["R&B", ["Rola", "Balbino"]]
  ];
  return {
    id: "hills-2026", name: "Hills of Minneola Mixed Doubles", director: "",
    date: "2026-08-30", time: "08:00",
    events: [{
      id: "ev-hills-1", eventTypeId: "mixed-doubles", date: "2026-08-30", time: "08:00",
      poolCount: 2, knockout: true, poolFormat: "to11win1", koFormat: "to11win2", finalFormat: "bo3to11",
      teams: roster.map(function (r, i) { return { name: r[0], players: r[1], pool: i < 5 ? 0 : 1 }; }),
      results: {}
    }],
    notes: [], locked: false, archived: false, createdAt: Date.now()
  };
}

function cacheDb() { try { localStorage.setItem(LKEY, JSON.stringify(S.db)); } catch (e) {} }
function tours(includeArchived) {
  return (S.db.tournaments || []).filter(function (t) { return includeArchived || !t.archived; });
}
function tour() { return (S.db.tournaments || []).filter(function (t) { return t.id === S.tourId; })[0] || null; }
function evsOf(t) { return (t && t.events) || []; }
function ev() {
  var t = tour(); if (!t) return null;
  var list = evsOf(t);
  return list.filter(function (e) { return e.id === S.evId; })[0] || list[0] || null;
}
function types() { return S.db.eventTypes || []; }
function directors() {
  return (S.db.directors || []).slice().sort(function (x, y) { return (x.last + " " + x.first).toLowerCase() < (y.last + " " + y.first).toLowerCase() ? -1 : 1; });
}
function directorOf(id) { return (S.db.directors || []).filter(function (d) { return d.id === id; })[0] || null; }
function dirName(d) { return d ? (d.first + " " + d.last).trim() : ""; }
function dirInUse(id) { return (S.db.tournaments || []).some(function (t) { return t.directorId === id; }); }
function typeOf(id) { return types().filter(function (x) { return x.id === id; })[0] || null; }
function typeName(id) { var x = typeOf(id); return x ? x.name : "Event"; }
function typeSingles(id) { var x = typeOf(id); return x ? !!x.singles : false; }
// Individual round robin events are always one player per entry.
function evSingle(e) { return !!e && (e.format === "mixer" || typeSingles(e.eventTypeId)); }
function mixLink(e, key) {
  var r = Math.max(1, Math.min(30, parseInt(e.mixRounds, 10) || 1)), g = parseInt(e.mixGames, 10) || 0, s2 = parseInt(e.mixSit, 10) || 0;
  if (key === "mixSit") g = r - Math.max(0, Math.min(r - 1, s2));
  g = Math.max(1, Math.min(r, g));
  e.mixGames = g; e.mixSit = r - g;
}
function typeInUse(id) {
  return (S.db.tournaments || []).some(function (t) { return evsOf(t).some(function (e) { return e.eventTypeId === id; }); });
}
// Only the newest message's timer clears it, so an earlier toast can't cut a new one short.
var TOAST_N = 0;
function toast(msg, ms) { var n = ++TOAST_N; S.toast = msg; render(); setTimeout(function () { if (n === TOAST_N) { S.toast = ""; render(); } }, ms || 2000); }

// ---- api -------------------------------------------------------------------
function load(quiet) {
  if (!CLOUD) { S.sync = "local"; return Promise.resolve(false); }
  return fetch(API, { cache: "no-store", headers: S.unlocked && S.pinUsed ? { "x-pin": S.pinUsed } : {} })
    .then(function (r) {
      if (r.status === 404 && DC.org) { DC.notFound = true; render(); return null; }
      if (r.status === 403 && DC.org) return r.json().catch(function () { return {}; }).then(function (j) { if (j && j.disabled) { DC.disabled = true; render(); return null; } throw new Error("403"); });
      if (!r.ok) throw new Error(r.status); return r.json();
    })
    .then(function (d) {
      if (!d) return false;
      if (d.moved && !DC.org) { dcFollowMove(d.moved); return false; }
      if (d.org) dcSetOrg(d.org);
      if (d && d.db) { S.db = upgradeDb(d.db); cacheDb(); }
      S.sync = "live";
      render(); return true;
    })
    .catch(function () { S.sync = "offline"; if (!quiet) render(); return false; });
}

function post(payload, okMsg) {
  if (!CLOUD) { toast("Offline — not saved"); return Promise.resolve(null); }
  if (payload.action !== "note" && payload.action !== "waitlist") payload.pin = S.pinUsed || "";
  return fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .then(function (r) {
      if (r.status === 401) { S.unlocked = false; S.scorer = false; S.pinUsed = ""; try { sessionStorage.removeItem(dcKey("unlocked")); sessionStorage.removeItem(dcKey("pin")); sessionStorage.removeItem(dcKey("role")); } catch (e) {} throw new Error("passcode"); }
      if (r.status === 409) return r.json().then(function (j) { if (j && j.moved && !DC.org) dcFollowMove(j.moved); throw new Error(j.error || "not allowed"); });
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 400 && j.error === "unknown action") throw new Error("Server is out of date \u2014 redeploy api/data.js");
        throw new Error(j.error ? j.error.charAt(0).toUpperCase() + j.error.slice(1) : String(r.status));
      });
      return r.json();
    })
    .then(function (d) {
      if (d && d.db) { S.db = upgradeDb(d.db); cacheDb(); }
      S.sync = "live";
      if (okMsg) toast(okMsg); else render();
      return d;
    })
    .catch(function (e) {
      var m = String(e.message);
      if (m !== "passcode" && !/^\d+$/.test(m)) { toast(m, 2600); return null; }
      S.sync = "offline";
      toast(m === "passcode" ? "Passcode rejected" : "Not saved online", 2600);
      return null;
    });
}

// ---- passcode gate ---------------------------------------------------------
// scoreOk: the action is result entry, so this tournament's own results
// passcode (set in tournament setup) is accepted alongside the organizer one.
function needPin(then, scoreOk) {
  if (S.unlocked && S.pinUsed) { then(); return; }
  var t = tour();
  if (scoreOk && S.scorer && S.pinUsed && t && S.scorerFor === t.id) { then(); return; }
  S.gate = true; S.gateScore = !!scoreOk; S.gateTour = t ? t.id : ""; S.gateThen = then; S.pin = ""; S.bad = false; render();
}
function grantPin(role) {
  S.unlocked = role === "admin"; S.scorer = role === "score"; S.scorerFor = role === "score" ? S.gateTour : ""; S.pinUsed = S.pin;
  try { sessionStorage.setItem(dcKey("unlocked"), S.unlocked ? "1" : "0"); sessionStorage.setItem(dcKey("pin"), S.pin); sessionStorage.setItem(dcKey("role"), role); sessionStorage.setItem(dcKey("scoreTour"), S.scorerFor); } catch (e) {}
  var then = S.gateThen; S.gate = null; S.gateThen = null; S.pin = "";
  render();
  if (role === "admin") load(true).then(function () { if (then) then(); });
  else if (then) then();
}
function pinBad() { S.bad = true; S.pinChecking = false; render(); }
// Organizer and results passcodes are 4 to 12 digits. Nothing is checked until
// Enter, so codes of any length in that range work.
var PIN_MIN = 4, PIN_MAX = 12;
function pinKey(k) {
  if (S.pinChecking) return;
  if (S.bad) { S.pin = ""; S.bad = false; }
  if (k === "del") S.pin = S.pin.slice(0, -1);
  else if (k === "ok") return pinSubmit();
  else if (/^\d$/.test(k) && S.pin.length < PIN_MAX) S.pin += k;
  render();
}
function pinSubmit() {
  if (S.pin.length < PIN_MIN) { toast("Enter at least " + PIN_MIN + " digits"); return; }
  // The server is the only place that knows the passcodes: it answers
  // "admin" for the organizer passcode, "score" for this tournament's
  // results passcode (only when the action is result entry), else 401.
  if (!CLOUD) { toast("Passcodes need a connection"); return pinBad(); }
  S.pinChecking = true; render();
  fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "checkPin", tournamentId: S.gateScore ? S.gateTour : "", pin: S.pin }) })
    .then(function (r) {
      if (r.status === 429) { toast("Too many wrong passcodes — wait 15 minutes", 3500); return null; }
      if (r.status === 403) return r.json().then(function (j) { toast((j && j.error) || "Can't sign in here", 3500); return null; });
      return r.ok ? r.json() : null;
    })
    .then(function (j) {
      S.pinChecking = false;
      var role = j && j.role;
      if (role === "admin") grantPin("admin");
      else if (role === "score" && S.gateScore && S.gateTour) grantPin("score");
      else pinBad();
    })
    .catch(function () { toast("No connection"); pinBad(); });
}

// ---- score sheet -----------------------------------------------------------
function openSheet(id) {
  var t = tour(), e = ev(); if (!t || !e) return;
  if (t.locked) { toast("Tournament is locked"); return; }
  needPin(function () {
    var v = TModel.build(e), m = v.byId[id];
    if (!m || !m.ready) return;
    S.editing = id;
    S.draft = m.games.map(function (g) { return { a: g.a, b: g.b, played: g.status !== "upcoming" }; });
    render();
  }, true);
}
function saveSheet(status) {
  var t = tour(), e = ev(); if (!t || !e) return;
  var v = TModel.build(e), m = v.byId[S.editing];
  if (!m) { S.editing = null; return render(); }
  var ids = TModel.gameIds({ id: m.id, fmtKey: m.fmtKey });
  var jobs = [];
  ids.forEach(function (gid, i) {
    var d = S.draft[i];
    if (!d) return;
    var blank = !d.a && !d.b;
    if (blank && !d.played) return;
    if (blank && d.played) { jobs.push({ action: "clearScore", tournamentId: t.id, eventId: e.id, id: gid }); return; }
    jobs.push({ action: "score", tournamentId: t.id, eventId: e.id, id: gid, a: d.a, b: d.b, status: status });
  });
  S.editing = null; render();
  (function next(i) {
    if (i >= jobs.length) { toast(status === "done" ? "Score saved" : "Score updated"); return; }
    post(jobs[i]).then(function () { next(i + 1); });
  })(0);
}
function clearMatch() {
  var t = tour(), e = ev(); if (!t || !e) return;
  var v = TModel.build(e), m = v.byId[S.editing];
  var ids = m ? TModel.gameIds({ id: m.id, fmtKey: m.fmtKey }) : [];
  S.editing = null; render();
  (function next(i) {
    if (i >= ids.length) { toast("Result removed"); return; }
    post({ action: "clearScore", tournamentId: t.id, eventId: e.id, id: ids[i] }).then(function () { next(i + 1); });
  })(0);
}

// ---- create / edit form ---------------------------------------------------
function blankEvent(typeId) {
  return {
    id: null, eventTypeId: typeId || (types()[0] || {}).id || "mixed-doubles",
    date: "", endDate: "", time: "08:00",
    teamCount: 0, poolCount: 2, knockout: true, format: "pools", advancePerBracket: 1, thirdPlace: true, poolRepeat: 1, crossClub: false, elimType: "single", deReset: true,
    mixRounds: 6, mixGames: 5, mixSit: 1,
    regOpen: true, maxTeams: 0,
    poolFormat: "to11win1", koFormat: "to11win2", finalFormat: "bo3to11",
    courts: [], teams: []
  };
}
function blankForm() {
  var f = {
    mode: "new", id: null, name: "", director: "", directorId: "", fee: "",
    regActive: true, requireTeamName: true, waiverOn: true, waiverText: DC.org ? "" : WAIVER_DEFAULT, waiverMode: DC.org ? "club" : "own",
    courtCount: 2, courtNames: ["Court 1", "Court 2"],
    seqMode: "alternate", seqDivOrder: "setup", seqByDay: true, seqStages: true,
    themeId: "default",
    date: new Date().toISOString().slice(0, 10), time: "08:00", endDate: "", endTime: "",
    address: "", city: "", state: "", zip: "", phone: "", email: "",
    events: [blankEvent()], step: 1, error: ""
  };
  f.endDate = f.date;   // ends the same day unless changed
  fdFill(f);
  return f;
}
// ---- tournament and division dates ------------------------------------------------
// The end date follows the start date unless changed; divisions take the tournament's
// days and must stay within them. Fields are fixed in place (no redraw while typing).
function fdComplete(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || "") && v.slice(0, 4) >= "1900"; }
function fdDay(d) { var x = new Date(d + "T00:00"); return isNaN(x) ? d : x.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }); }
function fdFill(f) {
  (f.events || []).forEach(function (e) { if (!e.date) e.date = f.date; if (!e.endDate) e.endDate = f.endDate || e.date || f.date; });
}
function fdSet(sel, v, min, max) {
  var el = document.querySelector(sel); if (!el) return;
  if (v != null && el.value !== v) el.value = v;
  if (min != null) el.setAttribute("min", min);
  if (max != null) { if (max) el.setAttribute("max", max); else el.removeAttribute("max"); }
}
function fdTournament(key, v) {
  var f = S.form, oldS = f.date, oldE = f.endDate || f.date;
  if (key === "date") {
    f.date = v;
    if (!f.endDate || f.endDate < v || f.endDate === oldS) f.endDate = v;   // follows the start unless set later
  } else {
    if (f.date && v < f.date) { toast("The end date can't be before the start date (" + fdDay(f.date) + ")", 2600); v = f.date; }
    f.endDate = v;
  }
  var S0 = f.date, E0 = f.endDate || f.date;
  // Divisions that followed the tournament's days follow the change; others are kept inside them.
  (f.events || []).forEach(function (e) {
    if (!e.date || e.date === oldS || e.date < S0) e.date = S0;
    if (e.date > E0) e.date = E0;
    if (!e.endDate || e.endDate === oldE || e.endDate > E0) e.endDate = E0;
    if (e.endDate < e.date) e.endDate = e.date;
  });
  fdSet('[data-field="date"]', f.date);
  fdSet('[data-field="endDate"]', f.endDate, f.date);
}
function fdDivision(i, key, v) {
  var f = S.form, e = f.events[i], S0 = f.date, E0 = f.endDate || f.date;
  if (key === "date") {
    if (S0 && v < S0) { toast("A division can't start before the tournament (" + fdDay(S0) + ")", 2600); v = S0; }
    else if (E0 && v > E0) { toast("A division can't start after the tournament ends (" + fdDay(E0) + ")", 2600); v = E0; }
    e.date = v;
    if (!e.endDate || e.endDate < v) e.endDate = v;
  } else {
    if (E0 && v > E0) { toast("A division can't end after the tournament (" + fdDay(E0) + ")", 2600); v = E0; }
    else if (e.date && v < e.date) { toast("The division can't end before it starts (" + fdDay(e.date) + ")", 2600); v = e.date; }
    e.endDate = v;
  }
  fdSet('[data-ef="' + i + ':date"]', e.date, S0, E0);
  fdSet('[data-ef="' + i + ':endDate"]', e.endDate, e.date || S0, E0);
}
// Grow/shrink the entry list without destroying pool assignments people already have.
function syncTeamRows(e) {
  var n = Math.max(0, Math.min(32, parseInt(e.teamCount, 10)));
  if (isNaN(n)) n = 0;
  e.teamCount = n;
  var pc = Math.max(1, Math.min(8, parseInt(e.poolCount, 10) || 1));
  while (e.teams.length > n) e.teams.pop();
  while (e.teams.length < n) e.teams.push({ name: "", players: ["", ""], pool: smallestPool(e.teams, pc) });
  e.teams.forEach(function (t) { t.pool = Math.min(pc - 1, Math.max(0, t.pool || 0)); });
}
function smallestPool(teams, pc) {
  var counts = [], i;
  for (i = 0; i < pc; i++) counts.push(0);
  teams.forEach(function (t) { counts[Math.min(pc - 1, Math.max(0, t.pool || 0))]++; });
  var best = 0;
  for (i = 1; i < pc; i++) if (counts[i] < counts[best]) best = i;
  return best;
}
// Full snake redistribute — only on an explicit "redistribute" tap.
function rebalance(e) {
  if (typeof icOn === "function" && icOn()) return icRebalance(e);
  var pools = TModel.assignPools(e.teams.length, Math.max(1, Math.min(8, parseInt(e.poolCount, 10) || 1)));
  e.teams.forEach(function (t, i) { t.pool = pools[i]; });
}
function syncCourts(f) {
  var n = Math.max(0, Math.min(12, parseInt(f.courtCount, 10) || 0));
  f.courtCount = n;
  var out = [];
  for (var i = 0; i < n; i++) out.push((f.courtNames || [])[i] || ("Court " + (i + 1)));
  f.courtNames = out;
  (f.events || []).forEach(function (e) { e.courts = (e.courts || []).filter(function (c) { return c < n; }); });
}
function formSig(f) {
  if (!f) return "";
  return JSON.stringify(f, function (k, v) { return k === "tab" || k === "step" || k === "error" || k === "saving" ? undefined : v; });
}
function openNew() {
  needPin(function () { S.form = blankForm(); S.formSnap = formSig(S.form); S.screen = "new"; window.scrollTo(0, 0); render(); });
}
function openEdit(id) {
  needPin(function () {
    var t = (S.db.tournaments || []).filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    S.form = {
      mode: "edit", id: t.id, name: t.name, director: t.director || "", directorId: t.directorId || "", fee: t.fee || "",
      regActive: t.regActive !== false, requireTeamName: t.requireTeamName !== false, playerScoring: !!t.playerScoring, waiverOn: t.waiverOn !== false, waiverText: t.waiverText || (DC.org ? "" : WAIVER_DEFAULT), waiverMode: t.waiverText || !DC.org ? "own" : "club", waiverFromClub: !!t.waiverFromClub,
      courtCount: t.courtCount || 0, courtNames: (TModel.courtsOf(t) || []).slice(),
      seqMode: TModel.seqOf(t).mode, seqDivOrder: TModel.seqOf(t).divOrder, seqByDay: TModel.seqOf(t).byDay, seqStages: TModel.seqOf(t).stages,
      seqWas: JSON.stringify(TModel.seqOf(t)),
      themeId: t.themeId && themeOf(t.themeId).id === t.themeId ? t.themeId : "default",
      date: t.date || "", time: t.time || "", endDate: t.endDate || t.date || "", endTime: t.endTime || "",
      address: t.address || "", city: t.city || "", state: t.state || "", zip: t.zip || "", phone: t.phone || "", email: t.email || "", scorePin: t.scorePin || "",
      events: evsOf(t).map(function (e) {
        return {
          id: e.id, eventTypeId: e.eventTypeId, date: e.date || t.date || "", endDate: e.endDate || t.endDate || e.date || t.date || "", time: e.time || "",
          teamCount: (e.teams || []).length, poolCount: e.poolCount || 1, knockout: e.knockout !== false, format: e.format === "elim" || e.format === "mixer" ? e.format : "pools",
          advancePerBracket: e.advancePerBracket || 1, poolRepeat: TModel.poolRepeat(e), crossClub: !!e.crossClub,
          elimType: e.elimType === "double" || e.elimType === "cons" ? e.elimType : "single", deReset: e.deReset !== false,
          mixRounds: e.mixRounds || 6, mixGames: e.mixGames || 5, mixSit: (e.mixRounds || 6) - (e.mixGames || 5),
          thirdPlace: e.thirdPlace != null ? !!e.thirdPlace : e.format !== "elim",
          regOpen: e.regOpen !== false, maxTeams: e.maxTeams || 0,
          poolFormat: e.poolFormat, koFormat: e.koFormat, finalFormat: e.finalFormat,
          courts: (e.courts || []).slice(),
          teams: (e.teams || []).map(function (x) {
            return { name: x.name, players: [(x.players || [])[0] || "", (x.players || [])[1] || ""], pool: x.pool || 0, registered: x.registered || 0, club: x.club || "" };
          })
        };
      }),
      step: 1, error: "",
      clubScore: t.clubScore ? { p: (t.clubScore.p || [10, 7, 5, 3]).slice(), win: t.clubScore.win != null ? t.clubScore.win : 1 } : null
    };
    if (!S.form.events.length) { S.form.events = [blankEvent()]; syncTeamRows(S.form.events[0]); }
    S.formSnap = formSig(S.form);
    S.screen = "edit"; S.menu = null; window.scrollTo(0, 0); render();
  });
}
function dirInvalid(d) {
  if (!d || !String(d.first || "").trim() || !String(d.last || "").trim()) return "First and last name are required";
  var em = String(d.email || "").trim();
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return "Check the email address";
  return "";
}
function formValid(f) {
  var sp = String(f.scorePin || "").trim();
  if (sp && !/^\d{4,12}$/.test(sp)) return "Results passcode must be 4 to 12 digits.";
  if (!String(f.name).trim()) return "Give the tournament a name.";
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(f.email).trim())) return "Contact email doesn't look right.";
  if (f.endDate && f.date && f.endDate < f.date) return "The end date can't be before the start date.";
  if (f.endDate && f.date && (f.endDate + "T" + (f.endTime || "23:59")) < (f.date + "T" + (f.time || "00:00"))) return "The end date and time must be after the start.";
  var dErr = "", tEnd = f.endDate || f.date;
  f.events.forEach(function (e) {
    if (dErr) return;
    var nm = typeName(e.eventTypeId);
    if (f.date && e.date && e.date < f.date) dErr = nm + ": the division can't start before the tournament starts (" + fdDay(f.date) + ").";
    else if (tEnd && e.date && e.date > tEnd) dErr = nm + ": the division can't start after the tournament ends (" + fdDay(tEnd) + ").";
    else if (tEnd && e.endDate && e.endDate > tEnd) dErr = nm + ": the division can't end after the tournament ends (" + fdDay(tEnd) + ").";
    else if (e.date && e.endDate && e.endDate < e.date) dErr = nm + ": the division's end date can't be before its start date.";
  });
  if (dErr) return dErr;
  if (!f.events.length) return "Add at least one event type to this tournament.";
  var seen = {}, err = "";
  f.events.forEach(function (e) {
    if (err) return;
    if (seen[e.eventTypeId]) { err = "Each event type can only be added once per tournament."; return; }
    seen[e.eventTypeId] = 1;
    var single = evSingle(e), bad = 0;
    filledRows(e).forEach(function (t) {
      if (f.requireTeamName && e.format !== "mixer" && !String(t.name).trim()) bad++;
      if (!String(t.players[0]).trim()) bad++;
      if (!single && !String(t.players[1]).trim()) bad++;
    });
    if (!bad && icOn()) {
      var icErr = "";
      filledRows(e).some(function (t) { icErr = icTeamErr(single ? [t.players[0]] : [t.players[0], t.players[1]], t.club); return !!icErr; });
      if (icErr) { err = typeName(e.eventTypeId) + ": " + icErr + "."; return; }
    }
    if (bad) { err = typeName(e.eventTypeId) + ": " + (single ? "every entry needs a player." : "every team needs both players.") + (f.requireTeamName && e.format !== "mixer" ? (single ? " and a name" : " and a team name") : ""); return; }
    if (e.format === "mixer") {
      var nm2 = {}, dupe = filledRows(e).some(function (t) { var k = String(t.players[0]).trim().toLowerCase(); if (nm2[k]) return true; nm2[k] = 1; });
      if (dupe) { err = typeName(e.eventTypeId) + ": each player can only be entered once."; return; }
      if (!e.regOpen && filledRows(e).length < 4) err = typeName(e.eventTypeId) + ": an individual round robin needs at least 4 players.";
      return;
    }
    if (e.regOpen) return;                       // registration will fill the pools
    var rows = filledRows(e);
    if (!rows.length) { err = typeName(e.eventTypeId) + ": add entries, or switch registration on so people can enter themselves."; return; }
    var counts = {}, i;
    for (i = 0; i < rows.length; i++) counts[rows[i].pool] = (counts[rows[i].pool] || 0) + 1;
    for (i = 0; i < e.poolCount; i++) if ((counts[i] || 0) < 2) { err = typeName(e.eventTypeId) + ": each pool needs at least two teams."; return; }
  });
  return err;
}
// Wholly blank rows are simply dropped, so an event can be created empty.
function filledRows(e) {
  return e.teams.filter(function (t) {
    return String(t.name).trim() || String(t.players[0]).trim() || String(t.players[1] || "").trim();
  });
}
function submitForm() {
  var f = S.form; if (!f) return;
  var err = formValid(f);
  if (err) {
    f.error = err; f.step = 1;
    f.tab = /passcode|name\.$|end date/i.test(err) && !/: /.test(err) ? "general" : /email/i.test(err) && !/: /.test(err) ? "venue" : "div";
    render(); return;
  }
  var payload = {
    name: f.name, directorId: f.directorId || "",
    director: f.directorId && directorOf(f.directorId) ? dirName(directorOf(f.directorId)) : String(f.director || "").trim(), fee: String(f.fee || "").trim(), date: f.date, time: f.time,
    endDate: f.endDate || "", endTime: f.endTime || "",
    address: String(f.address || "").trim(), city: String(f.city || "").trim(), state: String(f.state || "").trim().toUpperCase(), zip: String(f.zip || "").trim(), phone: String(f.phone || "").trim(), email: String(f.email || "").trim(),
    scorePin: f.scorePinTouched ? String(f.scorePin || "").trim() : undefined,
    regActive: f.regActive !== false, requireTeamName: f.requireTeamName !== false,
    playerScoring: !!f.playerScoring, waiverOn: f.waiverOn !== false, waiverText: wvSaveText(f),
    courtCount: parseInt(f.courtCount, 10) || 0,
    courtNames: (f.courtNames || []).map(function (n) { return String(n || "").trim(); }),
    seqMode: f.seqMode === "block" ? "block" : "alternate", seqDivOrder: f.seqDivOrder === "time" ? "time" : "setup",
    seqByDay: f.seqByDay !== false, seqStages: f.seqStages !== false,
    themeId: f.themeId || "default",
    clubScore: icOn() ? (f.clubScore || null) : undefined,
    events: f.events.map(function (e) {
      var single = evSingle(e);
      return {
        id: e.id, eventTypeId: e.eventTypeId, date: e.date || f.date, endDate: e.endDate || f.endDate || e.date || f.date, time: e.time || f.time,
        poolCount: e.format === "mixer" ? 1 : (parseInt(e.poolCount, 10) || 1), knockout: e.format === "mixer" ? false : !!e.knockout, format: e.format === "elim" || e.format === "mixer" ? e.format : "pools",
        mixRounds: parseInt(e.mixRounds, 10) || 6, mixGames: parseInt(e.mixGames, 10) || 5,
        advancePerBracket: parseInt(e.advancePerBracket, 10) || 1, thirdPlace: !!e.thirdPlace,
        poolRepeat: e.format === "elim" || e.format === "mixer" ? 1 : TModel.poolRepeat(e),
        crossClub: e.format !== "elim" && e.format !== "mixer" && !!e.crossClub && icOn(),
        elimType: e.format === "elim" ? (e.elimType || "single") : "single", deReset: e.deReset !== false,
        regOpen: !!e.regOpen, maxTeams: parseInt(e.maxTeams, 10) || 0,
        poolFormat: e.poolFormat, koFormat: e.koFormat, finalFormat: e.finalFormat,
        courts: (e.courts || []).filter(function (c) { return c < (parseInt(f.courtCount, 10) || 0); }),
        teams: filledRows(e).map(function (t) {
          return { name: e.format === "mixer" ? t.players[0].trim() : t.name.trim(), pool: e.format === "mixer" ? 0 : t.pool, registered: t.registered || 0, players: single ? [t.players[0].trim()] : [t.players[0].trim(), t.players[1].trim()], club: icOn() && t.club ? t.club : undefined };
        })
      };
    })
  };
  var newMode = f.mode === "new";
  // A changed sequence setting rebuilds the running order from scratch.
  if (!newMode && f.seqWas && f.seqWas !== JSON.stringify(TModel.seqOf(payload))) payload.order = [];
  post(newMode ? { action: "create", tournament: payload } : { action: "update", tournamentId: f.id, tournament: payload })
    .then(function (d) {
      if (!d) return;
      S.form = null;
      if (newMode) {
        var list = S.db.tournaments || [];
        var made = list[list.length - 1];
        S.tourId = made ? made.id : null;
        S.evId = made && made.events && made.events[0] ? made.events[0].id : null;
        S.screen = S.tourId ? "event" : "home";
        S.tab = "teams";
      } else {
        S.tourId = f.id; S.evId = null; S.screen = "event";
      }
      window.scrollTo(0, 0);
      toast(newMode ? "Tournament created" : "Changes saved");
    });
}

// ---- events ---------------------------------------------------------------
document.addEventListener("click", function (e) {
  var t = e.target.closest("[data-act]");
  if (!t) return;
  var act = t.getAttribute("data-act"), val = t.getAttribute("data-val");
  if (t.hasAttribute("data-back") && e.target !== t) return;

  if (act === "open") {
    S.tourId = val; S.screen = "event"; S.tab = "now"; S.menu = null;
    var tt = tour(); S.evId = tt && tt.events && tt.events[0] ? tt.events[0].id : null;
    window.scrollTo(0, 0); return render();
  }
  if (act === "openreg") {
    var bits = val.split("|");
    S.tourId = bits[0]; S.screen = "event"; S.tab = "teams"; S.menu = null;
    var to = tour();
    if (bits[1]) S.evId = bits[1];
    else {
      var open = evsOf(to).filter(function (x) {
        return x.regOpen !== false && (!x.maxTeams || (x.teams || []).length < x.maxTeams);
      })[0];
      S.evId = (open || evsOf(to)[0] || {}).id || null;
    }
    window.scrollTo(0, 0); return render();
  }
  if (act === "pickev") { S.evId = val; S.editing = null; window.scrollTo(0, 0); return render(); }  if (act === "home") { S.screen = "home"; S.tourId = null; S.evId = null; S.menu = null; S.form = null; window.scrollTo(0, 0); return render(); }
  if (act === "tab") { S.tab = val; S.editing = null; window.scrollTo(0, 0); return render(); }
  if (act === "new") return openNew();
  if (themeAct(act, val)) return;
  if (act === "backform") { S.thDraft = null; S.screen = S.retScreen || "home"; S.retScreen = null; window.scrollTo(0, 0); return render(); }
  if (act === "edit") return openEdit(val);
  if (act === "menu") { S.menu = S.menu === val ? null : val; return render(); }
  if (act === "archtoggle") { S.archOpen = !S.archOpen; S.menu = null; return render(); }
  if (act === "closemenu") { S.menu = null; return render(); }
  if (act === "refresh") { S.sync = "loading"; render(); load(); return; }

  // ---- event type table ----
  if (act === "opentypes") {
    return needPin(function () { S.retScreen = (S.screen === "new" || S.screen === "edit") && S.form ? S.screen : null; S.screen = "types"; S.typeDraft = {}; S.newType = { name: "", singles: false }; window.scrollTo(0, 0); render(); });
  }
  if (act === "formnewtype") { var ei = +val; S.formType = S.formType && S.formType.ev === ei ? null : { ev: ei, name: "", singles: false }; return render(); }
  if (act === "formaddtype") {
    var ft = S.formType, fnm = ft ? String(ft.name || "").trim() : "";
    if (!fnm) { toast("Name the event type"); return; }
    if (types().some(function (x) { return x.name.toLowerCase() === fnm.toLowerCase(); })) { toast("That event type already exists", 2600); return; }
    return needPin(function () {
      var before = types().map(function (x) { return x.id; });
      post({ action: "addEventType", name: fnm, singles: !!ft.singles }, "Event type added")
        .then(function (r) {
          if (!r) return;
          var hit = types().filter(function (x) { return before.indexOf(x.id) < 0; })[0] ||
            types().filter(function (x) { return x.name.toLowerCase() === fnm.toLowerCase(); })[0];
          if (hit && S.form && S.form.events[ft.ev]) S.form.events[ft.ev].eventTypeId = hit.id;
          S.formType = null; render();
        });
    });
  }
  if (act === "addtype") {
    var nm = String(S.newType.name || "").trim();
    if (!nm) { toast("Name the event type"); return; }
    return needPin(function () {
      post({ action: "addEventType", name: nm, singles: !!S.newType.singles }, "Event type added")
        .then(function () { S.newType = { name: "", singles: false }; render(); });
    });
  }
  if (act === "savetype") {
    var d = S.typeDraft[val];
    if (!d || !String(d.name || "").trim()) { toast("Name cannot be empty"); return; }
    return needPin(function () { post({ action: "renameEventType", id: val, name: d.name.trim(), singles: !!d.singles }, "Saved"); });
  }
  if (act === "deltype") {
    if (typeInUse(val)) { toast("In use by a tournament", 2600); return; }
    return needPin(function () { post({ action: "removeEventType", id: val }, "Event type removed"); });
  }
  if (act === "togsingles") {
    var row = S.typeDraft[val] || (S.typeDraft[val] = { name: typeName(val), singles: typeSingles(val) });
    row.singles = !row.singles; return render();
  }
  if (act === "tognewsingles") { S.newType.singles = !S.newType.singles; return render(); }

  // ---- tournament directors ----
  if (act === "opendirs") {
    return needPin(function () { S.retScreen = (S.screen === "new" || S.screen === "edit") && S.form ? S.screen : null; S.screen = "dirs"; S.dirDraft = {}; S.newDir = { first: "", last: "", email: "" }; window.scrollTo(0, 0); render(); });
  }
  if (act === "adddir" || act === "formadddir") {
    var nd = act === "adddir" ? S.newDir : S.formDir;
    var bad = dirInvalid(nd); if (bad) { toast(bad, 2600); return; }
    return needPin(function () {
      post({ action: "addDirector", first: nd.first.trim(), last: nd.last.trim(), email: String(nd.email || "").trim() }, "Director added")
        .then(function (r) {
          if (!r) return;
          if (act === "adddir") S.newDir = { first: "", last: "", email: "" };
          else if (S.form) {
            var list = S.db.directors || [], hit = r.id ? directorOf(r.id) : list[list.length - 1];
            if (hit) { S.form.directorId = hit.id; S.form.director = dirName(hit); }
            S.formDir = null;
          }
          render();
        });
    });
  }
  if (act === "formnewdir") { S.formDir = S.formDir ? null : { first: "", last: "", email: "" }; return render(); }
  if (act === "savedir") {
    var dd = S.dirDraft[val] || directorOf(val);
    var bad2 = dirInvalid(dd); if (bad2) { toast(bad2, 2600); return; }
    return needPin(function () { post({ action: "updateDirector", id: val, first: dd.first.trim(), last: dd.last.trim(), email: String(dd.email || "").trim() }, "Saved"); });
  }
  if (act === "deldir") {
    if (dirInUse(val)) { toast("Assigned to a tournament", 2600); return; }
    return needPin(function () { post({ action: "removeDirector", id: val }, "Director removed"); });
  }

  if (act === "invite") { if (val) S.tourId = val; S.screen = "invite"; S.menu = null; window.scrollTo(0, 0); return render(); }
  if (act === "backevent") { S.screen = "event"; window.scrollTo(0, 0); return render(); }
  if (act === "schedall") { S.schedAll = val === "1"; window.scrollTo(0, 0); return render(); }
  if (act === "toggleregactive") { S.form.regActive = !S.form.regActive; return render(); }
  if (act === "togglereqname") { S.form.requireTeamName = !S.form.requireTeamName; return render(); }
  if (act === "schedqreset") { S.schedQ = ""; return render(); }
  if (act === "schedqapply") {
    var inp = document.querySelector('input[data-field="schedQ"]');
    S.schedQ = inp ? inp.value : "";
    return render();
  }
  if (act === "grpall") { S.grpAll = val === "1"; window.scrollTo(0, 0); return render(); }
  if (act === "invdl") return downloadInvite();
  if (act === "invreset") return needPin(resetInv);
  if (act === "invunlock") return needPin(function () { render(); });
  if (act === "invshare") return shareInvite();
  if (act === "joinwait") {
    var tw = tour(), ew = ev(); if (!tw || !ew) return;
    var sw = evSingle(ew), needNameW = tw.requireTeamName !== false && ew.format !== "mixer";
    var wt = String(S.wl.team || "").trim(), w1 = String(S.wl.p1 || "").trim(), w2 = String(S.wl.p2 || "").trim();
    if ((needNameW && !wt) || !w1 || (!sw && !w2)) { toast(sw ? "Player name needed" : "Your name and partner needed"); return; }
    var wErr = icTeamErr(sw ? [w1] : [w1, w2], S.wl.club); if (wErr) { toast(wErr, 3200); return; }
    S.wlBusy = true; render();
    post({ action: "waitlist", tournamentId: tw.id, eventId: ew.id, team: wt, p1: w1, p2: w2, club: icOn() ? S.wl.club : undefined }).then(function (d) {
      S.wlBusy = false;
      if (d) { S.wl = { team: "", p1: "", p2: "" }; toast("You\u2019re on the waitlist", 2600); }
      else render();
    });
    return;
  }
  if (act === "promotewait") {
    var tp = tour(), ep = ev(); if (!tp || !ep) return;
    return needPin(function () { post({ action: "promoteWait", tournamentId: tp.id, eventId: ep.id, id: val }, "Moved into the draw"); });
  }
  if (act === "delwait") {
    var td = tour(), ed = ev(); if (!td || !ed) return;
    return needPin(function () { post({ action: "removeWait", tournamentId: td.id, eventId: ed.id, id: val }, "Removed from waitlist"); });
  }
  if (act === "divlist") { S.tourId = val; S.rosAll = true; S.rosFrom = "home"; S.screen = "roster"; S.menu = null; window.scrollTo(0, 0); return render(); }
  if (act === "backroster") { var rf = S.rosFrom; S.rosFrom = null; S.screen = rf === "home" ? "home" : "event"; if (rf !== "home") S.tab = "teams"; window.scrollTo(0, 0); return render(); }
  if (act === "openroster") { S.rosFrom = null; S.screen = "roster"; S.menu = null; window.scrollTo(0, 0); return render(); }
  if (act === "openhelp") { S.helpBack = { screen: S.screen, tab: S.tab }; S.screen = "help"; S.menu = null; window.scrollTo(0, 0); return render(); }
  if (act === "backhelp") { var hb = S.helpBack || { screen: "home" }; S.screen = hb.screen; if (hb.tab) S.tab = hb.tab; S.helpBack = null; window.scrollTo(0, 0); return render(); }
  if (act === "backteams") { S.screen = "event"; S.tab = "teams"; window.scrollTo(0, 0); return render(); }
  if (act === "rosall") { S.rosAll = val === "1"; window.scrollTo(0, 0); return render(); }
  if (act === "openprint") { S.screen = "print"; S.menu = null; window.scrollTo(0, 0); return render(); }
  if (act === "backsched") { S.screen = "event"; S.tab = "sched"; window.scrollTo(0, 0); return render(); }
  if (act === "doprint") { window.print(); return; }

  // ---- court order ----
  if (act === "mvup" || act === "mvdn") {
    var tm = tour(); if (!tm) return;
    return needPin(function () { moveGame(tm, +val, act === "mvup" ? +val - 1 : +val + 1); });
  }
  if (act === "courtpick") { S.courtPick = val; return render(); }
  if (act === "seqset" && S.form) {
    var sqp = val.split(":"), sqv = sqp[1];
    S.form[sqp[0]] = sqv === "true" ? true : sqv === "false" ? false : sqv; return render();
  }
  if (act === "evcourt" && S.form) {
    var ecp = val.split(":"), ece = S.form.events[+ecp[0]], ecc = +ecp[1];
    if (!ece) return;
    var ecl = (ece.courts || []).slice(), ecx = ecl.indexOf(ecc);
    if (ecp[1] === "all") ecl = []; else if (ecx >= 0) ecl.splice(ecx, 1); else ecl.push(ecc);
    ece.courts = ecl.sort(function (a, b) { return a - b; }); return render();
  }
  if (act === "courtclose") { S.courtPick = null; return render(); }
  if (act === "qualpick") { S.qualPick = val; return render(); }
  if (act === "elimview") { S.elimView = val; return render(); }
  if (act === "renumber") {
    // From Edit setup (the form's tournament) or from the Order tab (the open tournament).
    var tr = (S.db.tournaments || []).filter(function (x) { return x.id === (S.form ? S.form.id : S.tourId); })[0];
    if (!tr) return;
    return needPin(function () {
      var map = {};
      TModel.master(tr).forEach(function (r, i) { (map[r.ev.id] = map[r.ev.id] || {})[r.m.id] = i + 1; });
      (tr.events || []).forEach(function (ev) { ev.gameNo = map[ev.id] || {}; });
      cacheDb(); render();
      post({ action: "setGameNo", tournamentId: tr.id, map: map }, "Game numbers now follow the running order");
    });
  }
  if (act === "renumberreset") {
    var tr2 = (S.db.tournaments || []).filter(function (x) { return x.id === (S.form && S.form.id); })[0];
    if (!tr2) return;
    return needPin(function () {
      (tr2.events || []).forEach(function (ev) { ev.gameNo = {}; });
      cacheDb(); render();
      post({ action: "setGameNo", tournamentId: tr2.id, map: {} }, "Default game numbers restored");
    });
  }
  if (act === "qualclose") { S.qualPick = null; return render(); }
  if (act === "togglebye") {
    var bParts = val.split("|"), bEid = bParts[0], bTeam = bParts[1];
    var tb = tour(); if (!tb) return;
    var eb = (tb.events || []).filter(function (x) { return x.id === bEid; })[0]; if (!eb) return;
    return needPin(function () {
      eb.byeTeams = eb.byeTeams || [];
      var bi = eb.byeTeams.indexOf(bTeam);
      if (bi === -1) eb.byeTeams.push(bTeam); else eb.byeTeams.splice(bi, 1);
      cacheDb(); render();
      post({ action: "toggleBye", tournamentId: tb.id, eventId: bEid, team: bTeam }, "Updated");
    });
  }
  if (act === "setqual") {
    var qParts = val.split("@@"), qEid = qParts[0], qSlot = qParts[1], qTeam = qParts[2];
    var tq = tour(); if (!tq) return;
    var eq = (tq.events || []).filter(function (x) { return x.id === qEid; })[0]; if (!eq) return;
    return needPin(function () {
      eq.qualOverride = eq.qualOverride || {};
      if (qTeam === "auto") delete eq.qualOverride[qSlot];
      else {
        Object.keys(eq.qualOverride).forEach(function (k) { if (eq.qualOverride[k] === qTeam) delete eq.qualOverride[k]; });
        eq.qualOverride[qSlot] = qTeam;
      }
      S.qualPick = null; cacheDb(); render();
      post({ action: "setQual", tournamentId: tq.id, eventId: qEid, slot: qSlot, team: qTeam === "auto" ? "" : qTeam }, "Updated");
    });
  }
  if (act === "setcourt") {
    var cSep = val.indexOf("@@"), cKey = val.slice(0, cSep), cIdx = val.slice(cSep + 2);
    var tcm = tour(); if (!tcm) return;
    var cRow = TModel.master(tcm).filter(function (r) { return r.key === cKey; })[0];
    if (cIdx !== "auto" && cRow && cRow.courtsOk.indexOf(+cIdx) < 0) { toast("That court isn’t assigned to " + typeName(cRow.ev.eventTypeId)); return; }
    return needPin(function () {
      var mp = {}, src = tcm.courtMap || {};
      Object.keys(src).forEach(function (k) { mp[k] = src[k]; });
      if (cIdx === "auto") delete mp[cKey]; else mp[cKey] = +cIdx;
      tcm.courtMap = mp; S.courtPick = null; cacheDb(); render();
      post({ action: "setCourts", tournamentId: tcm.id, courtMap: mp }, "Court updated");
    });
  }
  if (act === "autosort") {
    var ta = tour(); if (!ta) return;
    return needPin(function () {
      // Planning can take a moment on a big day: show that first, then plan.
      toast("Planning the court order\u2026", 4000);
      setTimeout(function () {
        var keys = TModel.autoOrder(ta);
        ta.order = keys; cacheDb(); render();
        post({ action: "setOrder", tournamentId: ta.id, order: keys }, "Court order rebuilt");
      }, 30);
    });
  }
  if (act === "mixgen" || act === "mixgo") {
    var tx = tour(), ex = ev(); if (!tx || !ex) return;
    return needPin(function () {
      var names = (ex.teams || []).map(function (p) { return (p.players || [])[0] || p.name; });
      var res = TModel.mixGenerate(names, ex.mixRounds || 6, ex.mixGames || 5, TModel.courtsOf(tx).length);
      if (res.error) { toast(res.error, 3600); return; }
      var scored = Object.keys(ex.results || {}).filter(function (k) { return k.charAt(0) === "X"; }).length;
      if (act === "mixgen" && scored) { S.mixAsk = scored; return render(); }
      S.mixAsk = 0;
      ex.mixSched = { rounds: res.rounds, at: Date.now() };
      Object.keys(ex.results || {}).forEach(function (k) { if (k.charAt(0) === "X") delete ex.results[k]; });
      cacheDb(); render();
      post({ action: "setMix", tournamentId: tx.id, eventId: ex.id, rounds: res.rounds }, "Matches drawn");
    });
  }
  if (act === "mixcancel") { S.mixAsk = 0; return render(); }
  if (act === "schedscore") {
    var cut = val.indexOf("|");
    S.evId = val.slice(0, cut);
    return openSheet(val.slice(cut + 1));
  }

  if (act === "postnote") {
    var who = String(S.note.who || "").trim(), text = String(S.note.text || "").trim();
    if (!who || !text) { toast("Add your name and a comment"); return; }
    var tid = S.tourId;
    S.noteBusy = true; render();
    post({ action: "note", tournamentId: tid, who: who, text: text }).then(function (d) {
      S.noteBusy = false;
      if (d) { S.note = { who: "", text: "" }; toast("Thanks — comment posted"); }
      else render();
    });
    return;
  }
  if (act === "delnote") {
    return needPin(function () { post({ action: "removeNote", tournamentId: S.tourId, id: val }, "Comment removed"); });
  }
  if (act === "score") return openSheet(val);
  if (act === "scoreev") { var sp = String(val).indexOf("|"); S.evId = val.slice(0, sp); return openSheet(val.slice(sp + 1)); }
  if (act === "sheetclose") { S.editing = null; return render(); }
  if (act === "save") return saveSheet(val);
  if (act === "clear") return clearMatch();
  if (act === "pin") return pinKey(val);
  if (act === "gateclose") { S.gate = null; S.gateThen = null; S.pin = ""; S.bad = false; return render(); }

  if (act === "ftab" && S.form) { S.form.tab = val; S.form.step = 1; S.form.error = ""; return render(); }
  if (act === "step") { S.form.step = parseInt(val, 10); S.form.error = ""; window.scrollTo(0, 0); return render(); }
  if (act === "formcancel") {
    if (S.form && S.formSnap && formSig(S.form) !== S.formSnap && !window.confirm("Discard unsaved changes?")) return;
    S.form = null; S.formSnap = null; S.screen = S.tourId ? "event" : "home"; return render(); }
  if (act === "formsubmit") return submitForm();
  if (act === "addev") {
    var used = {}; S.form.events.forEach(function (x) { used[x.eventTypeId] = 1; });
    var free = types().filter(function (x) { return !used[x.id]; })[0];
    if (!free) { toast("Every event type is already added"); return; }
    var ne = blankEvent(free.id); ne.date = S.form.date; ne.endDate = S.form.endDate || S.form.date; ne.time = S.form.time;
    S.form.events.push(ne); S.form.error = ""; return render();
  }
  if (act === "delev") {
    if (S.form.events.length < 2) { toast("A tournament needs one event"); return; }
    S.form.events.splice(+val, 1); S.form.error = ""; return render();
  }
  if (act === "setrepeat") {
    var rp = val.split(":"), evrp = S.form.events[+rp[0]];
    evrp.poolRepeat = Math.max(1, Math.min(4, parseInt(rp[1], 10) || 1));
    return render();
  }
  if (act === "setelimtype") {
    var et = val.split(":"), eve = S.form.events[+et[0]];
    eve.elimType = et[1] === "double" || et[1] === "cons" ? et[1] : "single";
    if (eve.elimType !== "single") { eve.poolCount = 1; eve.teams.forEach(function (x) { x.pool = 0; }); }
    return render();
  }
  if (act === "setformat") {
    var pf = val.split(":"), evfmt = S.form.events[+pf[0]];
    evfmt.format = pf[1] === "elim" || pf[1] === "mixer" ? pf[1] : "pools";
    if (pf[1] === "clubs") {
      if (!evfmt.crossClub) evfmt.knockout = false;   // a club match is usually just the club games
      evfmt.crossClub = true; evfmt.poolCount = 1; evfmt.teams.forEach(function (x) { x.pool = 0; });
    } else evfmt.crossClub = false;
    if (evfmt.format === "mixer") { evfmt.poolCount = 1; evfmt.teams.forEach(function (x) { x.pool = 0; }); mixLink(evfmt, "mixRounds"); }
    return render();
  }
  if (act === "pool") {
    var bits = val.split(":");
    S.form.events[+bits[0]].teams[+bits[1]].pool = +bits[2];
    return render();
  }
  if (act === "autopool") { rebalance(S.form.events[+val]); return render(); }
  if (act === "addrow") {
    var ea = S.form.events[+val];
    var eaCap = parseInt(ea.maxTeams, 10) || 0;
    if (eaCap && ea.teams.length >= eaCap) { toast("Maximum entries for this event is " + eaCap); return; }
    if (ea.teams.length >= 32) { toast("32 entries is the maximum"); return; }
    ea.teams.push({ name: "", players: ["", ""], pool: smallestPool(ea.teams, Math.max(1, +ea.poolCount || 1)) });
    ea.teamCount = ea.teams.length; S.form.error = ""; return render();
  }
  if (act === "delrow") {
    var pr = val.split(":"), ed = S.form.events[+pr[0]];
    ed.teams.splice(+pr[1], 1); ed.teamCount = ed.teams.length; S.form.error = ""; return render();
  }

  if (act === "editteam") {
    var te = ev(), tt = tour(); if (!te || !tt) return;
    if (tt.locked) { toast("Tournament is locked"); return; }
    return needPin(function () {
      var row = (te.teams || [])[+val]; if (!row) return;
      S.teamEdit = {
        index: +val, name: row.name || "",
        p1: (row.players || [])[0] || "", p2: (row.players || [])[1] || "",
        pool: row.pool || 0, confirm: false, club: row.club || ""
      };
      render();
    });
  }
  if (act === "teamclose") { S.teamEdit = null; return render(); }
  if (act === "teampool") { S.teamEdit.pool = +val; return render(); }
  if (act === "teamsave") {
    var ts = tour(), es = ev(), d = S.teamEdit; if (!ts || !es || !d) return;
    var sg = evSingle(es), needN = ts.requireTeamName !== false && es.format !== "mixer";
    if ((needN && !String(d.name).trim()) || !String(d.p1).trim() || (!sg && !String(d.p2).trim())) { toast("Fill every field"); return; }
    var tErr = icTeamErr(sg ? [d.p1] : [d.p1, d.p2], d.club); if (tErr) { toast(tErr, 3200); return; }
    S.teamEdit = null; render();
    post({ action: "updateTeam", tournamentId: ts.id, eventId: es.id, index: d.index,
      name: String(d.name || "").trim(), p1: d.p1.trim(), p2: d.p2.trim(), pool: d.pool, club: icOn() ? d.club : undefined }, "Entry updated");
    return;
  }
  if (act === "teamaskdel") { S.teamEdit.confirm = true; return render(); }
  if (act === "teamdel") {
    var td = tour(), ed = ev(), dd = S.teamEdit; if (!td || !ed || !dd) return;
    S.teamEdit = null; render();
    post({ action: "removeTeam", tournamentId: td.id, eventId: ed.id, index: dd.index }, "Entry removed");
    return;
  }

  if (act === "register") {
    var tr = tour(), er = ev(); if (!tr || !er) return;
    var sng = evSingle(er), needName = tr.requireTeamName !== false && er.format !== "mixer";
    var team = String(S.reg.team || "").trim(), p1 = String(S.reg.p1 || "").trim(), p2 = String(S.reg.p2 || "").trim();
    if ((needName && !team) || !p1 || (!sng && !p2)) { toast(sng ? "Player name needed" + (needName ? " (and entry name)" : "") : "Your name and partner needed" + (needName ? " (and team name)" : "")); return; }
    var rErr = icTeamErr(sng ? [p1] : [p1, p2], S.reg.club); if (rErr) { toast(rErr, 3200); return; }
    S.regBusy = true; render();
    post({ action: "register", tournamentId: tr.id, eventId: er.id, team: team, p1: p1, p2: p2, club: icOn() ? S.reg.club : undefined }).then(function (d) {
      S.regBusy = false;
      if (d) { S.reg = { team: "", p1: "", p2: "" }; if (waiverOn(tour())) { wvOpen(p1, sng ? "" : p2); toast("You\u2019re in \u2014 now sign the waiver", 2600); } else toast("You\u2019re in \u2014 see you on court", 2600); }
      else render();
    });
    return;
  }

  if (act === "lock" || act === "unlock") {
    return needPin(function () { post({ action: "lock", tournamentId: val, locked: act === "lock" }, act === "lock" ? "Locked" : "Unlocked"); S.menu = null; });
  }
  if (act === "default") { return needPin(function () { post({ action: "setDefault", tournamentId: val }, "Set as default"); S.menu = null; }); }
  if (act === "duplicate") { return needPin(function () { post({ action: "duplicate", tournamentId: val }, "Duplicated"); S.menu = null; }); }
  if (act === "archive") { return needPin(function () { post({ action: "remove", tournamentId: val }, "Archived"); S.menu = null; if (S.tourId === val) { S.screen = "home"; S.tourId = null; } }); }
  if (act === "restore") { return needPin(function () { post({ action: "restore", tournamentId: val }, "Restored"); S.menu = null; }); }
  if (act === "confirmdelete") { S.confirm = val; S.menu = null; return render(); }
  if (act === "confirmclose") { S.confirm = null; return render(); }
  if (act === "purge") {
    return needPin(function () {
      post({ action: "purge", tournamentId: val }, "Deleted");
      S.confirm = null; if (S.tourId === val) { S.screen = "home"; S.tourId = null; S.evId = null; }
    });
  }
});

document.addEventListener("input", function (e) {
  var el = e.target.closest("[data-field],[data-ef],[data-num],[data-team],[data-note],[data-tf],[data-nt],[data-reg],[data-tform],[data-inv],[data-cn],[data-wl],[data-nd],[data-dd],[data-fd],[data-ft],[data-th]");
  if (!el) return;
  if (el.hasAttribute("data-th")) { themeInput(el); return; }
  if (el.hasAttribute("data-cn")) { S.form.courtNames[+el.getAttribute("data-cn")] = el.value; return; }
  if (el.hasAttribute("data-num")) {
    var raw = el.value.replace(/[^0-9]/g, "").slice(0, 2);
    if (raw !== el.value) el.value = raw;
    var n = raw === "" ? 0 : Math.max(0, Math.min(30, parseInt(raw, 10)));
    if (raw !== "" && String(n) !== raw) el.value = String(n);
    var p = el.getAttribute("data-num").split(":");
    S.draft[+p[0]][p[1] === "a" ? "a" : "b"] = n;
    S.draft[+p[0]].played = true;
    return;
  }
  if (el.hasAttribute("data-note")) { S.note[el.getAttribute("data-note")] = el.value; return; }
  if (el.hasAttribute("data-reg")) { S.reg[el.getAttribute("data-reg")] = el.value; return; }
  if (el.hasAttribute("data-wl")) { S.wl[el.getAttribute("data-wl")] = el.value; return; }
  if (el.hasAttribute("data-tform")) { S.teamEdit[el.getAttribute("data-tform")] = el.value; return; }
  if (el.hasAttribute("data-inv")) {
    if (S.inv && S.unlocked) { S.inv[el.getAttribute("data-inv")] = el.value; saveInv(); drawInvite(); }
    return;
  }
  if (el.hasAttribute("data-nt")) { S.newType.name = el.value; return; }
  if (el.hasAttribute("data-nd")) { S.newDir[el.getAttribute("data-nd")] = el.value; return; }
  if (el.hasAttribute("data-ft")) { if (S.formType) { var fk = el.getAttribute("data-ft"); S.formType[fk] = fk === "singles" ? el.checked : el.value; } return; }
  if (el.hasAttribute("data-fd")) { if (S.formDir) S.formDir[el.getAttribute("data-fd")] = el.value; return; }
  if (el.hasAttribute("data-dd")) {
    var dp = el.getAttribute("data-dd").split(":"), base0 = directorOf(dp[0]) || {};
    var dr = S.dirDraft[dp[0]] || (S.dirDraft[dp[0]] = { first: base0.first || "", last: base0.last || "", email: base0.email || "" });
    dr[dp[1]] = el.value; return;
  }
  if (el.hasAttribute("data-tf")) {
    var tid = el.getAttribute("data-tf");
    var row = S.typeDraft[tid] || (S.typeDraft[tid] = { name: typeName(tid), singles: typeSingles(tid) });
    row.name = el.value; return;
  }
  if (el.hasAttribute("data-team")) {
    var q = el.getAttribute("data-team").split(":");
    var trow = S.form.events[+q[0]].teams[+q[1]];
    if (q[2] === "name") trow.name = el.value;
    else if (q[2] === "club") trow.club = el.value;
    else trow.players[+q[3]] = el.value;
    return;
  }
  if (el.hasAttribute("data-ef")) {
    var b = el.getAttribute("data-ef").split(":"), evf = S.form.events[+b[0]], key = b[1];
    if (key === "knockout" || key === "thirdPlace") { evf[key] = el.checked; return render(); }
    if (key === "regOpen") { evf.regOpen = el.checked; return render(); }
    if (key === "deReset") { evf.deReset = el.checked; return render(); }
    if (key === "crossClub") { evf.crossClub = el.checked; if (el.checked) { evf.poolCount = 1; evf.teams.forEach(function (x) { x.pool = 0; }); } return render(); }
    if (key === "teamCount" || key === "poolCount") { evf[key] = el.value; syncTeamRows(evf); if (key === "poolCount") rebalance(evf); return render(); }
    if (/^mix/.test(key)) { evf[key] = el.value; return; }
    if ((key === "date" || key === "endDate") && fdComplete(el.value)) return fdDivision(+b[0], key, el.value);
    evf[key] = el.value;
    if (key === "eventTypeId") return render();
    return;
  }
  if (el.getAttribute("data-field") === "schedQ") return;
  if ((el.getAttribute("data-field") === "date" || el.getAttribute("data-field") === "endDate") && fdComplete(el.value)) return fdTournament(el.getAttribute("data-field"), el.value);
  if (el.getAttribute("data-field") === "scorePin") S.form.scorePinTouched = true;
  if (el.getAttribute("data-field") === "directorId") { S.form.directorId = el.value; var dsel = directorOf(el.value); if (dsel) S.form.director = dirName(dsel); return; }
  S.form[el.getAttribute("data-field")] = el.value;
});
document.addEventListener("keydown", function (e) {
  if (S.gate) {
    if (/^\d$/.test(e.key)) { e.preventDefault(); return pinKey(e.key); }
    if (e.key === "Backspace") { e.preventDefault(); return pinKey("del"); }
    if (e.key === "Enter") { e.preventDefault(); return pinKey("ok"); }
    if (e.key === "Escape") { S.gate = null; S.gateThen = null; S.pin = ""; return render(); }
  }
  if (e.key === "Enter" && e.target && e.target.getAttribute && e.target.getAttribute("data-field") === "schedQ") {
    e.preventDefault();
    S.schedQ = e.target.value;
    render();
  }
});

document.addEventListener("change", function (e) {
  var cc = e.target.closest('[data-field="courtCount"]');
  if (cc && S.form) { S.form.courtCount = cc.value; syncCourts(S.form); return render(); }
  var el = e.target.closest("[data-ef]");
  if (!el) return;
  var b = el.getAttribute("data-ef").split(":"), evf = S.form.events[+b[0]], key = b[1];
  if (key === "knockout" || key === "thirdPlace") { evf[key] = el.checked; return render(); }
  if (key === "regOpen") { evf.regOpen = el.checked; return render(); }
  if (key === "teamCount" || key === "poolCount") { evf[key] = el.value; syncTeamRows(evf); if (key === "poolCount") rebalance(evf); return render(); }
  evf[key] = el.value;
  if (/^mix/.test(key)) mixLink(evf, key);
  render();
});

document.addEventListener("focusin", function (e) {
  var i = e.target.closest("input[data-num]");
  if (i) setTimeout(function () { i.select(); }, 0);
});

function stepScore(i, side, d) {
  var row = S.draft[i]; if (!row) return;
  row[side] = Math.max(0, Math.min(30, row[side] + d));
  row.played = true;
  render();
}
document.addEventListener("click", function (e) {
  var b = e.target.closest("[data-step2]");
  if (!b) return;
  var p = b.getAttribute("data-step2").split(":");
  stepScore(+p[0], p[1] === "a" ? "a" : "b", +p[2]);
});

// The waiver text a tournament saves: "" follows the club's waiver. Own text that
// equals the club's also follows it, unless it was locked in by a signature.
function wvSaveText(f) {
  var txt = String(f.waiverText || "").trim();
  if (f.waiverMode === "club") return "";
  if (!f.waiverFromClub && txt === clubWaiverText().trim()) return "";
  return txt;
}
// ---- start ------------------------------------------------------------------
function startApp() {
  (function () {
    if (/[?&]join(=|&|$)/.test(location.search) && DC.org) { S.screen = "join"; S.join = jnBlank(); return; }
    var pc = /[?&]player=([^&]+)/.exec(location.search);
    if (pc && DC.org) {
      S.screen = "pcard"; S.pcard = decodeURIComponent(pc[1]); S.pcardFrom = "public";
      var pk = /[?&]k=([^&]+)/.exec(location.search);
      if (pk) psCheckKey(S.pcard, decodeURIComponent(pk[1]));
      return;
    }
    // TV display: ?tv=<tournament>
    var tv = /[?&]tv=([^&]+)/.exec(location.search);
    if (tv) { S.tourId = decodeURIComponent(tv[1]); S.screen = "tv"; S.evId = null; return; }
    // Links from game alerts and messages: ?t=<tournament>[&tab=me]
    var tq = /[?&]t=([^&]+)/.exec(location.search);
    if (tq) {
      var tb = /[?&]tab=([a-z]+)/.exec(location.search);
      S.tourId = decodeURIComponent(tq[1]); S.screen = "event"; S.evId = null; S.menu = null;
      S.tab = tb && tb[1] === "me" ? "me" : "now";
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
      return;
    }
    var m = /[?&]waiver=([^&]+)/.exec(location.search);
    if (!m) return;
    S.tourId = decodeURIComponent(m[1]); S.screen = "waiver"; S.wvFrom = { screen: "event", tab: "teams" }; S.wv = wvBlank();
    var tw = tour(); S.evId = tw && tw.events && tw.events[0] ? tw.events[0].id : null;
  })();
  render();
  if (CLOUD) {
    load(true).then(function () { var tw = tour(); if (tw && !S.evId && tw.events && tw.events[0]) { S.evId = tw.events[0].id; render(); } });
    setInterval(function () {
      var ae = document.activeElement;
      var typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
      if (!DC.notFound && !DC.disabled && !S.editing && !S.gate && !S.form && !S.teamEdit && S.screen !== "types" && S.screen !== "invite" && !typing && document.visibilityState !== "hidden") load(true);
    }, 10000);
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") load(true); });
  }
}
// "/" shows the DinkCup landing page once any organization exists; until then
// (and on file:// copies) it is the original site, exactly as before.
function dcCheckRoot() {
  if (!CLOUD) { if (DC.mode === "deciding") { DC.mode = "legacy"; dcTitle(); startApp(); } return; }
  dcLoadOrgs().then(function (list) {
    if (list === null) {
      if (DC.mode === "deciding") { DC.mode = "legacy"; dcTitle(); startApp(); }
      else if (DC.mode === "landing") renderDC();
      return;
    }
    var want = list.length ? "landing" : "legacy";
    try { localStorage.setItem("dc.root", want); } catch (e) {}
    if (DC.mode === "deciding" || (DC.mode === "landing" && want === "legacy")) {
      DC.mode = want; dcTitle();
      if (want === "landing") renderDC(); else startApp();
    } else if (DC.mode === "landing") renderDC();
    // The original site already running switches to the landing page on the next visit.
  });
}
dcTitle();
if (DC.leaving) { /* going to the last club */ }
else if (DC.mode === "admin") renderAdmin();
else if (DC.mode === "org") startApp();
else if (DC.mode === "legacy") { startApp(); dcCheckRoot(); }
else { renderDC(); dcCheckRoot(); }

document.addEventListener("change", function (e) {
  var el = e.target.closest("select[data-nowf]"); if (!el) return;
  if (el.getAttribute("data-nowf") === "div") S.nowDiv = el.value; else S.nowCourt = el.value === "all" ? null : el.value;
  render();
});

document.addEventListener("change", function (e) {
  var el = e.target.closest("select[data-divpick]"); if (!el) return;
  var k = el.getAttribute("data-divpick") === "ros" ? "rosAll" : ({ groups: "grpAll", bracket: "brkAll", recap: "recapAll", teams: "teamsAll" }[S.tab] || "schedAll");
  if (el.value === "all") S[k] = true;
  else { S.evId = el.value; S.editing = null; S[k] = false; }
  window.scrollTo(0, 0);
  render();
});

// ---- running order: move a game from position i to j (tournament-wide) ----
function moveGame(tm, i, j) {
  var mrows = TModel.master(tm), n = mrows.length;
  if (i === j || i < 0 || j < 0 || i >= n || j >= n) return false;
  var sq = TModel.seqOf(tm), ri = mrows[i], lo = Math.min(i, j), hi = Math.max(i, j), k;
  for (k = lo; k <= hi; k++) {
    var rk = mrows[k]; if (k === i) continue;
    if (sq.byDay && rk.day !== ri.day) { toast("Games stay on their division's day"); return false; }
    if (sq.stages ? rk.stageRank !== ri.stageRank : (rk.ev.id === ri.ev.id && rk.stageRank !== ri.stageRank)) { toast("Pool, semifinals, third place and final stay in that order"); return false; }
  }
  var keys = mrows.map(function (r) { return r.key; }), mv = keys.splice(i, 1)[0];
  keys.splice(j, 0, mv);
  tm.order = keys; cacheDb(); render();
  post({ action: "setOrder", tournamentId: tm.id, order: keys });
  return true;
}

// ---- drag and drop on the Order tab (mouse + touch, via pointer events) ----
(function () {
  var D = null;
  function rowsList() { return Array.prototype.slice.call(document.querySelectorAll(".srow[data-row]")); }
  function clearMarks() { rowsList().forEach(function (r) { r.classList.remove("dropa", "dropb"); }); }
  function target(y) {
    var rows = rowsList().filter(function (r) { return r !== D.row; }), best = null;
    for (var k = 0; k < rows.length; k++) {
      var b = rows[k].getBoundingClientRect();
      if (y < b.top + b.height / 2) { best = { row: rows[k], before: true }; break; }
      best = { row: rows[k], before: false };
    }
    return best;
  }
  function autoScroll() {
    if (!D) return;
    var edge = 70, vh = window.innerHeight, dy = 0;
    if (D.y < edge) dy = -Math.ceil((edge - D.y) / 5);
    else if (D.y > vh - edge - 70) dy = Math.ceil((D.y - (vh - edge - 70)) / 5);
    if (dy) { window.scrollBy(0, dy); move(D.y); }
    D.raf = requestAnimationFrame(autoScroll);
  }
  function move(y) {
    D.y = y;
    D.row.style.transform = "translateY(" + (y - D.startY + (window.scrollY - D.startScroll)) + "px)";
    clearMarks();
    D.tgt = target(y);
    if (D.tgt) D.tgt.row.classList.add(D.tgt.before ? "dropa" : "dropb");
  }
  function end(cancel) {
    if (!D) return;
    cancelAnimationFrame(D.raf);
    var from = D.from, tg = D.tgt, moved = D.active;
    D.row.classList.remove("dragging"); D.row.style.transform = "";
    document.body.classList.remove("dragon");
    clearMarks(); D = null; S.dragging = false;
    if (S.renderPending) { S.renderPending = false; render(); }
    if (cancel || !moved || !tg) return;
    var to = +tg.row.getAttribute("data-row");
    // Translate "drop before/after row X" into the final index once the game is removed.
    var j = tg.before ? (to > from ? to - 1 : to) : (to > from ? to : to + 1);
    if (j === from) return;
    var tm = tour(); if (!tm) return;
    needPin(function () { moveGame(tm, from, j); });
  }
  document.addEventListener("pointerdown", function (e) {
    var h = e.target.closest("[data-drag]");
    if (!h || (e.pointerType === "mouse" && e.button !== 0)) return;
    var row = h.closest(".srow"); if (!row) return;
    e.preventDefault();
    D = { from: +h.getAttribute("data-drag"), row: row, startY: e.clientY, startScroll: window.scrollY, y: e.clientY, active: false, id: e.pointerId };
    try { h.setPointerCapture(e.pointerId); } catch (x) {}
  });
  document.addEventListener("pointermove", function (e) {
    if (!D || e.pointerId !== D.id) return;
    if (!D.active) {
      if (Math.abs(e.clientY - D.startY) < 6) return;
      D.active = true; S.dragging = true;
      D.row.classList.add("dragging"); document.body.classList.add("dragon");
      D.raf = requestAnimationFrame(autoScroll);
    }
    e.preventDefault();
    move(e.clientY);
  }, { passive: false });
  document.addEventListener("pointerup", function (e) { if (D && e.pointerId === D.id) end(false); });
  document.addEventListener("pointercancel", function () { end(true); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") end(true); });
})();
