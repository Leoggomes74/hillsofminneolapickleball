// Model, schedule generation, scoring formats, standings, knockout.
// Pure data — no DOM.

var FORMATS = {
  to11win1: { label: "To 11, win by 1", target: 11, by: 1, games: 1 },
  to11win2: { label: "To 11, win by 2", target: 11, by: 2, games: 1 },
  to15win2: { label: "To 15, win by 2", target: 15, by: 2, games: 1 },
  bo3to11: { label: "Best of 3 to 11", target: 11, by: 2, games: 3 }
};
var FORMAT_KEYS = ["to11win1", "to11win2", "to15win2", "bo3to11"];
var CATEGORIES = ["Mixed doubles", "Men's doubles", "Women's doubles", "Men's singles", "Women's singles"];
var POOL_LETTERS = "ABCDEFGH";

// Seed rows for the maintainable Event Type table.
var DEFAULT_TYPES = [
  { id: "mens-singles", name: "Men's Singles", singles: true },
  { id: "womens-singles", name: "Women's Singles", singles: true },
  { id: "mens-doubles", name: "Men's Doubles", singles: false },
  { id: "womens-doubles", name: "Women's Doubles", singles: false },
  { id: "mixed-doubles", name: "Mixed Doubles", singles: false }
];

function isSingles(cat) { return /singles/i.test(cat || ""); }
function fmt(key) { return FORMATS[key] || FORMATS.to11win1; }
function fmtLabel(key) { return fmt(key).label; }

// ---- round robin -----------------------------------------------------------
// Circle method: returns [[ [i,j], ... ] per round ] over n team indexes.
function rounds(n) {
  var idx = [], i;
  for (i = 0; i < n; i++) idx.push(i);
  if (n % 2) idx.push(-1);
  var m = idx.length, out = [];
  for (var r = 0; r < m - 1; r++) {
    var pairs = [];
    for (i = 0; i < m / 2; i++) {
      var a = idx[i], b = idx[m - 1 - i];
      if (a >= 0 && b >= 0) pairs.push(r % 2 ? [b, a] : [a, b]);
    }
    out.push(pairs);
    idx.splice(1, 0, idx.pop());
  }
  return out;
}

function poolsOf(tour) {
  var out = [], i, n = tour.crossClub ? 1 : (tour.poolCount || 1);
  for (i = 0; i < n; i++) out.push([]);
  (tour.teams || []).forEach(function (t, ti) {
    var p = Math.min(out.length - 1, Math.max(0, t.pool || 0));
    out[p].push({ name: t.name, players: t.players || [], club: t.club || "", idx: ti, local: out[p].length });
  });
  return out;
}

// Club vs. club (inter-club divisions): one group, and a team only plays the
// teams of the other club(s). Returned as rounds of [i, j] pairs (indexes into
// teams), each team at most once per round. With two clubs every round pairs
// the smaller club's teams with a rotating set of the other club's teams.
function crossRounds(teams) {
  var byClub = {}, order = [];
  teams.forEach(function (t, i) { var k = t.club || ("\u0000" + i); if (!byClub[k]) { byClub[k] = []; order.push(k); } byClub[k].push(i); });
  var clubs = order.map(function (k) { return byClub[k]; });
  if (clubs.length < 2) return [];
  if (clubs.length === 2) {
    var a = clubs[0], b = clubs[1];
    if (a.length > b.length) { var x = a; a = b; b = x; }
    var out = [];
    for (var r = 0; r < b.length; r++) out.push(a.map(function (ti, i) { return [ti, b[(i + r) % b.length]]; }));
    return out;
  }
  var left = [];
  for (var i = 0; i < teams.length; i++) for (var j = i + 1; j < teams.length; j++)
    if (!teams[i].club || teams[i].club !== teams[j].club) left.push([i, j]);
  var rs = [];
  while (left.length) {
    var used = {}, rd = [], rest = [];
    left.forEach(function (p) { if (used[p[0]] || used[p[1]]) rest.push(p); else { used[p[0]] = used[p[1]] = 1; rd.push(p); } });
    rs.push(rd); left = rest;
  }
  return rs;
}

// Even distribution used when creating/editing: snake order.
function assignPools(count, poolCount) {
  var out = [], dir = 1, p = 0;
  for (var i = 0; i < count; i++) {
    out.push(p);
    p += dir;
    if (p === poolCount) { p = poolCount - 1; dir = -1; }
    else if (p < 0) { p = 0; dir = 1; }
  }
  return out;
}

// ---- match list ------------------------------------------------------------
// How many times each pair in a pool plays (1 = single round robin).
function poolRepeat(tour) { return Math.max(1, Math.min(4, parseInt(tour.poolRepeat, 10) || 1)); }
function legSuffix(leg) { return leg > 1 ? " \u00b7 " + (leg === 2 ? "2nd" : leg === 3 ? "3rd" : leg + "th") + " round robin" : ""; }
// Pool matches, interleaved across pools round by round, then numbered.
// With the round robin played more than once, each time through follows the
// previous one, the pairings repeat with the two teams swapped, and the game
// ids gain "-R2", "-R3"… (the first time keeps its original ids).
function poolMatches(tour) {
  var groups = poolsOf(tour), byRound = [], maxR = 0, reps = poolRepeat(tour);
  var rr = function (teams) { return tour.crossClub ? crossRounds(teams) : rounds(teams.length); };
  groups.forEach(function (teams) { maxR = Math.max(maxR, rr(teams).length); });
  for (var leg = 1; leg <= reps; leg++) {
    groups.forEach(function (teams, pi) {
      var rs = rr(teams);
      rs.forEach(function (pairs, ri) {
        var slot = (leg - 1) * maxR + ri;
        byRound[slot] = byRound[slot] || [];
        pairs.forEach(function (pair) {
          var A = teams[pair[0]], B = teams[pair[1]];
          if (!A || !B) return;
          if (leg % 2 === 0) { var X = A; A = B; B = X; }
          byRound[slot].push({
            id: "P" + pi + "-" + Math.min(A.local, B.local) + "-" + Math.max(A.local, B.local) + (leg > 1 ? "-R" + leg : ""),
            stage: "pool", pool: pi, round: slot + 1, leg: leg,
            teamA: A.name, teamB: B.name, fmtKey: tour.poolFormat, ready: true
          });
        });
      });
    });
  }
  var flat = [];
  byRound.forEach(function (r) { (r || []).forEach(function (m) { flat.push(m); }); });
  flat.forEach(function (m, i) {
    m.no = i + 1;
    m.stage_label = "Match " + m.no + (tour.crossClub ? " · Club vs. club" : " · Group " + POOL_LETTERS[m.pool]) + legSuffix(m.leg);
  });
  return flat;
}

// ---- scoring ---------------------------------------------------------------
// A match is one entry when its format is single-game, or N sub-games (id#1…).
function gameIds(match) {
  var g = fmt(match.fmtKey).games;
  if (g === 1) return [match.id];
  var out = [];
  for (var i = 1; i <= g; i++) out.push(match.id + "#" + i);
  return out;
}

function gameRec(tour, gid) {
  var r = (tour.results || {})[gid];
  return r ? { a: r.a | 0, b: r.b | 0, status: r.status === "live" ? "live" : "done" } : null;
}

// Rolls a match up: totals, per-game list, winner, status.
function matchState(tour, match) {
  var ids = gameIds(match), gs = ids.map(function (id) {
    var r = gameRec(tour, id);
    return { id: id, a: r ? r.a : 0, b: r ? r.b : 0, status: r ? r.status : "upcoming" };
  });
  var winsA = 0, winsB = 0, ptsA = 0, ptsB = 0, any = false, allDone = true, live = false;
  gs.forEach(function (g) {
    ptsA += g.a; ptsB += g.b;
    if (g.status === "upcoming") { allDone = false; return; }
    any = true;
    if (g.status === "live") { live = true; allDone = false; return; }
    if (g.a >= g.b) winsA++; else winsB++;
  });
  var best = fmt(match.fmtKey).games;
  var need = best === 1 ? 1 : 2;
  var decided = winsA >= need || winsB >= need;
  var status = decided ? "done" : (live || any ? "live" : "upcoming");
  var winner = decided ? (winsA > winsB ? match.teamA : match.teamB) : null;
  return {
    games: gs, winsA: winsA, winsB: winsB, ptsA: ptsA, ptsB: ptsB,
    status: status, winner: winner, loser: winner ? (winner === match.teamA ? match.teamB : match.teamA) : null,
    multi: best > 1, need: need,
    scoreLine: best === 1 ? (status === "upcoming" ? "–" : gs[0].a + "–" + gs[0].b) : (status === "upcoming" ? "–" : winsA + "–" + winsB)
  };
}

function decorate(tour, match) {
  var st = matchState(tour, match);
  return {
    id: match.id, no: match.no, stage: match.stage, stageLabel: match.stage_label || match.stage,
    pool: match.pool, leg: match.leg || 1, bracket: match.bracket, roundRank: match.roundRank, slotA: match.slotA, slotB: match.slotB,
    srcA: match.srcA || null, srcB: match.srcB || null, lsrcA: match.lsrcA || null, lsrcB: match.lsrcB || null,
    teamA: match.teamA, teamB: match.teamB, fmtKey: match.fmtKey,
    ready: match.ready !== false, seedA: match.seedA || "", seedB: match.seedB || "",
    games: st.games, status: st.status, winner: st.winner, loser: st.loser,
    multi: st.multi, scoreA: st.games[0] ? st.games[0].a : 0, scoreB: st.games[0] ? st.games[0].b : 0,
    ptsA: st.ptsA, ptsB: st.ptsB, winsA: st.winsA, winsB: st.winsB, scoreLine: st.scoreLine
  };
}

