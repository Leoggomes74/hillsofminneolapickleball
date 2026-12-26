// Tournament-day tools: TV display, check-in, partner finder, DUPR results file.

function qkNorm(s) { return String(s || "").trim().toLowerCase(); }
function qkStaff() { return !!S.unlocked; }
function qkOrg() { return !!(S.unlocked && !S.scorer); }
// Players of one side of a game, as names.
function qkSide(ev, m, a) {
  if (ev.format === "mixer") return ((a ? m.pa : m.pb) || []).filter(Boolean);
  var nm = a ? m.teamA : m.teamB, tm = (ev.teams || []).filter(function (x) { return x.name === nm; })[0];
  var ps = tm ? (tm.players || []).filter(Boolean) : [];
  return ps.length ? ps : (nm ? [nm] : []);
}
// Everyone in the tournament (or one division): [{key, name, ev, team}]
function qkPeople(t, evOnly) {
  var out = [], seen = {};
  (t.events || []).forEach(function (ev) {
    if (evOnly && ev.id !== evOnly) return;
    var mix = ev.format === "mixer";
    (ev.teams || []).forEach(function (tm) {
      var ps = (tm.players || []).filter(Boolean), names = mix ? [ps[0] || tm.name] : (ps.length ? ps : [tm.name]);
      names.forEach(function (n) {
        var k = qkNorm(n); if (!k) return;
        if (!seen[k]) { seen[k] = { key: k, name: String(n).trim(), evs: [], team: tm.name }; out.push(seen[k]); }
        seen[k].evs.push(ev);
      });
    });
  });
  return out;
}

