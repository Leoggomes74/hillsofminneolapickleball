// ---- "Me" tab: one player's tournament ---------------------------------------
// Pick a registered player (remembered on this device) and see everything about
// them across every division: what's next, the full game list in running order
// with courts and results, standing / qualification per division, and stats.

function meKey(t) { return "tm-me:" + (t && t.id); }
function meLoad(t) { try { return localStorage.getItem(meKey(t)) || ""; } catch (x) { return ""; } }
function meSave(t, v) { try { if (v) localStorage.setItem(meKey(t), v); else localStorage.removeItem(meKey(t)); } catch (x) {} }
function meNorm(s) { return String(s || "").trim().toLowerCase(); }

// Every registered player across the tournament → entries [{ ev, team }].
function mePlayers(t) {
  var map = {};
  evsOf(t).forEach(function (ev) {
    var mix = ev.format === "mixer";
    (ev.teams || []).forEach(function (team) {
      var ps = (team.players || []).filter(Boolean);
      var names = mix ? [ps[0] || team.name] : (ps.length ? ps : [team.name]);
      names.forEach(function (n) {
        var k = meNorm(n); if (!k) return;
        var p = map[k] || (map[k] = { key: k, name: String(n).trim(), entries: [] });
        p.entries.push({ ev: ev, team: team });
      });
    });
  });
  return Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
}

// The player's side in one running-order row, or null if they're not in it.
function meSide(r, p) {
  var m = r.m;
  if (r.ev.format === "mixer") {
    var inA = (m.pa || []).some(function (x) { return meNorm(x) === p.key; });
    var inB = (m.pb || []).some(function (x) { return meNorm(x) === p.key; });
    if (!inA && !inB) return null;
    var mine = inA ? m.pa : m.pb, theirs = inA ? m.pb : m.pa;
    return { a: inA, partner: mine.filter(function (x) { return meNorm(x) !== p.key; }).join(" & "), opp: theirs.join(" & "), oppPl: "" };
  }
  var en = p.entries.filter(function (x) { return x.ev.id === r.ev.id; })[0];
  if (!en) return null;
  var tn = en.team.name, a = m.teamA === tn, b = m.teamB === tn;
  if (!a && !b) return null;
  var oppName = a ? m.teamB : m.teamA;
  var ot = (r.ev.teams || []).filter(function (x) { return x.name === oppName; })[0];
  var partner = (en.team.players || []).filter(function (x) { return x && meNorm(x) !== p.key; }).join(" & ");
  return { a: a, partner: partner, opp: oppName, oppPl: ot ? players(ot.players) : "" };
}

function meGames(t, p) {
  var full = TModel.master(t), out = [];
  full.forEach(function (r, i) {
    var s = meSide(r, p); if (!s) return;
    var m = r.m, done = m.status === "done";
    var us = s.a ? m.ptsA : m.ptsB, them = s.a ? m.ptsB : m.ptsA;
    var gw = s.a ? m.winsA : m.winsB, gl = s.a ? m.winsB : m.winsA;
    var won = done ? m.winner === (s.a ? m.teamA : m.teamB) : null;
    var ahead = 0;
    if (!done) for (var j = 0; j < i; j++) if (full[j].m.status !== "done") ahead++;
    var games = (m.games || []).filter(function (g) { return g.status !== "upcoming"; }).map(function (g) { return s.a ? g.a + "\u2013" + g.b : g.b + "\u2013" + g.a; });
    out.push({ r: r, m: m, ev: r.ev, side: s, done: done, live: m.status === "live", won: won, us: us, them: them, gw: gw, gl: gl, ahead: ahead, games: games, ko: m.stage !== "pool" && m.stage !== "mix" });
  });
  return out;
}

