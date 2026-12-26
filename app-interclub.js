// Inter-club tournaments.
// An inter-club is a club (DC.inter) whose tournaments are played between its member
// clubs (DC.members: [{slug, name}]). Every team plays for one member club
// (team.club); both players must come from that club, guests (on no club's list)
// pick a club. Teams of the same club are kept apart in pools, and the Clubs tab
// adds up placement points and match wins per club (tournament.clubScore).
var IC = { clubs: null, loading: false, err: false };
var IC_DEFAULT = { p: [10, 7, 5, 3], win: 1 };

function icOn() { return !!(DC.org && DC.inter); }
function icMembers() { return DC.members || []; }
function icName(slug) {
  var m = icMembers().filter(function (x) { return x.slug === slug; })[0];
  return m ? m.name : "";
}
function icColor(slug) {
  var i = 0; icMembers().forEach(function (x, k) { if (x.slug === slug) i = k; });
  return "icc" + (i % 6);
}
function icChip(slug) {
  if (!icOn() || !slug) return '';
  return ' <span class="icchip ' + icColor(slug) + '">' + esc(icName(slug) || slug) + '</span>';
}
function icNorm(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }

// Member clubs' player names (names only), loaded once when the page opens.
function icLoad() {
  if (!icOn() || IC.clubs || IC.loading) return;
  IC.loading = true;
  fetch(dcApi("roster=1"), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { IC.loading = false; IC.clubs = (j && j.clubs) || []; IC.err = !j; if (typeof render === "function" && S && S.db) render(); })
    .catch(function () { IC.loading = false; IC.err = true; });
}
// The member club whose list has this name ("" when none: a guest).
function icClubOf(name) {
  var k = icNorm(name); if (!k || !IC.clubs) return "";
  for (var i = 0; i < IC.clubs.length; i++) {
    if ((IC.clubs[i].players || []).some(function (p) { return icNorm(p) === k; })) return IC.clubs[i].slug;
  }
  return "";
}
// Same rule as the server: a club is chosen, and no player is on another club's list.
function icTeamErr(players, club) {
  if (!icOn()) return "";
  if (!club) return "Choose the club this entry plays for";
  if (!IC.clubs) return "";
  var mine = IC.clubs.filter(function (c) { return c.slug === club; })[0] || { players: [] };
  for (var i = 0; i < players.length; i++) {
    var k = icNorm(players[i]); if (!k) continue;
    if ((mine.players || []).some(function (p) { return icNorm(p) === k; })) continue;
    var other = IC.clubs.filter(function (c) { return c.slug !== club && (c.players || []).some(function (p) { return icNorm(p) === k; }); })[0];
    if (other) return players[i] + " plays for " + other.name + " \u2014 both players must be from the same club";
  }
  return "";
}
// A club picker for a form; attr is the binding attribute, e.g. 'data-reg="club"'.
function icSelect(attr, value, label) {
  if (!icOn()) return '';
  return '<div class="fsec"><label>' + esc(label || 'Club') + '</label><select ' + attr + '>' +
    '<option value="">\u2014 Choose the club \u2014</option>' +
    icMembers().map(function (m) { return '<option value="' + esc(m.slug) + '"' + (m.slug === value ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') +
    '</select>' + (label ? '' : '<div class="fnote">Both players play for this club. Not on any club\u2019s list? Pick the club you\u2019re playing for.</div>') + '</div>';
}

// ---- name suggestions: the chosen club's players (or every member club's) -------
function icInputClub(el) {
  var r = el.getAttribute("data-reg"), w = el.getAttribute("data-wl"), f = el.getAttribute("data-tform"), t = el.getAttribute("data-team");
  if (r) return (S.reg && S.reg.club) || "";
  if (w) return (S.wl && S.wl.club) || "";
  if (f) return (S.teamEdit && S.teamEdit.club) || "";
  if (t && S.form) { var q = t.split(":"), row = ((S.form.events[+q[0]] || {}).teams || [])[+q[1]]; return (row && row.club) || ""; }
  return "";
}
function icSuggest(root) {
  if (!IC.clubs) { icLoad(); return; }
  var inputs = root.querySelectorAll(PL_INPUTS); if (!inputs.length) return;
  var sig = IC.clubs.map(function (c) { return c.slug + c.players.length; }).join("|");
  var make = function (id, list) {
    var dl = document.getElementById(id);
    if (!dl) { dl = document.createElement("datalist"); dl.id = id; document.body.appendChild(dl); }
    if (dl.getAttribute("data-sig") !== sig) { dl.innerHTML = list; dl.setAttribute("data-sig", sig); }
  };
  make("icpl-all", IC.clubs.map(function (c) { return c.players.map(function (p) { return '<option value="' + esc(p) + '" label="' + esc(c.name) + '"></option>'; }).join(""); }).join(""));
  IC.clubs.forEach(function (c) { make("icpl-" + c.slug, c.players.map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join("")); });
  for (var i = 0; i < inputs.length; i++) {
    var club = icInputClub(inputs[i]);
    inputs[i].setAttribute("list", club ? "icpl-" + club : "icpl-all");
    inputs[i].setAttribute("autocomplete", "off");
  }
}
// Typing a listed name fills in an empty club; changing the club re-points suggestions.
document.addEventListener("change", function (e) {
  if (!icOn()) return;
  var el = e.target; if (!el || !el.getAttribute) return;
  var r = el.getAttribute("data-reg"), w = el.getAttribute("data-wl"), f = el.getAttribute("data-tform"), t = el.getAttribute("data-team");
  var key = r || w || f || (t ? t.split(":").slice(2).join(":") : "");
  if (!key) return;
  if (key === "club") {
    if (t && S.form) { var q = t.split(":"); var row = S.form.events[+q[0]].teams[+q[1]]; row.club = el.value; icPoolNote(); }
    icSuggest(document);
    return;
  }
  if (!/^(p1|p2|p:0|p:1)$/.test(key)) return;
  var found = icClubOf(el.value); if (!found) return;
  var obj = r ? S.reg : w ? S.wl : f ? S.teamEdit : null, sel;
  if (t && S.form) {
    var q2 = t.split(":"), row2 = S.form.events[+q2[0]].teams[+q2[1]];
    if (row2.club) return;
    row2.club = found;
    sel = document.querySelector('[data-team="' + q2[0] + ':' + q2[1] + ':club"]');
  } else if (obj) {
    if (obj.club) return;
    obj.club = found;
    sel = document.querySelector('[data-' + (r ? 'reg' : w ? 'wl' : 'tform') + '="club"]');
  }
  if (sel) sel.value = found;
  icSuggest(document);
});

// ---- pools: keep teams of the same club apart --------------------------------------
// Among the pools that keep sizes even, the one with fewest teams of that club.
function icPickPool(teams, pc, club) {
  var counts = [], same = [], i;
  for (i = 0; i < pc; i++) { counts.push(0); same.push(0); }
  (teams || []).forEach(function (t) { var p = Math.min(pc - 1, Math.max(0, t.pool || 0)); counts[p]++; if (club && t.club === club) same[p]++; });
  var min = Math.min.apply(null, counts), best = -1;
  for (i = 0; i < pc; i++) {
    if (club ? counts[i] > min + 1 : counts[i] !== min) continue;
    if (best < 0 || same[i] < same[best] || (same[i] === same[best] && counts[i] < counts[best])) best = i;
  }
  return Math.max(0, best);
}
// Redistribute: deal each club's teams around the pools in turn (snake order), so
// every pool gets a share of every club and pool sizes stay even.
function icRebalance(e) {
  var pc = Math.max(1, Math.min(8, parseInt(e.poolCount, 10) || 1));
  var order = e.teams.map(function (t, i) { return i; });
  var rank = {}; icMembers().forEach(function (m, k) { rank[m.slug] = k; });
  order.sort(function (a, b) {
    var ca = e.teams[a].club, cb = e.teams[b].club;
    var ra = ca in rank ? rank[ca] : 99, rb = cb in rank ? rank[cb] : 99;
    return ra - rb || a - b;
  });
  var pools = TModel.assignPools(order.length, pc);
  order.forEach(function (ti, k) { e.teams[ti].pool = pools[k]; });
}
// How many pools hold two teams of the same club (shown in setup).
function icClash(e) {
  var seen = {}, n = 0;
  (e.teams || []).forEach(function (t) { if (!t.club) return; var k = (t.pool || 0) + "|" + t.club; if (seen[k]) n++; seen[k] = 1; });
  return n;
}
function icPoolNote() {
  // Setup re-renders on its own; nothing to patch in place.
}

// ---- club scoring ----------------------------------------------------------------
function icCfg(t) {
  var c = t && t.clubScore;
  return { p: (c && Array.isArray(c.p) && c.p.length === 4) ? c.p : IC_DEFAULT.p, win: c && c.win != null ? +c.win : IC_DEFAULT.win };
}
// 1st-4th of one bracket or knockout, from its final, third-place match or semifinals.
function icPlacesFrom(list) {
  var finals = list.filter(function (m) { return m.stage === "final"; });
  var fin = finals[finals.length - 1];
  if (!fin || fin.status !== "done" || !fin.winner) return [];
  var out = [{ name: fin.winner, place: 1 }, { name: fin.loser, place: 2 }];
  var br = list.filter(function (m) { return m.stage === "bronze"; })[0];
  if (br) {
    if (br.status === "done" && br.winner) out.push({ name: br.winner, place: 3 }, { name: br.loser, place: 4 });
  } else {
    list.forEach(function (m) {
      if (m === fin || m.status !== "done" || !m.loser) return;
      var semi = m.stage === "sf" || (fin.roundRank != null && m.roundRank === fin.roundRank - 1);
      if (semi && (m.winner === fin.teamA || m.winner === fin.teamB)) out.push({ name: m.loser, place: 3 });
    });
  }
  return out;
}
// The places of one division once they are decided ([] while still open).
function icPlaces(e, v) {
  if (e.format === "mixer") {
    if (!v.mix || !v.mix.finished) return [];
    return v.mix.table.slice(0, 4).map(function (r, i) { return { name: r.player, place: i + 1 }; });
  }
  if (e.format === "elim") {
    if (v.dbl) return v.dbl.places.slice();
    if (v.combined && v.combined.matches && v.combined.matches.length) return icPlacesFrom(v.combined.matches);
    var out = [];
    (v.elim || []).forEach(function (b) { out = out.concat(icPlacesFrom(b.matches || [])); });
    return out;
  }
  if (v.ko) return icPlacesFrom(v.ko.matches || []);
  if (!v.pool.length || !v.pool.every(function (m) { return m.status === "done"; })) return [];
  var rows = [];
  v.tables.forEach(function (tb) { rows = rows.concat(tb); });
  rows.sort(function (a, b) { return b.w - a.w || b.d - a.d || b.pf - a.pf; });
  return rows.slice(0, 4).map(function (r, i) { return { name: r.team, place: i + 1 }; });
}
// Points per club over every division: placement points + points per match won.
// Ties: more match wins, then better point difference.
function icScore(t) {
  var cfg = icCfg(t), rows = {}, order = [];
  icMembers().forEach(function (m) { rows[m.slug] = { slug: m.slug, name: m.name, place: 0, wins: 0, winPts: 0, diff: 0, medals: [0, 0, 0, 0], teams: 0 }; order.push(rows[m.slug]); });
  var decided = 0, divs = 0;
  evsOf(t).forEach(function (e) {
    if (!(e.teams || []).length) return;
    divs++;
    var v = TModel.build(e), clubOf = {};
    (e.teams || []).forEach(function (x) {
      if (!x.club || !rows[x.club]) return;
      rows[x.club].teams++;
      if (e.format === "mixer") clubOf[(x.players || [])[0] || x.name] = x.club; else clubOf[x.name] = x.club;
    });
    v.done.forEach(function (m) {
      if (e.format === "mixer") {
        var aWin = m.winner === m.teamA, share = 1 / Math.max(1, (m.pa || []).length);
        (m.pa || []).forEach(function (p) { var r = rows[clubOf[p]]; if (r) { if (aWin) r.wins += share; r.diff += (m.ptsA - m.ptsB) * share; } });
        (m.pb || []).forEach(function (p) { var r = rows[clubOf[p]]; if (r) { if (!aWin) r.wins += share; r.diff += (m.ptsB - m.ptsA) * share; } });
        return;
      }
      var A = rows[clubOf[m.teamA]], B = rows[clubOf[m.teamB]];
      if (A) A.diff += m.ptsA - m.ptsB;
      if (B) B.diff += m.ptsB - m.ptsA;
      var W = rows[clubOf[m.winner]]; if (W) W.wins++;
    });
    var places = icPlaces(e, v);
    if (places.length) decided++;
    places.forEach(function (p) {
      var r = rows[clubOf[p.name]]; if (!r || p.place < 1 || p.place > 4) return;
      r.place += cfg.p[p.place - 1] || 0; r.medals[p.place - 1]++;
    });
  });
  order.forEach(function (r) { r.wins = Math.round(r.wins * 10) / 10; r.winPts = Math.round(r.wins * cfg.win * 10) / 10; r.total = Math.round((r.place + r.winPts) * 10) / 10; r.diff = Math.round(r.diff); });
  order.sort(function (a, b) { return b.total - a.total || b.wins - a.wins || b.diff - a.diff || a.name.localeCompare(b.name); });
  order.forEach(function (r, i) { r.pos = i + 1; });
  return { rows: order, cfg: cfg, final: divs > 0 && decided === divs, divs: divs, decided: decided };
}
function icNum(n) { return String(n).replace(/\.0$/, ""); }
// The Clubs tab: winner (when every division is decided) and the club table.
function icBoard(t, compact) {
  var s = icScore(t), rows = s.rows;
  if (!rows.length) return '';
  var lead = rows[0], tie = rows[1] && rows[1].total === lead.total && rows[1].wins === lead.wins && rows[1].diff === lead.diff;
  var h = '';
  if (s.final && lead.total > 0 && !tie) {
    h += '<div class="podium icwin"><div class="top"><div class="lbl">\u2605 Winning club</div><div class="nm">' + esc(lead.name) + '</div>' +
      '<div class="pl">' + icNum(lead.total) + ' points \u00b7 ' + icNum(lead.wins) + ' match' + (lead.wins === 1 ? '' : 'es') + ' won</div></div></div>';
  }
  if (compact) {
    return h + '<div class="icstrip">' + rows.map(function (r) {
      return '<div class="' + icColor(r.slug) + '"><span>' + esc(r.name) + '</span><b>' + icNum(r.total) + '</b></div>';
    }).join('') + '</div>';
  }
  h += '<div class="icboard"><div class="ich"><b>Club standings</b><span>' + (s.final ? 'Final' : s.decided + ' of ' + s.divs + ' divisions decided') + '</span></div>';
  rows.forEach(function (r) {
    var med = ['1st', '2nd', '3rd', '4th'].map(function (l, i) { return r.medals[i] ? r.medals[i] + '\u00d7 ' + l : ''; }).filter(Boolean).join(' \u00b7 ');
    h += '<div class="icrow"><div class="icpos">' + r.pos + '</div><div class="icmain"><div class="icname"><i class="icdot ' + icColor(r.slug) + '"></i>' + esc(r.name) + '</div>' +
      '<div class="icsub">' + icNum(r.wins) + ' win' + (r.wins === 1 ? '' : 's') + ' \u2192 ' + icNum(r.winPts) + ' pts \u00b7 placings ' + icNum(r.place) + ' pts' + (med ? ' (' + med + ')' : '') +
      ' \u00b7 ' + r.teams + ' entr' + (r.teams === 1 ? 'y' : 'ies') + ' \u00b7 diff ' + (r.diff > 0 ? '+' : '') + r.diff + '</div></div>' +
      '<div class="ictot">' + icNum(r.total) + '<span>pts</span></div></div>';
  });
  h += '</div><div class="fnote top">Each division\u2019s 1st\u20134th place earn ' + s.cfg.p.map(icNum).join(' / ') + ' points for their club, and every match won earns ' + icNum(s.cfg.win) +
    ' point' + (s.cfg.win === 1 ? '' : 's') + '. Ties: more match wins, then better point difference.' + (s.final ? '' : ' Placing points count once a division\u2019s final is played.') + '</div>';
  return h;
}
function tabClubs(t) {
  var h = '<div class="bar"><h2>Clubs</h2><div class="meta">' + icMembers().length + ' clubs</div></div>';
  return h + icBoard(t, false) + '<div class="pad"></div>';
}

// ---- setup: club scoring settings -------------------------------------------------
function icScoreFields(f) {
  if (!icOn()) return '';
  var c = f.clubScore || (f.clubScore = { p: IC_DEFAULT.p.slice(), win: IC_DEFAULT.win });
  var box = function (k, v, lab) { return '<div><label>' + lab + '</label><input type="number" inputmode="decimal" min="0" max="100" step="0.5" data-cs="' + k + '" value="' + esc(v) + '"></div>'; };
  return '<div class="fsec"><label>Club scoring</label><div class="icscore">' +
    box("p0", c.p[0], "1st") + box("p1", c.p[1], "2nd") + box("p2", c.p[2], "3rd") + box("p3", c.p[3], "4th") + box("win", c.win, "Per win") + '</div>' +
    '<div class="fnote">Points a club earns for each division placing (1st\u20134th) and for every match its teams win. The Clubs tab adds them up.</div></div>';
}
document.addEventListener("input", function (e) {
  var el = e.target; if (!el || !el.hasAttribute || !el.hasAttribute("data-cs") || !S.form) return;
  var k = el.getAttribute("data-cs"), n = Math.max(0, Math.min(100, Number(el.value) || 0));
  var c = S.form.clubScore || (S.form.clubScore = { p: IC_DEFAULT.p.slice(), win: IC_DEFAULT.win });
  if (k === "win") c.win = Math.min(10, n); else c.p[+k.slice(1)] = n;
});