// ---- TV display --------------------------------------------------------------
// /<club>?tv=<tournament>: courts, what's on and next, latest results. Big type,
// refreshes on its own every few seconds like every page.
var TV = { lock: null };
function tvKeepAwake() {
  if (TV.lock || !navigator.wakeLock || !navigator.wakeLock.request) return;
  navigator.wakeLock.request("screen").then(function (l) { TV.lock = l; l.addEventListener("release", function () { TV.lock = null; }); }).catch(function () {});
}
document.addEventListener("visibilitychange", function () { if (S.screen === "tv" && document.visibilityState === "visible") tvKeepAwake(); });
function tvTeam(ev, m, a, score) {
  var nm = a ? m.teamA : m.teamB, ps = qkSide(ev, m, a);
  var showNm = ev.format !== "mixer" && ps.join(" & ") !== nm;
  return '<div class="tvteam' + (m.winner && m.winner === nm ? ' won' : '') + '"><div><b>' + esc(showNm ? nm : ps.join(" & ")) + '</b>' +
    (showNm ? '<span>' + esc(ps.join(" & ")) + '</span>' : '') + '</div>' + (score != null ? '<em>' + score + '</em>' : '') + '</div>';
}
function viewTV() {
  var t = tour();
  if (!t) return '<div class="tv"><div class="tvempty">Loading\u2026</div></div>';
  tvKeepAwake();
  var rows = TModel.master(t), cn = TModel.courtsOf(t), open = rows.filter(function (r) { return r.m.status !== "done"; });
  var day = open.length ? open[0].day : null;
  var now = new Date(), clock = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  var h = '<div class="tv"><div class="tvhd"><div><div class="tvclub">' + esc(DC.name || "DinkCup") + '</div><h1>' + esc(t.name) + '</h1></div>' +
    '<div class="tvclock">' + esc(clock) + '</div><button class="tvexit" data-qk="tvexit" aria-label="Exit TV display">\u2715</button></div>';
  if (!rows.length) return h + '<div class="tvempty">The games appear here once the divisions are drawn.</div></div>';
  var cur = rows.filter(function (r) { return r.m.status !== "done" && r.day === day && r.m.teamA && r.m.teamB && r.m.ready !== false; });
  // Teams playing right now, so a court's next game can say what it waits for.
  var busy = {};
  cur.forEach(function (r) { if (r.m.status === "live") { busy[r.m.teamA] = r.m.no; busy[r.m.teamB] = r.m.no; } });
  var gameCard = function (r, label, big) {
    var m = r.m, live = m.status === "live";
    if (!live) { var w = busy[m.teamA] || busy[m.teamB]; if (w) label += " \u00b7 waiting for Game #" + w + " to finish"; }
    var sc = live ? [m.ptsA, m.ptsB] : [null, null];
    return '<div class="tvgame' + (big ? ' big' : '') + (live ? ' live' : '') + '"><div class="tvk">' + (live ? '<i></i>Live' : esc(label)) + ' \u00b7 Game #' + m.no + ' \u00b7 ' + esc(typeName(r.ev.eventTypeId)) + (m.stageLabel ? ' \u00b7 ' + esc(m.stageLabel) : '') + '</div>' +
      tvTeam(r.ev, m, true, sc[0]) + tvTeam(r.ev, m, false, sc[1]) + '</div>';
  };
  h += '<div class="tvmain"><div class="tvcourts">';
  if (!cur.length) h += '<div class="tvempty">' + (open.length ? 'Waiting for the next round\u2026' : 'All games are finished. Thanks for playing!') + '</div>';
  else if (cn.length) {
    cn.forEach(function (name, ci) {
      var q = cur.filter(function (r) { return r.courtIdx === ci; });
      if (!q.length) return;
      h += '<div class="tvcourt"><div class="tvcn">' + esc(name) + '</div>' + gameCard(q[0], "Up next", true) +
        (q[1] ? '<div class="tvnext">Next: ' + esc(qkSide(q[1].ev, q[1].m, true).join(" & ")) + ' <i>vs</i> ' + esc(qkSide(q[1].ev, q[1].m, false).join(" & ")) + ' <span>Game #' + q[1].m.no + '</span></div>' : '') + '</div>';
    });
  } else {
    h += '<div class="tvcourt wide"><div class="tvcn">Up next</div>' + cur.slice(0, 6).map(function (r, i) { return gameCard(r, i ? "Then" : "Next", i === 0); }).join('') + '</div>';
  }
  h += '</div><div class="tvside"><div class="tvcn">Latest results</div>';
  var done = rows.filter(function (r) { return r.m.status === "done" && r.m.winner; }).slice(-8).reverse();
  h += done.length ? done.map(function (r) {
    var m = r.m, aw = m.winner === m.teamA;
    var line = (m.games || []).filter(function (g) { return g.status === "done"; }).map(function (g) { return g.a + "\u2013" + g.b; }).join(", ");
    return '<div class="tvres"><div class="tvk">Game #' + m.no + ' \u00b7 ' + esc(typeName(r.ev.eventTypeId)) + '</div>' +
      '<div class="' + (aw ? 'w' : '') + '">' + esc(qkSide(r.ev, m, true).join(" & ")) + '</div><div class="' + (aw ? '' : 'w') + '">' + esc(qkSide(r.ev, m, false).join(" & ")) + '</div><em>' + esc(line) + '</em></div>';
  }).join('') : '<div class="tvsmall">No results yet.</div>';
  return h + '</div></div><div class="tvfoot">Follow live on your phone: <b>' + esc(location.host + location.pathname) + '</b> \u00b7 DinkCup</div></div>';
}