// ---- standings -------------------------------------------------------------
function standings(tour, matches, poolIndex) {
  var teams = poolsOf(tour)[poolIndex] || [];
  var rows = teams.map(function (t) { return { team: t.name, players: t.players, w: 0, l: 0, pf: 0, pa: 0 }; });
  var find = function (n) { return rows.filter(function (r) { return r.team === n; })[0]; };
  matches.filter(function (m) { return m.stage === "pool" && m.pool === poolIndex && m.status === "done"; })
    .forEach(function (m) {
      var A = find(m.teamA), B = find(m.teamB);
      if (!A || !B) return;
      A.pf += m.ptsA; A.pa += m.ptsB; B.pf += m.ptsB; B.pa += m.ptsA;
      if (m.winner === m.teamA) { A.w++; B.l++; } else { B.w++; A.l++; }
    });
  rows.forEach(function (r) { r.d = r.pf - r.pa; });
  rows.sort(function (x, y) { return y.w - x.w || y.d - x.d || y.pf - x.pf; });
  return rows.map(function (r, i) {
    return { pos: i + 1, team: r.team, players: r.players, w: r.w, l: r.l, pf: r.pf, pa: r.pa,
      d: r.d, diff: (r.d > 0 ? "+" : "") + r.d, rec: r.w + "–" + r.l };
  });
}