function meStats(list) {
  var s = { n: 0, w: 0, l: 0, pf: 0, pa: 0, gw: 0, gl: 0, multi: false, pool: [0, 0], ko: [0, 0], best: null, close: null, cur: 0, curW: true, bestRun: 0 };
  var run = 0;
  list.forEach(function (g) {
    if (!g.done) return;
    s.n++; s.pf += g.us; s.pa += g.them;
    if (g.m.multi) { s.multi = true; s.gw += g.gw; s.gl += g.gl; }
    var bucket = g.ko ? s.ko : s.pool;
    if (g.won) { s.w++; bucket[0]++; run++; if (run > s.bestRun) s.bestRun = run; } else { s.l++; bucket[1]++; run = 0; }
    var mg = g.us - g.them;
    if (g.won && (!s.best || mg > s.best.mg)) s.best = { g: g, mg: mg };
    if (!s.close || Math.abs(mg) < Math.abs(s.close.mg)) s.close = { g: g, mg: mg };
  });
  var doneList = list.filter(function (g) { return g.done; });
  if (doneList.length) {
    var last = doneList[doneList.length - 1].won, k = doneList.length - 1;
    s.curW = last; s.cur = 0;
    while (k >= 0 && doneList[k].won === last) { s.cur++; k--; }
  }
  return s;
}

function meScore(g) {
  if (!g.done && !g.live) return "";
  if (g.m.multi) return g.gw + "\u2013" + g.gl + (g.games.length ? ' <i>(' + g.games.join(", ") + ')</i>' : '');
  return g.us + "\u2013" + g.them;
}