// ---- check-in -----------------------------------------------------------------
function ckIn(t, k) { return !!((t.checkin || {})[k]); }
function ckCount(t) { var all = qkPeople(t); return { n: all.length, here: all.filter(function (p) { return ckIn(t, p.key); }).length }; }
// On the Now tab for the desk.
function ckBar(t) {
  if (!qkStaff() || t.archived) return "";
  var c = ckCount(t); if (!c.n) return "";
  return '<button class="ckbar" data-qk="ckopen"><span>\ud83d\udccd Check-in</span><b>' + c.here + ' of ' + c.n + ' here</b>' + (t.checkinOpen ? '<i>Players can check in</i>' : '') + '<span class="ckgo">\u203a</span></button>';
}
// On the Me tab for players.
function ckMe(t, p) {
  if (!t.checkinOpen || t.locked || t.archived) return "";
  if (ckIn(t, p.key)) return '<div class="ckme on">\u2713 You\u2019re checked in. Have a great day!</div>';
  return '<div class="ckme"><div><b>\ud83d\udccd Check in</b><span>Let the desk know you\u2019re here.</span></div><button class="tbtn go" data-qk="ckself">I\u2019m here</button></div>';
}
function viewCheckin() {
  var t = tour(); if (!t) { S.screen = "home"; return viewHome(); }
  var f = S.ck || (S.ck = { q: "", missing: false });
  var c = ckCount(t);
  var h = '<div class="hd noprint"><button class="back" data-qk="ckback">\u2039</button><div class="hdmain"><h1>Check-in</h1><div class="sub">' + esc(t.name) + ' \u00b7 ' + c.here + ' of ' + c.n + ' here</div></div></div>';
  if (qkOrg()) h += '<div class="ckopt"><div><b>Players check in from their phone</b><span>' + (t.checkinOpen ? 'On \u2014 the Me tab shows an \u201cI\u2019m here\u201d button.' : 'Off \u2014 only the desk checks people in.') + '</span></div>' +
    '<button class="tbtn' + (t.checkinOpen ? '' : ' go') + '" data-qk="ckself' + (t.checkinOpen ? 'off' : 'on') + '">' + (t.checkinOpen ? 'Turn off' : 'Turn on') + '</button></div>';
  h += '<div class="ckfilter"><input type="search" data-qkq="1" value="' + esc(f.q) + '" placeholder="Search a name"><button class="tbtn' + (f.missing ? ' go' : '') + '" data-qk="ckmissing">' + (f.missing ? 'Not here yet' : 'Everyone') + '</button></div>';
  var q = qkNorm(f.q);
  (t.events || []).forEach(function (ev) {
    var ppl = qkPeople(t, ev.id).filter(function (p) { return (!q || p.key.indexOf(q) >= 0 || qkNorm(p.team).indexOf(q) >= 0) && (!f.missing || !ckIn(t, p.key)); });
    if (!ppl.length) return;
    var here = qkPeople(t, ev.id).filter(function (p) { return ckIn(t, p.key); }).length, all = qkPeople(t, ev.id).length;
    h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(ev.eventTypeId)) + '</span><span>' + here + ' of ' + all + ' here</span></div>';
    var byTeam = {};
    ppl.forEach(function (p) { (byTeam[p.team] = byTeam[p.team] || []).push(p); });
    Object.keys(byTeam).forEach(function (tn) {
      var list = byTeam[tn], showTeam = ev.format !== "mixer" && !(list.length === 1 && list[0].name === tn);
      h += '<div class="ckteam">' + (showTeam ? '<div class="ckt">' + esc(tn) + '</div>' : '') + list.map(function (p) {
        var on = ckIn(t, p.key), rec = (t.checkin || {})[p.key];
        return '<button class="ckp' + (on ? ' on' : '') + '" data-qk="cktoggle" data-name="' + esc(p.name) + '"><span class="ckbox">' + (on ? '\u2713' : '') + '</span><span class="ckn">' + esc(p.name) + '</span>' +
          (on && rec ? '<span class="ckat">' + (rec.self ? 'self \u00b7 ' : '') + esc(new Date(rec.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    });
  });
  return h + '<div class="pad"></div>';
}

// ---- partner finder ---------------------------------------------------------
function pfTokKey(t) { return dcKey("pf." + t.id); }
function pfToks(t) { try { return JSON.parse(localStorage.getItem(pfTokKey(t)) || "{}"); } catch (e) { return {}; } }
function pfSaveTok(t, id, tok) { try { var x = pfToks(t); x[id] = tok; localStorage.setItem(pfTokKey(t), JSON.stringify(x)); } catch (e) {} }
function pfBox(t, e) {
  if (evSingle(e) || e.format === "mixer") return "";
  var reg = {}; qkPeople(t, e.id).forEach(function (p) { reg[p.key] = 1; });
  var list = (t.partners || []).filter(function (x) { return x.eid === e.id && !reg[qkNorm(x.name)]; });
  var open = e.regOpen !== false && !t.locked && !t.archived && t.regActive !== false;
  if (!open && !list.length) return "";
  var f = S.pf && S.pf.eid === e.id ? S.pf : null, toks = pfToks(t);
  var h = '<div class="pfbox"><div class="alt">\ud83e\udd1d Looking for a partner' + (list.length ? ' \u00b7 ' + list.length : '') + '</div>';
  if (!list.length) h += '<p class="pfnone">Nobody yet. No partner? Post your name and someone can team up with you.</p>';
  list.forEach(function (x) {
    var mins = Math.round((Date.now() - x.at) / 60000), ago = mins < 60 ? Math.max(1, mins) + ' min ago' : mins < 2880 ? Math.round(mins / 60) + ' h ago' : Math.round(mins / 1440) + ' days ago';
    h += '<div class="pfrow"><div><b>' + esc(x.name) + '</b>' + (x.note ? '<span>' + esc(x.note) + '</span>' : '') + (x.contact ? '<span class="pfc">' + esc(x.contact) + '</span>' : '') + '<i>' + ago + '</i></div>' +
      (toks[x.id] || qkOrg() ? '<button class="tbtn" data-qk="pfdel" data-id="' + esc(x.id) + '">Remove</button>' : '') + '</div>';
  });
  if (open && f) {
    h += '<div class="pfform"><div class="fsec"><label>Your name</label><input type="text" data-pf2="name" value="' + esc(f.name) + '" maxlength="40" placeholder="First and last name"></div>' +
      '<div class="fsec"><label>About you <i>(optional)</i></label><input type="text" data-pf2="note" value="' + esc(f.note) + '" maxlength="100" placeholder="e.g. 3.5, available all day"></div>' +
      '<div class="fsec"><label>How to reach you <i>(optional, everyone sees it)</i></label><input type="text" data-pf2="contact" value="' + esc(f.contact) + '" maxlength="60" placeholder="Phone or email"></div>' +
      '<div class="alacts"><button class="tbtn go" data-qk="pfsend"' + (f.busy ? ' disabled' : '') + '>' + (f.busy ? 'Posting\u2026' : 'Post') + '</button><button class="tbtn" data-qk="pfcancel">Cancel</button></div></div>';
  } else if (open) h += '<button class="tbtn" data-qk="pfnew" data-ev="' + esc(e.id) + '">+ I\u2019m looking for a partner</button>';
  h += '<div class="fnote">Found someone? Register together above \u2014 your post goes away by itself.</div>';
  return h + '</div>';
}

// ---- DUPR results file ----------------------------------------------------------
function duprExport(t) {
  wvApi({ action: "duprExport", tournamentId: t.id, pin: S.pinUsed || "" }).then(function (r) {
    if (r.status !== 200) return toast(r.j.error || "Couldn\u2019t make the file", 3000);
    if (!r.j.matches) return toast("No finished games to export yet", 3000);
    var blob = new Blob(["\ufeff" + r.j.csv], { type: "text/csv" }), a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = (t.name || "tournament").replace(/[^a-z0-9]+/gi, "-") + "-DUPR-results.csv";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    var msg = r.j.matches + " game" + (r.j.matches === 1 ? "" : "s") + " exported";
    if (r.j.missing.length) msg += " \u00b7 " + r.j.missing.length + " player" + (r.j.missing.length === 1 ? " has" : "s have") + " no DUPR ID (add it under Club players)";
    if (r.j.skipped) msg += " \u00b7 " + r.j.skipped + " skipped (team names only, or first name only)";
    toast(msg, 6000);
  });
}

// ---- events -------------------------------------------------------------------
document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("[data-qk],[data-act='checkin'],[data-act='tvmode'],[data-act='dupr']"); if (!b || b.disabled) return;
  var a = b.getAttribute("data-qk") || b.getAttribute("data-act");
  if (a === "checkin" || a === "tvmode" || a === "dupr") {
    var val = b.getAttribute("data-val"); if (val) S.tourId = val;
    S.menu = null;
    var t0 = tour(); if (!t0) return render();
    if (a === "tvmode") { location.href = location.pathname + "?tv=" + encodeURIComponent(t0.id); return; }
    if (a === "dupr") return needPin(function () { render(); duprExport(t0); });
    return needPin(function () { S.ckFrom = S.screen === "home" ? "home" : "event"; S.screen = "checkin"; S.ck = null; window.scrollTo(0, 0); render(); }, true);
  }
  var t = tour();
  if (a === "tvexit") { if (TV.lock) TV.lock.release(); S.screen = "event"; S.tab = "now"; history.replaceState(null, "", location.pathname); return render(); }
  if (!t) return;
  if (a === "ckopen") return needPin(function () { S.ckFrom = "event"; S.screen = "checkin"; S.ck = null; window.scrollTo(0, 0); render(); }, true);
  if (a === "ckback") { S.screen = S.ckFrom || "event"; window.scrollTo(0, 0); return render(); }
  if (a === "ckmissing") { S.ck.missing = !S.ck.missing; return render(); }
  if (a === "cktoggle") {
    var nm = b.getAttribute("data-name"), on = !ckIn(t, qkNorm(nm));
    t.checkin = t.checkin || {};   // show it at once; the save confirms
    if (on) t.checkin[qkNorm(nm)] = { at: Date.now() }; else delete t.checkin[qkNorm(nm)];
    render();
    return post({ action: "checkSet", tournamentId: t.id, name: nm, on: on }, on ? nm + " checked in" : nm + " not checked in");
  }
  if (a === "ckselfon" || a === "ckselfoff") return post({ action: "checkOpen", tournamentId: t.id, on: a === "ckselfon" }, a === "ckselfon" ? "Players can check in from the Me tab" : "Player check-in off");
  if (a === "ckself") {
    var p = mePlayers(t).filter(function (x) { return x.key === meNorm(S.me); })[0]; if (!p) return;
    return wvApi({ action: "checkSelf", tournamentId: t.id, name: p.name }).then(function (r) {
      if (r.status !== 200) return toast(r.j.error || "Couldn\u2019t check in", 3000);
      S.db = upgradeDb(r.j.db); cacheDb(); toast("You\u2019re checked in \u2713"); render();
    });
  }
  if (a === "pfnew") { S.pf = { eid: b.getAttribute("data-ev"), name: "", note: "", contact: "", busy: false }; return render(); }
  if (a === "pfcancel") { S.pf = null; return render(); }
  if (a === "pfsend") {
    var f = S.pf; if (!f || f.busy) return;
    if (String(f.name).trim().split(/\s+/).length < 2) return toast("Enter your first and last name");
    f.busy = true; render();
    return wvApi({ action: "partnerAdd", tournamentId: t.id, eventId: f.eid, name: f.name, note: f.note, contact: f.contact }).then(function (r) {
      f.busy = false;
      if (r.status !== 200) { render(); return toast(r.j.error || "Not posted", 3000); }
      pfSaveTok(t, r.j.id, r.j.token); S.pf = null; S.db = upgradeDb(r.j.db); cacheDb(); toast("Posted \u2014 good luck!"); render();
    });
  }
  if (a === "pfdel") {
    var id = b.getAttribute("data-id"), tok = pfToks(t)[id] || "";
    return wvApi({ action: "partnerDel", tournamentId: t.id, id: id, token: tok, pin: qkOrg() ? S.pinUsed || "" : "" }).then(function (r) {
      if (r.status !== 200 && r.status !== 404) return toast(r.j.error || "Not removed", 3000);
      if (r.j.db) { S.db = upgradeDb(r.j.db); cacheDb(); }
      toast("Removed"); render();
    });
  }
});
document.addEventListener("input", function (e) {
  var el = e.target;
  if (el.getAttribute && el.getAttribute("data-qkq") && S.ck) { S.ck.q = el.value; var pos = el.selectionStart; render(); var n = document.querySelector("[data-qkq]"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) {} } return; }
  var k = el.getAttribute && el.getAttribute("data-pf2");
  if (k && S.pf) S.pf[k] = el.value;
});