// ---- single elimination ------------------------------------------------
function nextPow2(n) { var p = 1; while (p < n) p *= 2; return p; }
// Standard seeding order: for n=4 -> [1,4,2,3] (i.e. 1v4, 2v3).
function seedOrder(n) {
  var order = [1, 2];
  while (order.length < n) {
    var m = order.length * 2, next = [];
    order.forEach(function (s) { next.push(s); next.push(m + 1 - s); });
    order = next;
  }
  return order;
}
function elimRoundLabel(matchesInRound) {
  if (matchesInRound === 1) return "Final";
  if (matchesInRound === 2) return "Semifinal";
  if (matchesInRound === 4) return "Quarterfinal";
  return "Round of " + (matchesInRound * 2);
}
function bracketTeams(tour, idx) {
  var out = [];
  (tour.teams || []).forEach(function (t, ti) { if ((t.pool || 0) === idx) out.push({ name: t.name, players: t.players || [], idx: ti }); });
  return out;
}
// Generic single-elim runner over a seed-ordered team list (entries may be
// null = bye/unfilled slot). Stops after `stopRound` rounds (null = play to
// the end); only the very last round played is a "final" match when
// trueFinalAtStop is set (used by the combined cross-bracket stage).
// Admin slot overrides inside a bracket, keyed "<matchId>-A|B": value is a
// team name or "@W:<matchId>" (winner of that earlier game). Untouched slots
// keep their own entrant; any entrant displaced by an override fills the
// first freed slot, so nobody is dropped or doubled.
function ovSlots(tour, idPrefix, r, pairs) {
  var ov = tour.qualOverride || {}, flat = [], out = [], claimed = [], hasOv = false;
  pairs.forEach(function (p) { flat.push(p[0]); flat.push(p[1]); });
  var keyOf = function (i) { return idPrefix + "R" + r + "-M" + Math.floor(i / 2) + "-" + (i % 2 ? "B" : "A"); };
  for (var i = 0; i < flat.length; i++) {
    var v = ov[keyOf(i)]; if (!v) continue;
    var isW = v.indexOf("@W:") === 0, hit = -1;
    for (var j = 0; j < flat.length; j++) {
      var f = flat[j]; if (!f || claimed[j]) continue;
      if (isW ? f.src === v.slice(3) : f.name === v) { hit = j; break; }
    }
    if (hit !== -1) { out[i] = flat[hit]; claimed[hit] = true; hasOv = true; }
    else if (!isW) { out[i] = { name: v }; hasOv = true; }
  }
  if (!hasOv) return pairs;
  for (var a = 0; a < flat.length; a++) if (out[a] === undefined && flat[a] && !claimed[a]) { out[a] = flat[a]; claimed[a] = true; }
  var left = [];
  for (var b = 0; b < flat.length; b++) if (flat[b] && !claimed[b]) left.push(flat[b]);
  for (var c = 0; c < flat.length; c++) if (out[c] === undefined) out[c] = left.length ? left.shift() : null;
  var res = [];
  for (var d = 0; d < out.length; d += 2) res.push([out[d], out[d + 1]]);
  return res;
}
function elimCore(tour, teams, idPrefix, stopRound, trueFinalAtStop, labelFn, rankOffset, allowByes) {
  var n = teams.length;
  if (n < 2) return { matches: [], winners: teams.slice(), rounds: 0 };
  var bsize = nextPow2(n), order = seedOrder(bsize), totalRounds = Math.log2(bsize);
  var effStop = stopRound == null ? totalRounds : Math.min(stopRound, totalRounds);
  var slot = function (seedNum) { return teams[seedNum - 1] || null; };
  var matches = [], winners = [], r1n = bsize / 2, w1 = [], pairs1 = [], decs = [[]];
  for (var k0 = 0; k0 < r1n; k0++) pairs1.push([slot(order[2 * k0]), slot(order[2 * k0 + 1])]);
  pairs1 = ovSlots(tour, idPrefix, 1, pairs1);
  for (var k = 0; k < r1n; k++) {
    var A = pairs1[k][0], B = pairs1[k][1];
    if (allowByes && A && !B) { w1.push({ name: A.name }); decs[0].push(null); continue; }
    if (allowByes && B && !A) { w1.push({ name: B.name }); decs[0].push(null); continue; }
    if (allowByes && !A && !B) { w1.push(null); decs[0].push(null); continue; }
    var aName1 = A && A.name ? A.name : null, bName1 = B && B.name ? B.name : null;
    var isLast1 = (1 === effStop), isFinal1 = isLast1 && trueFinalAtStop;
    var dec = decorate(tour, {
      id: idPrefix + "R1-M" + k, stage: isFinal1 ? "final" : "elimR", roundRank: rankOffset + 1,
      teamA: aName1 || "To be decided", teamB: bName1 || "To be decided", fmtKey: isFinal1 ? tour.finalFormat : tour.koFormat,
      ready: !!(aName1 && bName1), stage_label: labelFn(r1n), slotA: order[2 * k], slotB: order[2 * k + 1],
      srcA: A && !aName1 ? A.src : null, srcB: B && !bName1 ? B.src : null
    });
    matches.push(dec); decs[0].push(dec);
    w1.push({ name: dec.winner, src: dec.id });
  }
  winners.push(w1);
  for (var r = 2; r <= effStop; r++) {
    var prev = winners[r - 2], cnt = prev.length / 2, wr = [], pairsR = [];
    decs[r - 1] = [];
    for (var k1 = 0; k1 < cnt; k1++) pairsR.push([prev[2 * k1], prev[2 * k1 + 1]]);
    pairsR = ovSlots(tour, idPrefix, r, pairsR);
    for (var k2 = 0; k2 < cnt; k2++) {
      var pa = pairsR[k2][0], pb = pairsR[k2][1];
      var aName = pa ? pa.name : null, bName = pb ? pb.name : null;
      var isLast = (r === effStop), isFinal = isLast && trueFinalAtStop;
      var dec2 = decorate(tour, {
        id: idPrefix + "R" + r + "-M" + k2, stage: isFinal ? "final" : "elimR", roundRank: rankOffset + r,
        teamA: aName || "To be decided", teamB: bName || "To be decided",
        fmtKey: isFinal ? tour.finalFormat : tour.koFormat, ready: !!(aName && bName),
        stage_label: labelFn(cnt), srcA: pa && !aName ? pa.src : null, srcB: pb && !bName ? pb.src : null
      });
      matches.push(dec2); decs[r - 1].push(dec2);
      wr.push({ name: dec2.winner, src: dec2.id });
    }
    winners.push(wr);
  }
  // Optional third-place game between the two semifinal losers.
  var semis = effStop >= 2 ? decs[effStop - 2] : null;
  if (trueFinalAtStop && hasThird(tour) && semis && semis.length === 2 && semis[0] && semis[1]) {
    var la = semis[0].loser || null, lb = semis[1].loser || null;
    var br = decorate(tour, {
      id: idPrefix + "BR", stage: "bronze", roundRank: rankOffset + effStop - 0.5,
      teamA: la || "To be decided", teamB: lb || "To be decided", fmtKey: tour.koFormat, ready: !!(la && lb),
      stage_label: labelFn(1).replace(/^Final/, "Third place"), lsrcA: la ? null : semis[0].id, lsrcB: lb ? null : semis[1].id
    });
    matches.splice(matches.length - 1, 0, br);
  }
  return { matches: matches, winners: winners[effStop - 1] || teams, rounds: effStop };
}
// One bracket's internal elimination, stopping once it's down to `advance`
// qualifiers (advance=1 plays the bracket to its own champion).
function elimBracketBuild(tour, idx, totalBrackets, advance) {
  var allTeams = bracketTeams(tour, idx);
  if (allTeams.length < 2) return { idx: idx, teams: allTeams, matches: [], qualifiers: allTeams.map(function (t) { return { name: t.name }; }), champion: null, rounds: 0 };
  var byeNames = (tour.byeTeams || []).filter(Boolean);
  var byeSet = allTeams.filter(function (t) { return byeNames.indexOf(t.name) !== -1; });
  var playSet = allTeams.filter(function (t) { return byeNames.indexOf(t.name) === -1; });
  var suffix = totalBrackets > 1 ? " · Bracket " + POOL_LETTERS[idx] : "";

  if (byeSet.length && playSet.length >= 2) {
    // Manually-assigned byes skip round 1 entirely; everyone else plays it
    // to fill the remaining slots one round later.
    var r1 = elimCore(tour, playSet, "B" + idx + "-", 1, false,
      function (cnt) { return "Round of " + (cnt * 2) + suffix; }, 0, false);
    var nextInput = byeSet.map(function (t) { return { name: t.name }; }).concat(r1.winners);
    var bsize2 = nextPow2(nextInput.length), totalRounds2 = Math.log2(bsize2);
    var adv2 = Math.max(1, Math.min(advance, bsize2)), advPow2 = 1;
    while (advPow2 * 2 <= adv2) advPow2 *= 2;
    if (advPow2 >= bsize2) {
      var passThrough2 = [];
      for (var s2 = 1; s2 <= bsize2; s2++) passThrough2.push(nextInput[s2 - 1] || null);
      return { idx: idx, teams: allTeams, matches: r1.matches, qualifiers: passThrough2, champion: null, rounds: 1 };
    }
    var stopRound2 = totalRounds2 - Math.log2(advPow2), trueFinal2 = advPow2 === 1;
    var stage2 = elimCore(tour, nextInput, "B" + idx + "-Q", stopRound2, trueFinal2,
      function (cnt) { return (trueFinal2 ? elimRoundLabel(cnt) : "Round of " + (cnt * 2)) + suffix; }, 1, true);
    var champion2 = trueFinal2 && stage2.winners[0] ? stage2.winners[0].name : null;
    return { idx: idx, teams: allTeams, matches: r1.matches.concat(stage2.matches), qualifiers: stage2.winners, champion: champion2, rounds: 1 + stage2.rounds };
  }

  var bsize = nextPow2(allTeams.length), totalRounds = Math.log2(bsize);
  var adv = Math.max(1, Math.min(advance, bsize)), advPow = 1;
  while (advPow * 2 <= adv) advPow *= 2;
  if (advPow >= bsize) {
    var passThrough = [];
    for (var s = 1; s <= bsize; s++) passThrough.push(allTeams[s - 1] ? { name: allTeams[s - 1].name } : null);
    return { idx: idx, teams: allTeams, matches: [], qualifiers: passThrough, champion: null, rounds: 0 };
  }
  var stopRound = totalRounds - Math.log2(advPow);
  var trueFinal = advPow === 1;
  // Byes (bracket size above the number of entries) pass automatically.
  var stage = elimCore(tour, allTeams, "B" + idx + "-", stopRound, trueFinal,
    function (cnt) { return (trueFinal ? elimRoundLabel(cnt) : "Round of " + (cnt * 2)) + suffix; }, 0, true);
  var champion = trueFinal && stage.winners[0] ? stage.winners[0].name : null;
  return { idx: idx, teams: allTeams, matches: stage.matches, qualifiers: stage.winners, champion: champion, rounds: stage.rounds };
}
// ---- double elimination, and single elimination with consolation ----------
// One bracket (poolCount 1). Entries are seeded in list order; byes go to the
// top seeds and pass automatically. An entry is null (nobody), {name} (known)
// or {src, k:"W"|"L"} (winner/loser of a game not played yet).
//   double: winners bracket + losers bracket; the losers-bracket champion
//           meets the winners-bracket champion in the final. With deReset on
//           (default), if the losers-bracket team wins it a deciding match
//           follows. 3rd place = loser of the losers-bracket final.
//   cons:   ordinary single elimination; everyone who loses their first game
//           plays on in a consolation bracket for a consolation champion.
function elimTwoWay(tour) {
  var mode = tour.elimType === "double" ? "double" : "cons";
  var teams = (tour.teams || []).filter(function (t) { return t && t.name; }).map(function (t) { return { name: t.name }; });
  var n = teams.length, all = [], sec = { main: [], back: [], final: [], cons: [] };
  var empty = { brackets: [{ idx: 0, teams: teams, matches: [], qualifiers: [], champion: null, rounds: 0 }], combined: null, all: [],
    dbl: { mode: mode, main: [], back: [], final: [], cons: [], champion: null, consChampion: null, places: [] } };
  if (n < 2) return empty;
  var lc = function (s) { return s.charAt(0).toLowerCase() + s.slice(1); };
  var mk = function (id, A, B, meta) {
    if (!A && !B) return { w: null, l: null };
    if (A && !B) return { w: A, l: null, bye: true };
    if (B && !A) return { w: B, l: null, bye: true };
    var an = A.name || null, bn = B.name || null;
    var dec = decorate(tour, {
      id: id, stage: meta.stage, roundRank: meta.rank, stage_label: meta.label, fmtKey: meta.fmt,
      teamA: an || "To be decided", teamB: bn || "To be decided", ready: !!(an && bn),
      srcA: !an && A.k === "W" ? A.src : null, srcB: !bn && B.k === "W" ? B.src : null,
      lsrcA: !an && A.k === "L" ? A.src : null, lsrcB: !bn && B.k === "L" ? B.src : null
    });
    dec.sec = meta.sec; dec.col = meta.col; dec.colTitle = meta.title || meta.label;
    all.push(dec); sec[meta.sec].push(dec);
    return { w: dec.winner ? { name: dec.winner } : { src: id, k: "W" }, l: dec.loser ? { name: dec.loser } : { src: id, k: "L" }, m: dec };
  };
  var S = nextPow2(n), R = Math.log2(S), order = seedOrder(S);
  var dbl = mode === "double" && n >= 3;
  // winners bracket (the main draw)
  var wres = [], cur = [];
  for (var k = 0; k < S / 2; k++) cur.push([teams[order[2 * k] - 1] || null, teams[order[2 * k + 1] - 1] || null]);
  for (var r = 1; r <= R; r++) {
    var cnt = S / Math.pow(2, r), res = [], last = r === R;
    var title = dbl ? "Winners " + lc(elimRoundLabel(cnt)) : elimRoundLabel(cnt);
    for (var i = 0; i < cnt; i++) {
      res.push(mk("W" + r + "-M" + i, cur[i][0], cur[i][1], {
        stage: last && !dbl ? "final" : "elimR", rank: dbl ? 2 * r - 1 : r, label: title, title: title,
        fmt: last && !dbl ? tour.finalFormat : tour.koFormat, sec: "main", col: r - 1
      }));
    }
    wres.push(res);
    cur = [];
    for (var j = 0; j + 1 < res.length; j += 2) cur.push([res[j].w, res[j + 1].w]);
  }
  var wChamp = wres[R - 1][0].w;
  var out = { champion: null, consChampion: null, places: [] };
  var nameOf = function (e) { return e && e.name ? e.name : null; };
  if (!dbl) {
    // optional third place between the two semifinal losers
    if (R >= 2 && hasThird(tour)) {
      var sf = wres[R - 2];
      if (sf[0].m && sf[1].m) mk("BR", sf[0].l, sf[1].l, { stage: "bronze", rank: R - 0.5, label: "Third place", fmt: tour.koFormat, sec: "main", col: R });
    }
    var fin = wres[R - 1][0];
    out.champion = nameOf(fin.m ? (fin.m.winner ? { name: fin.m.winner } : null) : wChamp);
    if (fin.m && fin.m.status === "done") {
      out.places.push({ name: fin.m.winner, place: 1 }, { name: fin.m.loser, place: 2 });
      var br = sec.main.filter(function (m) { return m.stage === "bronze"; })[0];
      if (br && br.status === "done") out.places.push({ name: br.winner, place: 3 }, { name: br.loser, place: 4 });
      else if (!br && R >= 2) wres[R - 2].forEach(function (x) { if (x.m && x.m.loser) out.places.push({ name: x.m.loser, place: 3 }); });
    }
    // consolation: everyone's first loss (a team with a round-1 bye: its round-2 loss)
    var ce = [];
    wres[0].forEach(function (x, k) {
      if (!x.bye) { ce.push(x.l); return; }
      var r2 = R >= 2 ? wres[1][Math.floor(k / 2)] : null, t = x.w && x.w.name;
      if (!r2 || !r2.m) { ce.push(null); return; }
      if (r2.m.loser) ce.push(r2.m.loser === t ? { name: t } : null);
      else ce.push({ src: r2.m.id, k: "L" });
    });
    if (ce.filter(Boolean).length >= 2) {
      var cr = 1, cc = ce, cres;
      while (cc.length > 1) {
        var ccnt = cc.length / 2, ctitle = "Consolation " + lc(elimRoundLabel(ccnt)), nx = [];
        cres = [];
        for (var q = 0; q < ccnt; q++) cres.push(mk("C" + cr + "-M" + q, cc[2 * q], cc[2 * q + 1], { stage: "cons", rank: cr + 1.5, label: ctitle, fmt: tour.koFormat, sec: "cons", col: cr - 1 }));
        cres.forEach(function (x) { nx.push(x.w); });
        cc = nx; cr++;
      }
      var ccols = [];
      sec.cons.forEach(function (m) { if (ccols.indexOf(m.col) < 0) ccols.push(m.col); });
      ccols.sort(function (a, b) { return a - b; });
      sec.cons.forEach(function (m) {
        var ci = ccols.indexOf(m.col), left = ccols.length - ci;
        m.col = ci; m.stageLabel = m.colTitle = left === 1 ? "Consolation final" : left === 2 ? "Consolation semifinal" : "Consolation round " + (ci + 1);
      });
      var cw = cc[0];
      out.consChampion = cw && cw.name && (!cres || !cres[0].m || cres[0].m.status === "done") ? cw.name : null;
    }
  } else {
    // losers bracket
    var lnum = 0, lres, lsurv = wres[0].map(function (x) { return x.l; });
    var lround = function (pairs, rank, isLast) {
      lnum++;
      var title = isLast ? "Losers final" : "Losers round " + lnum, outR = [];
      pairs.forEach(function (p, i) { outR.push(mk("L" + lnum + "-M" + i, p[0], p[1], { stage: "lb", rank: rank, label: title, fmt: tour.koFormat, sec: "back", col: lnum - 1 })); });
      return outR;
    };
    var pairsUp = function (list) { var ps = []; for (var i = 0; i + 1 < list.length; i += 2) ps.push([list[i], list[i + 1]]); return ps; };
    lres = lround(pairsUp(lsurv), 2, R === 1);
    lsurv = lres.map(function (x) { return x.w; });
    for (var rr = 2; rr <= R; rr++) {
      var drop = wres[rr - 1].map(function (x) { return x.l; });
      if (rr % 2 === 0) drop = drop.slice().reverse();   // meet different opponents
      var mp = lsurv.map(function (e, i) { return [e, drop[i] || null]; });
      lres = lround(mp, 2 * rr - 0.5, rr === R);
      lsurv = lres.map(function (x) { return x.w; });
      if (rr < R) { lres = lround(pairsUp(lsurv), 2 * rr - 0.25, false); lsurv = lres.map(function (x) { return x.w; }); }
    }
    // Number only the losers rounds that have games (rounds of byes vanish).
    var lcols = [];
    sec.back.forEach(function (m) { if (lcols.indexOf(m.col) < 0) lcols.push(m.col); });
    lcols.sort(function (a, b) { return a - b; });
    sec.back.forEach(function (m) {
      var ci = lcols.indexOf(m.col);
      m.col = ci; m.stageLabel = m.colTitle = ci === lcols.length - 1 ? "Losers final" : "Losers round " + (ci + 1);
    });
    var lChamp = lsurv[0], lFinal = lres[0];
    var gf = mk("GF", wChamp, lChamp, { stage: "final", rank: 2 * R + 1, label: "Final", fmt: tour.finalFormat, sec: "final", col: 0 });
    var decided = null;
    if (gf.m && gf.m.status === "done") {
      if (tour.deReset !== false && gf.m.winner === gf.m.teamB) {
        var gf2 = mk("GF2", { name: gf.m.teamA }, { name: gf.m.teamB }, { stage: "final", rank: 2 * R + 2, label: "Final \u00b7 deciding match", fmt: tour.finalFormat, sec: "final", col: 1 });
        if (gf2.m && gf2.m.status === "done") decided = gf2.m;
      } else decided = gf.m;
    }
    if (decided) {
      out.champion = decided.winner;
      out.places.push({ name: decided.winner, place: 1 }, { name: decided.loser, place: 2 });
      if (lFinal && lFinal.m && lFinal.m.loser) out.places.push({ name: lFinal.m.loser, place: 3 });
    }
  }
  return {
    brackets: [{ idx: 0, teams: teams, matches: all, qualifiers: [], champion: out.champion, rounds: R }], combined: null, all: all,
    dbl: { mode: dbl ? "double" : "cons", main: sec.main, back: sec.back, final: sec.final, cons: sec.cons, champion: out.champion, consChampion: out.consChampion, places: out.places }
  };
}
// All brackets, plus (when more than one team advances per bracket) a
// combined cross-bracket knockout seeded from each bracket's qualifiers.
function elimAll(tour) {
  if (tour.elimType === "double" || tour.elimType === "cons") return elimNumber(tour, elimTwoWay(tour));
  var bracketCount = Math.max(1, Math.min(8, parseInt(tour.poolCount, 10) || 1));
  var advance = Math.max(1, Math.min(16, parseInt(tour.advancePerBracket, 10) || 1));
  var brackets = [];
  for (var i = 0; i < bracketCount; i++) brackets.push(elimBracketBuild(tour, i, bracketCount, advance));
  var all = [];
  brackets.forEach(function (b) { all = all.concat(b.matches); });
  var combined = null;
  if (advance > 1 && bracketCount > 1) {
    var combinedTeams = [], maxRounds = 0;
    brackets.forEach(function (b) { maxRounds = Math.max(maxRounds, b.rounds); });
    var bracketDone = brackets.map(function (b) { return b.matches.length === 0 || b.matches.every(function (m) { return m.status === "done"; }); });
    var overrides = tour.qualOverride || {}, byIdAll = {};
    all.forEach(function (m) { byIdAll[m.id] = m; });
    // Resolve manual slot sources first: a team name, or "@W:<matchId>" =
    // winner of that earlier game (pending until it's played).
    var resolved = {}, claimedNames = {}, claimedSrc = {};
    Object.keys(overrides).forEach(function (key) {
      var val = overrides[key]; if (!val) return;
      if (val.indexOf("@W:") === 0) {
        var mid = val.slice(3), src = byIdAll[mid];
        if (!src) return;
        claimedSrc[mid] = true;
        if (src.winner) claimedNames[src.winner] = true;
        resolved[key] = src.winner ? { name: src.winner } : { name: null, src: mid };
      } else { claimedNames[val] = true; resolved[key] = { name: val }; }
    });
    // Automatic slots take each bracket's qualifiers in order, skipping any
    // team or game the admin already placed elsewhere.
    var autoQ = brackets.map(function (b, bi) {
      if (!bracketDone[bi]) return [];
      return (b.qualifiers || []).filter(function (q) { return q && q.name && !claimedNames[q.name] && !(q.src && claimedSrc[q.src]); });
    });
    var autoPtr = brackets.map(function () { return 0; });
    for (var r = 0; r < advance; r++) for (var b2 = 0; b2 < bracketCount; b2++) {
      var key2 = "b" + b2 + "-r" + r;
      if (resolved[key2]) { combinedTeams.push(resolved[key2]); continue; }
      var q = autoQ[b2][autoPtr[b2]++];
      combinedTeams.push(q || null);
    }
    var core = elimCore(tour, combinedTeams, "C-", null, true, elimRoundLabel, maxRounds, false);
    combined = { matches: core.matches, champion: core.winners[0] ? core.winners[0].name : null, firstRoundRank: maxRounds + 1, bracketCount: bracketCount };
    all = all.concat(combined.matches);
  }
  return elimNumber(tour, { brackets: brackets, combined: combined, all: all });
}
// Game numbers, and "Winner/Loser of Game #n" for slots still open.
function elimNumber(tour, res) {
  var all = res.all, no = 0, noOf = {};
  if (res.dbl) all.sort(function (a, b) { return (a.roundRank || 0) - (b.roundRank || 0); });   // play in stage order
  all.forEach(function (m) { m.no = ++no; });
  applyGameNo(tour, all);
  all.forEach(function (m) { noOf[m.id] = m.no; });
  all.forEach(function (m) {
    if (m.srcA && noOf[m.srcA]) m.teamA = "Winner of Game #" + noOf[m.srcA];
    if (m.srcB && noOf[m.srcB]) m.teamB = "Winner of Game #" + noOf[m.srcB];
    if (m.lsrcA && noOf[m.lsrcA]) m.teamA = "Loser of Game #" + noOf[m.lsrcA];
    if (m.lsrcB && noOf[m.lsrcB]) m.teamB = "Loser of Game #" + noOf[m.lsrcB];
  });
  return res;
}