// Standing / qualification card for one division entry.
function meDivision(t, p, en, list) {
  var ev = en.ev, v = TModel.build(ev), team = en.team, h = "";
  var mine = list.filter(function (g) { return g.ev.id === ev.id; });
  var left = mine.filter(function (g) { return !g.done; }).length;
  var w = 0, l = 0;
  mine.forEach(function (g) { if (g.done) { if (g.won) w++; else l++; } });
  var partner = ev.format === "mixer" ? "" : (team.players || []).filter(function (x) { return x && meNorm(x) !== p.key; }).join(" & ");
  h += '<div class="mediv"><div class="medh"><span class="chip ev">' + esc(typeName(ev.eventTypeId)) + '</span><span class="medw">' + esc(shortWhen(ev)) + '</span></div>';
  if (ev.format !== "mixer") h += '<div class="medt">' + esc(team.name) + (partner ? ' <i>with ' + esc(partner) + '</i>' : '') + '</div>';
  var status = "", tone = "";

  if (ev.format === "mixer") {
    var tb = v.mix.table, row = tb.filter(function (x) { return meNorm(x.player) === p.key; })[0];
    if (row) {
      status = (v.mix.finished ? 'Finished ' : 'Currently ') + ordinal(row.pos) + ' of ' + tb.length + ' \u00b7 ' + row.rec + ' \u00b7 ' + row.diff;
      tone = row.pos <= 3 && row.g ? "up" : "";
    }
    var pr = {};
    mine.forEach(function (g) {
      if (!g.side.partner) return;
      var x = pr[g.side.partner] || (pr[g.side.partner] = { n: g.side.partner, w: 0, l: 0, g: 0 });
      x.g++; if (g.done) { if (g.won) x.w++; else x.l++; }
    });
    var pl = Object.keys(pr).map(function (k) { return pr[k]; });
    if (status) h += '<div class="mest ' + tone + '">' + status + '</div>';
    if (pl.length) {
      h += '<div class="mesub">Partners</div><div class="mtbl">' + pl.map(function (x) {
        return '<div class="mtr two"><span>' + esc(x.n) + '</span><b>' + (x.w + x.l ? x.w + '\u2013' + x.l : x.g + ' game' + (x.g > 1 ? 's' : '')) + '</b></div>';
      }).join('') + '</div>';
    }
    return h + '</div>';
  }

  if (ev.format === "elim") {
    var champ = (v.combined && v.combined.champion) || null;
    (v.elim || []).forEach(function (b) { if (!champ && b.champion && (v.elim.length === 1)) champ = b.champion; });
    var lost = mine.filter(function (g) { return g.done && !g.won; })[0];
    var open = mine.filter(function (g) { return !g.done; })[0];
    if (v.dbl) {
      var place = (v.dbl.places.filter(function (x) { return x.name === team.name; })[0] || {}).place;
      if (v.dbl.champion === team.name) { status = "\u2605 Champion"; tone = "gold"; }
      else if (open) { status = 'Still in \u00b7 next: ' + open.m.stageLabel + (l ? ' (' + (v.dbl.mode === "double" ? 'one loss' : 'consolation') + ')' : ''); tone = "up"; }
      else if (place) { status = ['', '', 'Second place', 'Third place'][place] + ' \u00b7 ' + w + '\u2013' + l; tone = "out"; }
      else if (v.dbl.consChampion === team.name) { status = "Consolation champion \u00b7 " + w + '\u2013' + l; tone = "gold"; }
      else if (mine.some(function (g) { return g.done; })) { status = 'Finished \u00b7 ' + w + '\u2013' + l; tone = "out"; }
      else status = "Waiting for the draw";
    } else if (champ === team.name) { status = "\u2605 Champion"; tone = "gold"; }
    else if (lost) { status = 'Out in ' + lost.m.stageLabel + ' \u00b7 ' + w + '\u2013' + l; tone = "out"; }
    else if (open) { status = 'Still in \u00b7 next: ' + open.m.stageLabel; tone = "up"; }
    else status = "Waiting for the draw";
    h += '<div class="mest ' + tone + '">' + esc(status) + '</div>';
    if (open && !lost) {
      var nxt = (v.all || []).filter(function (m) { return m.srcA === open.m.id || m.srcB === open.m.id; })[0];
      if (nxt) h += '<div class="mesub">Win Game #' + open.m.no + ' and you play Game #' + nxt.no + ' (' + esc(nxt.stageLabel) + ').</div>';
    }
    return h + '</div>';
  }

  // pool play (+ optional semifinal knockout)
  var pi = team.pool || 0, tbl = v.tables[pi] || [], me = tbl.filter(function (x) { return x.team === team.name; })[0];
  var poolLeft = mine.filter(function (g) { return !g.done && !g.ko; }).length;
  var ko = v.ko;
  if (ko && ko.champ === team.name) { status = "\u2605 Champions"; tone = "gold"; }
  else if (ko && ko.runner === team.name) { status = "Runner-up"; tone = "up"; }
  else if (ko && ko.third === team.name) { status = "Third place"; tone = "up"; }
  else if (ev.knockout && ko) {
    var inKo = ko.sf.some(function (m) { return m.teamA === team.name || m.teamB === team.name; });
    if (ko.seeded || inKo) {
      if (inKo) {
        var sf = ko.sf.filter(function (m) { return m.teamA === team.name || m.teamB === team.name; })[0];
        var sfo = sf.teamA === team.name ? sf.teamB : sf.teamA;
        status = sf.status === "done" ? (sf.winner === team.name ? 'Won ' + sf.stageLabel + ' \u00b7 into the final' : 'Lost ' + sf.stageLabel + (ko.bronze ? ' \u00b7 plays for third' : '')) : 'Qualified \u00b7 ' + sf.stageLabel + ' vs ' + sfo;
        tone = "up";
      } else { status = "Group stage finished \u00b7 did not qualify"; tone = "out"; }
    } else {
      var started = v.pool.some(function (m) { return m.status === "done"; });
      var proj = started ? TModel.seeds(ev, v.tables, true) || [] : [], pair = proj.filter(function (x) { return x.a === team.name || x.b === team.name; })[0];
      if (pair) { status = 'In a qualifying spot \u00b7 if groups ended now: semifinal vs ' + (pair.a === team.name ? pair.b : pair.a); tone = "up"; }
      else if (!started) { status = 'Group play not started'; tone = ""; }
      else { status = 'Outside the semifinal spots right now'; tone = ""; }
      if (poolLeft) status += ' \u00b7 ' + poolLeft + ' group game' + (poolLeft > 1 ? 's' : '') + ' left';
    }
  } else if (me) {
    var gdone = tbl.every(function (x) { return x.w + x.l >= tbl.length - 1; });
    status = (gdone ? 'Finished ' : 'Currently ') + ordinal(me.pos) + ' of ' + tbl.length + (ev.poolCount > 1 ? ' in Group ' + L(pi) : '');
    tone = me.pos === 1 && gdone ? "gold" : "";
  }
  if (status) h += '<div class="mest ' + tone + '">' + esc(status) + '</div>';
  if (tbl.length) {
    h += '<div class="mesub">' + (ev.poolCount > 1 ? 'Group ' + L(pi) : 'Group') + ' table</div><div class="mtbl">' +
      '<div class="mtr hd"><span>#</span><span>Team</span><b>W\u2013L</b><b>+/\u2013</b></div>' +
      tbl.map(function (x) {
        return '<div class="mtr' + (x.team === team.name ? ' me' : '') + '"><span>' + x.pos + '</span><span>' + esc(x.team) + '</span><b>' + x.rec + '</b><b>' + x.diff + '</b></div>';
      }).join('') + '</div>';
  }
  return h + '</div>';
}
function ordinal(n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

function meRow(g) {
  var m = g.m, r = g.r;
  var res = g.done ? '<span class="mres ' + (g.won ? 'w' : 'l') + '">' + (g.won ? 'W' : 'L') + '</span>' : g.live ? '<span class="mres lv">Live</span>' : '';
  return '<div class="srow me' + (g.done ? ' done' : '') + (g.live ? ' onair' : '') + '"><div class="sno">' + r.court + '</div><div class="sbody">' +
    '<div class="stop"><span class="chip ev">' + esc(typeName(g.ev.eventTypeId)) + '</span><span class="sgno">Game #' + m.no + '</span>' +
      '<span class="sstage">' + esc(m.stageLabel) + '</span>' + (r.courtName ? '<span class="mecrt">' + esc(r.courtName) + '</span>' : '') + '</div>' +
    '<div class="steams"><i>vs</i> ' + esc(g.side.opp) + '</div>' +
    (g.side.oppPl || g.side.partner ? '<div class="splayers">' + (g.side.partner ? 'With ' + esc(g.side.partner) : '') + (g.side.partner && g.side.oppPl ? ' \u00b7 ' : '') + (g.side.oppPl ? 'vs ' + esc(g.side.oppPl) : '') + '</div>' : '') +
    '<div class="sscore">' + (g.done || g.live ? meScore(g) : (g.ahead ? g.ahead + ' game' + (g.ahead > 1 ? 's' : '') + ' ahead' : 'Next on court') + ' \u00b7 ' + esc(shortWhen(g.ev))) + '</div>' +
    psrRow(tour(), g) + '</div><div class="meres">' + res + '</div></div>';
}

function tabMe(t) {
  var all = mePlayers(t);
  if (S.meTour !== t.id) { S.me = meLoad(t); S.meTour = t.id; }
  var p = all.filter(function (x) { return x.key === meNorm(S.me); })[0] || null;
  var h = '<div class="bar"><h2>My games</h2><div class="meta">' + all.length + ' players</div></div>';
  h += '<div class="mepick"><select data-me="1"><option value="">' + (all.length ? 'Choose a player\u2026' : 'No registered players yet') + '</option>' +
    all.map(function (x) { return '<option value="' + esc(x.key) + '"' + (p && p.key === x.key ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') +
    '</select><div class="fnote">Remembered on this device. Your games, courts, results and standings across every division.</div></div>';
  if (!p) return h + '<div class="empty">Pick your name to see when and where you play, how you\u2019re doing and what you need to qualify.</div><div class="pad"></div>';

  var list = meGames(t, p), st = meStats(list);
  var mePid = DC.org && !DC.inter ? psPidByName(p.name) : "";
  var left = list.filter(function (g) { return !g.done; });
  var nxt = left.filter(function (g) { return g.live; })[0] || left[0];

  // hero
  h += '<div class="mehero"><div class="mel">' + p.entries.map(function (en) { return esc(typeName(en.ev.eventTypeId)); }).join(' \u00b7 ') + '</div>' +
    '<div class="men">' + esc(p.name) + '</div>' +
    '<div class="mer"><b>' + st.w + '\u2013' + st.l + '</b><span>' + (st.n ? Math.round(st.w / st.n * 100) + '% wins \u00b7 ' + (st.pf - st.pa > 0 ? '+' : '') + (st.pf - st.pa) + ' points' : 'No results yet') + '</span></div></div>';

  if (mePid && psCanView(mePid)) h += '<button class="fbtn ghost wide mecard" data-pcact="open" data-from="me" data-id="' + esc(mePid) + '">\ud83d\udcca My score card \u2014 all my tournaments here</button>';

  h += ckMe(t, p);
  // next up
  if (nxt) {
    var m = nxt.m, r = nxt.r;
    h += '<div class="menext' + (nxt.live ? ' lv' : '') + '"><div class="mnl">' + (nxt.live ? 'On court now' : 'Up next') + '</div>' +
      '<div class="mnm">Game #' + m.no + (r.courtName ? ' \u00b7 ' + esc(r.courtName) : '') + '</div>' +
      '<div class="mno">vs ' + esc(nxt.side.opp) + (nxt.side.partner ? ' <i>\u00b7 with ' + esc(nxt.side.partner) + '</i>' : '') + '</div>' +
      '<div class="mnf">' + esc(typeName(nxt.ev.eventTypeId)) + ' \u00b7 ' + esc(m.stageLabel) + ' \u00b7 ' +
        (nxt.live ? meScore(nxt) : nxt.ahead ? nxt.ahead + ' game' + (nxt.ahead > 1 ? 's' : '') + ' ahead of you in the running order' : 'next in the running order') + '</div></div>';
  } else if (list.length) {
    h += '<div class="empty small">All your games are finished. Thanks for playing!</div>';
  }
  if (nxt) h += alBox(t, p);

  // numbers
  var tot = st.pf + st.pa;
  h += '<div class="kpi"><div><b>' + st.n + '<small>/' + list.length + '</small></b><span>Games played</span></div>' +
    '<div><b>' + (st.n ? Math.round(st.w / st.n * 100) + '%' : '\u2013') + '</b><span>Win rate</span></div>' +
    '<div><b>' + (tot ? Math.round(st.pf / tot * 100) + '%' : '\u2013') + '</b><span>Points won</span></div>' +
    '<div><b>' + (st.n ? ((st.pf - st.pa) / st.n > 0 ? '+' : '') + ((st.pf - st.pa) / st.n).toFixed(1) : '\u2013') + '</b><span>Avg margin</span></div></div>';

  // highlights
  if (st.n) {
    var hl = [];
    hl.push(['Points', st.pf + ' won \u00b7 ' + st.pa + ' lost \u00b7 ' + (st.pf / st.n).toFixed(1) + ' per game']);
    if (st.multi) hl.push(['Sets', st.gw + ' won \u00b7 ' + st.gl + ' lost']);
    if (st.best) hl.push(['Best win', '+' + st.best.mg + ' vs ' + esc(st.best.g.side.opp) + ' (' + meScore(st.best.g) + ')']);
    if (st.close) hl.push(['Closest', (st.close.mg > 0 ? '+' : '') + st.close.mg + ' vs ' + esc(st.close.g.side.opp) + ' (' + meScore(st.close.g) + ')']);
    hl.push(['Streak', (st.curW ? 'Won ' : 'Lost ') + st.cur + ' in a row' + (st.bestRun > 1 ? ' \u00b7 best run ' + st.bestRun + ' wins' : '')]);
    if (st.ko[0] + st.ko[1]) hl.push(['By stage', 'Groups ' + st.pool[0] + '\u2013' + st.pool[1] + ' \u00b7 Knockout ' + st.ko[0] + '\u2013' + st.ko[1]]);
    h += '<div class="mehl">' + hl.map(function (x) { return '<div class="hl"><b>' + x[0] + '</b><div>' + x[1] + '</div></div>'; }).join('') + '</div>';
  }

  // per division
  h += '<div class="lbl rule">Standing' + (p.entries.length > 1 ? 's' : '') + '</div>';
  p.entries.forEach(function (en) { h += meDivision(t, p, en, list); });

  // schedule
  h += '<div class="lbl rule">Your games \u00b7 running order</div>';
  if (!list.length) h += '<div class="empty small">No games scheduled for you yet.</div>';
  list.forEach(function (g) { h += meRow(g); });
  return h + '<div class="pad"></div>';
}

document.addEventListener("change", function (e) {
  var el = e.target.closest && e.target.closest("[data-me]");
  if (!el) return;
  S.me = el.value; meSave(tour(), el.value); window.scrollTo(0, 0); render();
});