// ---- knockout --------------------------------------------------------------
// 1 pool  -> top 4 cross (1v4, 2v3)
// 2 pools -> A1–B2, B1–A2
// 3+      -> pool winners, filled to 4 by best runners-up on differential
function seedLabels(n) {
  if (n === 1) return [["1st", "4th"], ["2nd", "3rd"]];
  if (n === 2) return [["Group A · 1st", "Group B · 2nd"], ["Group B · 1st", "Group A · 2nd"]];
  return [["Pool winner", "Lowest qualifier"], ["Pool winner", "Wildcard"]];
}
function seeds(tour, tables, complete) {
  var n = tables.length;
  if (!complete) return null;
  if (n === 1) {
    var t = tables[0];
    if (t.length < 4) return null;
    return [
      { a: t[0].team, b: t[3].team, sa: "1st", sb: "4th" },
      { a: t[1].team, b: t[2].team, sa: "2nd", sb: "3rd" }
    ];
  }
  if (n === 2) {
    if (tables[0].length < 2 || tables[1].length < 2) return null;
    return [
      { a: tables[0][0].team, b: tables[1][1].team, sa: "Group A · 1st", sb: "Group B · 2nd" },
      { a: tables[1][0].team, b: tables[0][1].team, sa: "Group B · 1st", sb: "Group A · 2nd" }
    ];
  }
  var winners = tables.map(function (t, i) { return { team: t[0].team, seed: "Group " + POOL_LETTERS[i] + " · 1st", d: t[0].d }; });
  var seconds = tables.map(function (t, i) { return t[1] ? { team: t[1].team, seed: "Wildcard · " + POOL_LETTERS[i] + " 2nd", d: t[1].d } : null; })
    .filter(Boolean).sort(function (x, y) { return y.d - x.d; });
  var four = winners.slice(0, 4);
  while (four.length < 4 && seconds.length) four.push(seconds.shift());
  if (four.length < 4) return null;
  return [
    { a: four[0].team, b: four[3].team, sa: four[0].seed, sb: four[3].seed },
    { a: four[1].team, b: four[2].team, sa: four[1].seed, sb: four[2].seed }
  ];
}

// Third-place game: explicit per event; older events default to on for pool
// play (it always had one) and off for single elimination.
function hasThird(tour) {
  return tour.thirdPlace != null ? !!tour.thirdPlace : tour.format !== "elim";
}
function knockout(tour, matches, tables) {
  if (!tour.knockout) return null;
  var pm = matches.filter(function (m) { return m.stage === "pool"; });
  var complete = pm.length > 0 && pm.every(function (m) { return m.status === "done"; });
  var pair = seeds(tour, tables, complete);
  var lab = seedLabels(tables.length);
  var base = pm.length;
  var ov = tour.qualOverride || {};

  function mk(id, offset, label, stage, fmtKey, a, b, sa, sb) {
    var m = { id: id, no: base + offset, stage: stage, stage_label: label,
      teamA: a || "To be decided", teamB: b || "To be decided", fmtKey: fmtKey,
      ready: !!(a && b), seedA: sa, seedB: sb };
    return decorate(tour, m);
  }

  var a1 = ov.sf1a || (pair && pair[0].a), b1 = ov.sf1b || (pair && pair[0].b);
  var a2 = ov.sf2a || (pair && pair[1].a), b2 = ov.sf2b || (pair && pair[1].b);
  var sf1 = mk("SF1", 1, "Semifinal 1", "sf", tour.koFormat, a1, b1, pair ? pair[0].sa : lab[0][0], pair ? pair[0].sb : lab[0][1]);
  var sf2 = mk("SF2", 2, "Semifinal 2", "sf", tour.koFormat, a2, b2, pair ? pair[1].sa : lab[1][0], pair ? pair[1].sb : lab[1][1]);
  var bronze = hasThird(tour) ? mk("BR", 3, "Third place", "bronze", tour.koFormat, sf1.loser, sf2.loser, "Loser SF1", "Loser SF2") : null;
  var final = mk("FN", bronze ? 4 : 3, "Final", "final", tour.finalFormat, sf1.winner, sf2.winner, "Winner SF1", "Winner SF2");

  return {
    matches: bronze ? [sf1, sf2, bronze, final] : [sf1, sf2, final],
    sf: [sf1, sf2], bronze: bronze, final: final,
    seeded: !!pair,
    champ: final.winner, runner: final.loser, third: bronze ? bronze.winner : null
  };
}

// Admin-regenerated numbering ("Game #" follows the running order). Games
// the snapshot didn't cover keep their order after the highest mapped number.
function applyGameNo(tour, list) {
  var gn = tour.gameNo || {}, keys = Object.keys(gn);
  if (!keys.length) return;
  var base = 0, extra = 0;
  keys.forEach(function (k) { base = Math.max(base, gn[k] || 0); });
  list.slice().sort(function (a, b) { return a.no - b.no; }).forEach(function (m) {
    m.no = gn[m.id] || (base + (++extra));
    if (m.stage === "pool") m.stageLabel = "Match " + m.no + " \u00b7 Group " + POOL_LETTERS[m.pool] + legSuffix(m.leg);
  });
}

// ---- individual round robin (rotating partners) ---------------------------
// Plan for N players over R rounds, G games each, on C courts (0 = unlimited).
function mixPlan(n, R, G, C) {
  R = Math.max(1, parseInt(R, 10) || 1); G = Math.max(1, Math.min(R, parseInt(G, 10) || 1));
  var perRoundMax = Math.floor(n / 4); if (C > 0) perRoundMax = Math.min(perRoundMax, C);
  var total = Math.floor(n * G / 4), short = n * G - total * 4;
  var out = { n: n, R: R, G: G, S: R - G, total: total, short: short, perRoundMax: perRoundMax, error: "" };
  if (n < 4) out.error = "At least 4 players are needed.";
  else if (total > R * perRoundMax) out.error = "Not enough " + (C > 0 && C < Math.floor(n / 4) ? "courts" : "players") + " for " + G + " games each in " + R + " rounds \u2014 at most " + perRoundMax + " game" + (perRoundMax === 1 ? "" : "s") + " per round. Add rounds or lower games per player.";
  var base = Math.floor(total / R), extra = total % R;
  out.perRound = [];
  for (var r = 0; r < R; r++) out.perRound.push(base + (r < extra ? 1 : 0));
  return out;
}
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
// Random draw: who plays each round (balanced so everyone reaches their game
// count), then partners/opponents chosen to avoid repeats as far as possible.
// Games are also ordered so that a game never needs a player who is likely
// still on court: with K courts, game #i starts as game #i-K finishes, so it
// should share no players with the K-1 games just before it.
function mixGenerate(names, R, G, C) {
  var plan = mixPlan(names.length, R, G, C);
  if (plan.error) return { error: plan.error };
  var K = C > 0 ? C : plan.perRoundMax, W = Math.max(0, K - 1);
  var best = null;
  for (var attempt = 0; attempt < 40; attempt++) {
    var n = names.length, target = names.map(function () { return plan.G; });
    shuffle(names.map(function (x, i) { return i; })).slice(0, plan.short).forEach(function (i) { target[i]--; });
    var played = names.map(function () { return 0; }), sat = names.map(function () { return 0; });
    var partner = {}, opp = {}, rounds = [], cost = 0, ok = true, flat = [];
    var key = function (a, b) { return a < b ? a + "|" + b : b + "|" + a; };
    for (var r = 0; r < plan.R; r++) {
      var need = plan.perRound[r] * 4, left = plan.R - r;
      var order = shuffle(names.map(function (x, i) { return i; })).sort(function (a, b) {
        var ua = (target[a] - played[a]) / left, ub = (target[b] - played[b]) / left;
        return ub - ua || sat[b] - sat[a];
      });
      var pick = order.slice(0, need);
      if (pick.some(function (i) { return played[i] >= target[i]; })) ok = false;
      var bestR = null, bestC = 1e9;
      for (var tr = 0; tr < 600; tr++) {
        var p = shuffle(pick.slice()), c = 0, games = [];
        for (var g = 0; g < p.length; g += 4) {
          var A = [p[g], p[g + 1]], B = [p[g + 2], p[g + 3]];
          c += 20 * ((partner[key(A[0], A[1])] || 0) + (partner[key(B[0], B[1])] || 0));
          A.forEach(function (x) { B.forEach(function (y) { c += 3 * (opp[key(x, y)] || 0); }); });
          // court-blocking: overlap with the games still likely in play
          var four = [p[g], p[g + 1], p[g + 2], p[g + 3]], pos = flat.length + g / 4;
          for (var d = 1; d <= W && pos - d >= 0; d++) {
            var prev = pos - d < flat.length ? flat[pos - d] : null;
            if (!prev) continue;
            four.forEach(function (x) { if (prev.indexOf(x) !== -1) c += 12 * (W - d + 1); });
          }
          games.push([A, B]);
        }
        if (c < bestC) { bestC = c; bestR = games; if (!c) break; }
      }
      cost += bestC;
      bestR.forEach(function (gm) {
        var A = gm[0], B = gm[1];
        partner[key(A[0], A[1])] = (partner[key(A[0], A[1])] || 0) + 1;
        partner[key(B[0], B[1])] = (partner[key(B[0], B[1])] || 0) + 1;
        A.forEach(function (x) { B.forEach(function (y) { opp[key(x, y)] = (opp[key(x, y)] || 0) + 1; }); });
      });
      bestR.forEach(function (gm) { flat.push(gm[0].concat(gm[1])); });
      var inR = {}; pick.forEach(function (i) { inR[i] = 1; played[i]++; });
      names.forEach(function (x, i) { sat[i] = inR[i] ? 0 : sat[i] + 1; });
      rounds.push(bestR.map(function (gm) { return { a: [names[gm[0][0]], names[gm[0][1]]], b: [names[gm[1][0]], names[gm[1][1]]] }; }));
    }
    if (!ok) cost += 1e6;
    if (!best || cost < best.cost) best = { cost: cost, rounds: rounds };
    if (!cost) break;
  }
  return { rounds: best.rounds, plan: plan };
}
function mixMatches(tour) {
  var sch = (tour.mixSched && tour.mixSched.rounds) || [], out = [], no = 0;
  sch.forEach(function (games, r) {
    (games || []).forEach(function (g, k) {
      var m = decorate(tour, {
        id: "X" + r + "-" + k, stage: "mix", round: r + 1, no: ++no,
        teamA: (g.a || []).join(" & "), teamB: (g.b || []).join(" & "), fmtKey: tour.poolFormat, ready: true,
        stage_label: "Round " + (r + 1)
      });
      m.round = r + 1; m.pa = (g.a || []).slice(); m.pb = (g.b || []).slice();
      out.push(m);
    });
  });
  return out;
}
// Individual table: wins, then fewer losses, then point differential, then points won.
function mixStandings(tour, matches) {
  var rows = {}, list = [];
  var row = function (n) { if (!rows[n]) { rows[n] = { player: n, g: 0, w: 0, l: 0, pf: 0, pa: 0 }; list.push(rows[n]); } return rows[n]; };
  (tour.teams || []).forEach(function (t) { row((t.players || [])[0] || t.name); });
  matches.forEach(function (m) {
    m.pa.concat(m.pb).forEach(row);
    if (m.status !== "done") return;
    var aWin = m.winner === m.teamA;
    m.pa.forEach(function (p) { var x = row(p); x.g++; x.pf += m.ptsA; x.pa += m.ptsB; if (aWin) x.w++; else x.l++; });
    m.pb.forEach(function (p) { var x = row(p); x.g++; x.pf += m.ptsB; x.pa += m.ptsA; if (aWin) x.l++; else x.w++; });
  });
  list.forEach(function (r) { r.d = r.pf - r.pa; });
  list.sort(function (x, y) { return y.w - x.w || x.l - y.l || y.d - x.d || y.pf - x.pf || (x.player < y.player ? -1 : 1); });
  return list.map(function (r, i) {
    return { pos: i + 1, player: r.player, g: r.g, w: r.w, l: r.l, pf: r.pf, pa: r.pa, d: r.d, diff: (r.d > 0 ? "+" : "") + r.d, rec: r.w + "\u2013" + r.l };
  });
}

// Everything a view needs for ONE tournament-event (teams, pools, results, formats).
function build(tour) {
  if (tour.format === "mixer") {
    var mx = mixMatches(tour);
    applyGameNo(tour, mx);
    var table = mixStandings(tour, mx), roster = {};
    (tour.teams || []).forEach(function (t) { roster[(t.players || [])[0] || t.name] = 1; });
    var inSched = {}, rounds = [];
    mx.forEach(function (m) {
      (rounds[m.round - 1] = rounds[m.round - 1] || { no: m.round, matches: [], sit: [] }).matches.push(m);
      m.pa.concat(m.pb).forEach(function (p) { inSched[p] = 1; });
    });
    rounds.forEach(function (rd) {
      var on = {}; rd.matches.forEach(function (m) { m.pa.concat(m.pb).forEach(function (p) { on[p] = 1; }); });
      rd.sit = Object.keys(roster).filter(function (p) { return !on[p]; });
    });
    var stale = mx.length > 0 && (Object.keys(roster).some(function (p) { return !inSched[p]; }) || Object.keys(inSched).some(function (p) { return !roster[p]; }));
    var finished = mx.length > 0 && mx.every(function (m) { return m.status === "done"; });
    return {
      tour: tour, pool: mx, tables: [], ko: null, all: mx, mix: { rounds: rounds, table: table, stale: stale, finished: finished },
      scheduled: mx.length,
      live: mx.filter(function (m) { return m.status === "live"; }),
      done: mx.filter(function (m) { return m.status === "done"; }),
      next: mx.filter(function (m) { return m.status === "upcoming"; }).slice(0, 4),
      byId: (function () { var o = {}; mx.forEach(function (m) { o[m.id] = m; }); return o; })()
    };
  }
  if (tour.format === "elim") {
    var ex = elimAll(tour), all = ex.all;
    return {
      tour: tour, pool: [], tables: [], ko: null, elim: ex.brackets, combined: ex.combined, dbl: ex.dbl || null, all: all,
      scheduled: all.length,
      live: all.filter(function (m) { return m.status === "live"; }),
      done: all.filter(function (m) { return m.status === "done"; }),
      next: all.filter(function (m) { return m.status === "upcoming" && m.ready; }).slice(0, 4),
      byId: (function () { var o = {}; all.forEach(function (m) { o[m.id] = m; }); return o; })()
    };
  }
  var raw = poolMatches(tour);
  var pool = raw.map(function (m) { return decorate(tour, m); });
  var tables = [];
  for (var i = 0; i < (tour.crossClub ? 1 : (tour.poolCount || 1)); i++) tables.push(standings(tour, pool, i));
  var ko = knockout(tour, pool, tables);
  applyGameNo(tour, pool.concat(ko ? ko.matches : []));
  var all = pool.concat(ko ? ko.matches.filter(function (m) { return m.ready || m.status !== "upcoming"; }) : []);
  return {
    tour: tour, pool: pool, tables: tables, ko: ko, all: all,
    scheduled: pool.length + (ko ? ko.matches.length : 0),
    live: all.filter(function (m) { return m.status === "live"; }),
    done: all.filter(function (m) { return m.status === "done"; }),
    next: all.filter(function (m) { return m.status === "upcoming" && m.ready; }).slice(0, 4),
    byId: (function () { var o = {}; all.forEach(function (m) { o[m.id] = m; }); if (ko) ko.matches.forEach(function (m) { o[m.id] = m; }); return o; })()
  };
}

// ---- tournament-wide court order ------------------------------------------
// All events share the same courts, so the whole tournament gets ONE sequence.
// How it is built is configured per tournament in setup (seqOf):
//   mode     alternate: one game from division 1, then 2, then 3, back to 1
//            block:     every game of division 1, then division 2, ...
//   divOrder setup: divisions in setup order · time: by start time
//   byDay    restart the sequence on every distinct division date
//   stages   all pool play before any knockout round (per date)
function seqOf(tour) {
  tour = tour || {};
  return {
    mode: tour.seqMode === "block" ? "block" : "alternate",
    divOrder: tour.seqDivOrder === "time" ? "time" : "setup",
    byDay: tour.seqByDay !== false,
    stages: tour.seqStages !== false
  };
}
function evDay(tour, e) { return String((e && e.date) || (tour && tour.date) || ""); }
function dayIndex(tour) {
  var days = {};
  ((tour && tour.events) || []).forEach(function (e) { days[evDay(tour, e)] = 1; });
  var list = Object.keys(days).sort(function (a, b) { return a === "" ? 1 : b === "" ? -1 : a < b ? -1 : a > b ? 1 : 0; });
  var idx = {}; list.forEach(function (d, i) { idx[d] = i; });
  return idx;
}
var STAGE_RANK = { pool: 0, sf: 1, bronze: 2, final: 3 };
function stageRank(m) { return m.stage === "pool" ? 0 : (m.roundRank != null ? m.roundRank : (STAGE_RANK[m.stage] == null ? 0 : STAGE_RANK[m.stage])); }
// ---- running-order planner -------------------------------------------------
// Simulates the day on the courts: each game gets an estimated length from its
// format, every court runs its games one after another, and a game can only
// start when its court is free, its players are free and (for knockout games)
// the earlier stages of its division are finished. The same simulation deals
// the courts for any order (master), so courts always match the order.
var EST_MIN = { to11win1: 13, to11win2: 14, to15win2: 19, bo3to11: 35 }; // incl. changeover
function estMin(m) { return EST_MIN[m && m.fmtKey] || 14; }
function clockMin(s) { var x = /^(\d{1,2}):(\d{2})/.exec(String(s || "")); return x ? (+x[1]) * 60 + (+x[2]) : null; }
function pkey(s) { return String(s == null ? "" : s).trim().toLowerCase(); }
// Everyone in a game, as tokens: players by name (so someone entered in two
// divisions is one person), or the team name when players aren't known yet.
function peopleOf(e, m) {
  var out = [];
  if (m.pa || m.pb) {
    (m.pa || []).concat(m.pb || []).forEach(function (p) { if (pkey(p)) out.push("p:" + pkey(p)); });
    return out;
  }
  [m.teamA, m.teamB].forEach(function (nm) {
    if (!nm) return;
    var t = ((e && e.teams) || []).filter(function (x) { return x.name === nm; })[0];
    var ps = t ? (t.players || []).filter(function (p) { return pkey(p); }) : [];
    if (ps.length) ps.forEach(function (p) { out.push("p:" + pkey(p)); });
    else out.push("t:" + (e && e.id) + ":" + pkey(nm));
  });
  return out;
}
// One game as the planner sees it.
function planItem(tour, e, m, di, divRank, dIdx, cfg) {
  return {
    key: e.id + "|" + m.id, ev: e, m: m, div: di, divRank: divRank,
    day: cfg.byDay ? (dIdx[evDay(tour, e)] || 0) : 0,
    rank: stageRank(m), dur: estMin(m), people: peopleOf(e, m),
    played: m.status === "done" || m.status === "live"
  };
}
function Sim(tour, cfg) {
  this.tour = tour; this.cfg = cfg;
  this.cn = courtsOf(tour); this.nC = Math.max(1, this.cn.length);
  this.cmap = (tour && tour.courtMap) || {};
  this.load = []; for (var i = 0; i < this.nC; i++) this.load.push(0);
  this.day = null;
}
Sim.prototype.startDay = function (day, items) {
  this.day = day; this.free = []; this.last = []; this.load = [];
  for (var i = 0; i < this.nC; i++) { this.free.push(0); this.last.push(null); this.load.push(0); }
  this.busy = {}; this.count = {}; this.stageEnd = {}; this.stageLeft = {};
  // Divisions that start later than the first one can't play before their time.
  var tour = this.tour, base = null, self = this;
  this.offset = {};
  items.forEach(function (g) {
    var t = clockMin(g.ev.time || (tour && tour.time));
    if (t != null && (base == null || t < base)) base = t;
  });
  items.forEach(function (g) {
    var t = clockMin(g.ev.time || (tour && tour.time));
    self.offset[g.ev.id] = base != null && t != null ? Math.max(0, t - base) : 0;
    var k = g.ev.id + "@" + g.rank;
    self.stageLeft[k] = (self.stageLeft[k] || 0) + 1;
  });
  var durs = items.map(function (g) { return g.dur; }).sort(function (a, b) { return a - b; });
  this.gap = durs.length ? durs[0] : 13;  // resting = sitting out at least one game
};
Sim.prototype.okCourts = function (g) {
  if (!this.cn.length) return [0];
  var c = this.okCache || (this.okCache = {});
  return c[g.ev.id] || (c[g.ev.id] = evCourts(this.tour, g.ev));
};
Sim.prototype.court = function (g) {
  var ok = this.okCourts(g), ov = this.cmap[g.key];
  if (this.cn.length && ov != null && ok.indexOf(+ov) >= 0) return { idx: +ov, manual: true };
  var best = -1;
  for (var i = 0; i < ok.length; i++) {
    var c = ok[i];
    if (best < 0 || this.free[c] < this.free[best] || (this.free[c] === this.free[best] && this.load[c] < this.load[best])) best = c;
  }
  return { idx: best, manual: false };
};
// Earliest start for g on court c, and whether anyone would play back to back.
Sim.prototype.timing = function (g, c) {
  var ready = this.offset[g.ev.id] || 0, last = -Infinity, self = this;
  g.people.forEach(function (p) {
    var b = self.busy[p];
    if (b != null) { if (b > ready) ready = b; if (b > last) last = b; }
  });
  var se = this.stageEnd[g.ev.id] || {};
  Object.keys(se).forEach(function (r) { if (+r < g.rank && se[r] > ready) ready = se[r]; });
  var start = Math.max(this.free[c], ready);
  return { start: start, b2b: last > -Infinity && start - last < this.gap };
};
// Knockout games wait until every earlier-stage game of their division is placed.
Sim.prototype.unlocked = function (g) {
  for (var k in this.stageLeft) {
    var at = k.lastIndexOf("@"), eid = k.slice(0, at), r = +k.slice(at + 1);
    if (eid === g.ev.id && r < g.rank && this.stageLeft[k] > 0) return false;
  }
  return true;
};
Sim.prototype.place = function (g) {
  var ct = this.court(g), c = ct.idx, tm = this.timing(g, c), end = tm.start + g.dur, self = this;
  this.free[c] = end; this.load[c]++; this.last[c] = g.ev.id;
  g.people.forEach(function (p) { self.busy[p] = end; self.count[p] = (self.count[p] || 0) + 1; });
  var se = this.stageEnd[g.ev.id] || (this.stageEnd[g.ev.id] = {});
  se[g.rank] = Math.max(se[g.rank] || 0, end);
  this.stageLeft[g.ev.id + "@" + g.rank]--;
  return { idx: this.cn.length ? c : -1, manual: ct.manual, start: tm.start, end: end, b2b: tm.b2b };
};

function planItems(tour) {
  var cfg = seqOf(tour), evs = (tour && tour.events) || [], dIdx = dayIndex(tour);
  var pos = evs.map(function (e, i) { return i; });
  if (cfg.divOrder === "time") pos.sort(function (x, y) {
    var a = (cfg.byDay ? "" : evDay(tour, evs[x])) + (evs[x].time || (tour && tour.time) || "");
    var b = (cfg.byDay ? "" : evDay(tour, evs[y])) + (evs[y].time || (tour && tour.time) || "");
    return a < b ? -1 : a > b ? 1 : x - y;
  });
  var rankOfDiv = {}; pos.forEach(function (di, r) { rankOfDiv[di] = r; });
  var items = [];
  evs.forEach(function (e, di) {
    var v = build(e), add = function (m) { items.push(planItem(tour, e, m, di, rankOfDiv[di], dIdx, cfg)); };
    v.pool.forEach(add);
    if (v.ko) v.ko.matches.forEach(add);
    if (v.elim) v.elim.forEach(function (b) { b.matches.forEach(add); });
    if (v.combined) v.combined.matches.forEach(add);
  });
  items.forEach(function (g, i) { g.idx = i; });
  return { cfg: cfg, items: items };
}

// The automatic running order.
//   alternate (default): plan each day on the courts, game by game: fill the
//     court that frees up first with the best available game. "Best" weighs,
//     in this priority: nobody plays back to back, the court gets a different
//     division than its last game, the day finishes as early as possible.
//     Several weightings are tried; the plan with the lowest planCost wins
//     and is then polished by local swaps (polishPlan).
//   block: every game of division 1, then division 2, ... (unchanged).
// Games already played or in progress keep their places at the top.
var PLAN_TRIES = [
  // [back-to-back cost, repeat cost (x typical game), minutes credit per game still to play, tie jitter]
  [1, 0.33, 0, 0], [2, 0.33, 0, 0], [4, 0.5, 0, 0], [2, 0.6, 1.5, 0], [4, 0.6, 1.5, 0], [8, 0.6, 3, 0],
  [2, 0.33, 1.5, 1], [4, 0.5, 1.5, 2], [8, 0.6, 3, 3], [4, 0.33, 3, 4], [8, 0.33, 1.5, 5], [2, 0.6, 3, 6]
];
function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function planDay(tour, cfg, list, current, w) {
  var sim = new Sim(tour, cfg), out = [], groupOf = function (g) { return cfg.stages ? g.rank : 0; };
  sim.startDay(0, list);
  var rand = w[3] ? rng(w[3] * 7919) : null, score = { b2b: 0, b2bPool: 0, repeat: 0, finish: 0 };
  list.filter(function (g) { return g.played; })
    .sort(function (a, b) { return (current[a.key] != null ? current[a.key] : 1e9) - (current[b.key] != null ? current[b.key] : 1e9) || a.idx - b.idx; })
    .forEach(function (g) { var pl = sim.place(g); out.push(g.key); score.finish = Math.max(score.finish, pl.end); });
  var left = list.filter(function (g) { return !g.played; });
  var d = left.map(function (g) { return g.dur; }).sort(function (a, b) { return a - b; });
  var typical = d.length ? d[Math.floor(d.length / 2)] : 14;
  var remain = {};
  left.forEach(function (g) { g.people.forEach(function (p) { remain[p] = (remain[p] || 0) + 1; }); g.jit = rand ? rand() : 0; });
  while (left.length) {
    var grp = Math.min.apply(null, left.map(groupOf));
    var cands = left.filter(function (g) { return groupOf(g) === grp && sim.unlocked(g); });
    if (!cands.length) cands = left.filter(function (g) { return groupOf(g) === grp; });
    // Which divisions still have games (in this group) that may use each court.
    var onCourt = [];
    for (var ci = 0; ci < sim.nC; ci++) onCourt.push({});
    left.forEach(function (h) { if (groupOf(h) === grp) sim.okCourts(h).forEach(function (c) { onCourt[c][h.ev.id] = 1; }); });
    var best = null;
    cands.forEach(function (g) {
      var c = sim.court(g).idx, tm = sim.timing(g, c);
      var others = Object.keys(onCourt[c]).some(function (id) { return id !== g.ev.id; });
      var repeat = sim.last[c] === g.ev.id && others;
      var played = 0, waited = Infinity, rem = 0;
      g.people.forEach(function (p) {
        played += sim.count[p] || 0; if ((remain[p] || 0) > rem) rem = remain[p];
        var b = sim.busy[p]; if (b == null) waited = -Infinity; else if (b < waited) waited = b;
      });
      var cost = tm.start + (tm.b2b ? w[0] * typical : 0) + (repeat ? w[1] * typical : 0) - w[2] * rem;
      var s = { cost: cost, played: played, waited: waited, g: g, b2b: tm.b2b, repeat: repeat };
      var better = !best || cost < best.cost - 1e-9;
      if (!better && Math.abs(cost - best.cost) < 1e-9) {
        var k = (played - best.played) || (waited < best.waited ? -1 : waited > best.waited ? 1 : 0) || (rand ? g.jit - best.g.jit : 0) || (g.divRank - best.g.divRank) || (g.idx - best.g.idx);
        better = k < 0;
      }
      if (better) best = s;
    });
    var pl = sim.place(best.g); out.push(best.g.key);
    if (pl.b2b) { score.b2b++; if (best.g.rank === 0) score.b2bPool++; }
    if (best.repeat) score.repeat++;
    score.finish = Math.max(score.finish, pl.end);
    best.g.people.forEach(function (p) { remain[p]--; });
    left.splice(left.indexOf(best.g), 1);
  }
  return { keys: out, score: score };
}
// Scores a finished day plan by replaying it: back-to-back games, games that
// repeat their court's last division while another division could have used
// that court, and the finish time. Returns null if a knockout game would come
// before an earlier stage of its own division.
function scorePlan(tour, cfg, played, order) {
  var sim = new Sim(tour, cfg), all = played.concat(order), sc = { b2b: 0, b2bPool: 0, repeat: 0, finish: 0 };
  sim.startDay(0, all);
  played.forEach(function (g) { var pl = sim.place(g); if (pl.end > sc.finish) sc.finish = pl.end; });
  var grp = function (g) { return cfg.stages ? g.rank : 0; };
  // remaining games per (group, court, division) to tell whether another division could use a court
  var rem = {};
  order.forEach(function (g) { sim.okCourts(g).forEach(function (c) { var k = grp(g) + ":" + c; (rem[k] = rem[k] || {})[g.ev.id] = (rem[k][g.ev.id] || 0) + 1; }); });
  for (var i = 0; i < order.length; i++) {
    var g = order[i];
    if (!sim.unlocked(g)) return null;
    var c = sim.court(g).idx, k = grp(g) + ":" + c, others = false, m = rem[k] || {};
    for (var id in m) if (id !== g.ev.id && m[id] > 0) { others = true; break; }
    var repeat = sim.last[c] === g.ev.id && others, pl = sim.place(g);
    if (pl.b2b) { sc.b2b++; if (g.rank === 0) sc.b2bPool++; }
    if (repeat) sc.repeat++;
    if (pl.end > sc.finish) sc.finish = pl.end;
    sim.okCourts(g).forEach(function (cc) { var kk = grp(g) + ":" + cc; rem[kk][g.ev.id]--; });
  }
  return sc;
}
// One number per plan, in minutes: the day's finish time, plus 10 minutes for
// every back-to-back game and 3 for every same-division repeat on a court. So a
// back-to-back is removed when that costs less than 10 minutes of day length.
var COST_B2B = 10, COST_REPEAT = 3;
function planCost(sc) { return sc.finish + COST_B2B * sc.b2b + COST_REPEAT * sc.repeat; }
function betterScore(a, b) { return !b || planCost(a) < planCost(b) - 1e-9 || (Math.abs(planCost(a) - planCost(b)) < 1e-9 && a.b2b < b.b2b); }
// Polishes a plan: swaps games up to 10 places apart (within the same stage)
// and keeps every swap that improves the score, within a fixed work budget.
function polishPlan(tour, cfg, played, order, sc) {
  var n = order.length, budget = Math.max(300, Math.min(2000, Math.floor(150000 / Math.max(1, n)))), used = 0, improved = true;
  var grp = function (g) { return cfg.stages ? g.rank : 0; };
  while (improved && used < budget) {
    improved = false;
    for (var i = 0; i < n && used < budget; i++) {
      for (var j = i + 1; j < Math.min(n, i + 11) && used < budget; j++) {
        if (grp(order[i]) !== grp(order[j])) continue;
        var t = order[i]; order[i] = order[j]; order[j] = t; used++;
        var ns = scorePlan(tour, cfg, played, order);
        if (ns && betterScore(ns, sc)) { sc = ns; improved = true; }
        else { t = order[i]; order[i] = order[j]; order[j] = t; }
      }
    }
  }
  return sc;
}
function autoOrder(tour) {
  var P = planItems(tour), cfg = P.cfg, items = P.items;
  var days = {};
  items.forEach(function (g) { (days[g.day] = days[g.day] || []).push(g); });
  var current = {}; ((tour && tour.order) || []).forEach(function (k, i) { if (current[k] == null) current[k] = i; });
  var out = [];
  Object.keys(days).map(Number).sort(function (a, b) { return a - b; }).forEach(function (day) {
    var list = days[day];
    if (cfg.mode === "block") {
      var sim = new Sim(tour, cfg); sim.startDay(day, list);
      var grp = function (g) { return cfg.stages ? g.rank : 0; };
      list.filter(function (g) { return g.played; })
        .sort(function (a, b) { return (current[a.key] != null ? current[a.key] : 1e9) - (current[b.key] != null ? current[b.key] : 1e9) || a.idx - b.idx; })
        .forEach(function (g) { out.push(g.key); });
      list.filter(function (g) { return !g.played; })
        .sort(function (a, b) { return grp(a) - grp(b) || a.divRank - b.divRank || a.idx - b.idx; })
        .forEach(function (g) { out.push(g.key); });
      return;
    }
    // More tries for smaller days (each try costs about games² work); the
    // extra tries use fixed seeds, so every device builds the same order.
    var n = list.filter(function (g) { return !g.played; }).length || 1;
    var tries = PLAN_TRIES.slice(), want = Math.max(PLAN_TRIES.length, Math.min(80, Math.floor(250000 / (n * n))));
    for (var i = 0; tries.length < want; i++) { var r0 = rng(1000 + i); tries.push([1 + r0() * 15, r0() * 1.2, r0() * 6, 50 + i]); }
    var best = null;
    for (var ti = 0; ti < tries.length; ti++) {
      var r = planDay(tour, cfg, list, current, tries[ti]), sc = r.score;
      if (!best || betterScore(sc, best.score)) best = r;
      if (best.score.b2bPool === 0 && best.score.repeat === 0) break;  // nothing left to fix (knockout back-to-backs are built in)
    }
    // Polish the winner by local swaps, then use it.
    var byKey = {}; list.forEach(function (g) { byKey[g.key] = g; });
    var playedG = [], orderG = [];
    best.keys.forEach(function (k) { var g = byKey[k]; (g.played ? playedG : orderG).push(g); });
    var sc0 = scorePlan(tour, cfg, playedG, orderG);
    if (sc0 && (sc0.b2bPool > 0 || sc0.repeat > 0)) polishPlan(tour, cfg, playedG, orderG, sc0);
    out.push.apply(out, playedG.concat(orderG).map(function (g) { return g.key; }));
  });
  return out;
}

// Stored order wins; unknown keys are dropped and new matches appended.
function orderKeys(tour) {
  var auto = autoOrder(tour), ok = {}, seen = {}, out = [];
  auto.forEach(function (k) { ok[k] = 1; });
  ((tour && tour.order) || []).forEach(function (k) {
    if (ok[k] && !seen[k]) { seen[k] = 1; out.push(k); }
  });
  auto.forEach(function (k) { if (!seen[k]) { seen[k] = 1; out.push(k); } });
  return out;
}

// Court list from master data; blank names fall back to "Court n".
function courtsOf(tour) {
  var n = Math.max(0, Math.min(12, parseInt((tour && tour.courtCount) || 0, 10) || 0));
  var nm = (tour && tour.courtNames) || [], out = [];
  for (var i = 0; i < n; i++) out.push(String(nm[i] || "").trim() || ("Court " + (i + 1)));
  return out;
}
// Courts a division may play on (indexes). Empty / none valid = every court.
function evCourts(tour, e) {
  var n = courtsOf(tour).length, all = [], i;
  for (i = 0; i < n; i++) all.push(i);
  var own = ((e && e.courts) || []).map(Number).filter(function (x, k, arr) { return x >= 0 && x < n && arr.indexOf(x) === k; }).sort(function (a, b) { return a - b; });
  return own.length ? own : all;
}

// [{ key, ev, m }] in court order, numbered 1..n across the whole tournament.
function master(tour) {
  var evs = (tour && tour.events) || [], views = {};
  evs.forEach(function (e) { views[e.id] = build(e); });
  var rows = [];
  orderKeys(tour).forEach(function (key) {
    var cut = key.indexOf("|"), eid = key.slice(0, cut), mid = key.slice(cut + 1);
    var v = views[eid]; if (!v) return;
    var m = v.byId[mid]; if (!m) return;
    var e = evs.filter(function (x) { return x.id === eid; })[0];
    rows.push({ key: key, ev: e, m: m });
  });
  // Day / stage priority from the tournament's sequence settings is absolute;
  // manual moves reorder within a block only.
  var cfg = seqOf(tour), dIdx = dayIndex(tour);
  rows = rows.map(function (r, i) {
    r.day = dIdx[evDay(tour, r.ev)] || 0; r.stageRank = stageRank(r.m);
    return { r: r, i: i, d: cfg.byDay ? r.day : 0, k: cfg.stages ? r.stageRank : 0 };
  }).sort(function (a, b) { return a.d - b.d || a.k - b.k || a.i - b.i; })
    .map(function (x) { return x.r; });
  // Courts are dealt by the same simulation that builds the automatic order:
  // down the running order, each game goes to the eligible court that frees up
  // first (fewest games on a tie). An admin override wins if the court is
  // eligible for that division. Each row also gets an estimated start (minutes
  // from the day's first game) and whether a player in it plays back to back.
  var cn = courtsOf(tour), sim = new Sim(tour, cfg), byDay = {};
  var items = rows.map(function (r, i) {
    var g = planItem(tour, r.ev, r.m, 0, 0, dIdx, cfg);
    g.idx = i; g.row = r; (byDay[g.day] = byDay[g.day] || []).push(g);
    return g;
  });
  Object.keys(byDay).map(Number).sort(function (x, y) { return x - y; }).forEach(function (day) {
    sim.startDay(day, byDay[day]);
    byDay[day].forEach(function (g) {
      var r = g.row, pl = sim.place(g);
      r.courtsOk = cn.length ? evCourts(tour, r.ev) : [];
      r.courtIdx = pl.idx;
      r.courtName = pl.idx >= 0 ? cn[pl.idx] : "";
      r.courtManual = pl.manual;
      r.estStart = pl.start; r.estEnd = pl.end; r.backToBack = pl.b2b;
    });
  });
  rows.forEach(function (r, i) { r.court = i + 1; });
  return rows;
}

window.TModel = {
  crossRounds: crossRounds, FORMATS: FORMATS, FORMAT_KEYS: FORMAT_KEYS, CATEGORIES: CATEGORIES, POOL_LETTERS: POOL_LETTERS,
  DEFAULT_TYPES: DEFAULT_TYPES,
  isSingles: isSingles, fmt: fmt, fmtLabel: fmtLabel, assignPools: assignPools, poolsOf: poolsOf, poolRepeat: poolRepeat,
  build: build, gameIds: gameIds, standings: standings, mixPlan: mixPlan, mixGenerate: mixGenerate,
  autoOrder: autoOrder, orderKeys: orderKeys, master: master, estMin: estMin, courtsOf: courtsOf, seqOf: seqOf, evCourts: evCourts, seeds: seeds
};
