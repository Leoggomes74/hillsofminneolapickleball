// Club players (Player Master) — organizers only.
// The list is built and kept linked by the server: every team's players are
// matched to a club player by name. Here organizers review it: contact details,
// skill rating, possible duplicates to merge, and each player's history.
var PL = { q: "", edit: null, draft: null, into: "", dupOpen: false, confirm: null };
function plConfirm(title, msg, ok, fn) { PL.confirm = { title: title, msg: msg, ok: ok, fn: fn }; render(); }
function plConfirmHtml() {
  var c = PL.confirm; if (!c) return "";
  return '<div class="back2" data-pact="cno" data-back="1"><div class="sheet">' +
    '<div class="h"><b>' + esc(c.title) + '</b><button data-pact="cno">CLOSE</button></div>' +
    '<div class="msg">' + esc(c.msg) + '</div>' +
    '<div class="acts"><button class="lv" data-pact="cno">Cancel</button><button class="fn danger" data-pact="cok">' + esc(c.ok) + '</button></div></div></div>';
}

function plNorm(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function plList() { return (S.db && Array.isArray(S.db.players) ? S.db.players : []).slice().sort(function (a, b) { return a.name.localeCompare(b.name); }); }
function plById(id) { return plList().filter(function (p) { return p.id === id; })[0] || null; }

// Where each player has played: tournaments, divisions and the latest date.
function plHistory() {
  var out = {};
  (S.db.tournaments || []).forEach(function (t) {
    (t.events || []).forEach(function (e) {
      [].concat(e.teams || [], e.waitlist || []).forEach(function (r) {
        (r.pids || []).forEach(function (id) {
          if (!id) return;
          var o = out[id] || (out[id] = { tours: {}, rows: [], last: "" });
          if (!o.tours[t.id]) o.tours[t.id] = true;
          o.rows.push({ t: t.name, d: typeName(e.eventTypeId), team: r.name, date: t.date || "", wait: (e.waitlist || []).indexOf(r) >= 0 });
          if ((t.date || "") > o.last) o.last = t.date || "";
        });
      });
    });
  });
  return out;
}

// Possible duplicates: same first name where one name is shorter or uses an
// initial ("Sandra" / "Sandra H." / "Sandra Hernandez"), or names one or two
// letters apart with the same first letter ("Giorgina" / "Giogirna"). Pairs marked "not the same" stay hidden.
function plLev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  var prev = [], cur, i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function plSimilar(a, b) {
  var x = plNorm(a), y = plNorm(b);
  if (!x || !y || x === y) return !!x && x === y;
  var tx = x.split(" "), ty = y.split(" ");
  if (tx[0] === ty[0]) {
    if (tx.length === 1 || ty.length === 1) return true;
    var s1 = tx[1], s2 = ty[1];
    if ((s1.length === 1 && s2.charAt(0) === s1) || (s2.length === 1 && s1.charAt(0) === s2)) return true;
  }
  return x.charAt(0) === y.charAt(0) && Math.min(x.length, y.length) >= 5 && plLev(x, y) <= 2;
}
function plDuplicates() {
  var list = plList(), skip = {}, out = [];
  (S.db.notDup || []).forEach(function (k) { skip[k] = true; });
  for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
    var a = list[i], b = list[j];
    if (skip[[a.id, b.id].sort().join("|")]) continue;
    if (plSimilar(a.name, b.name)) out.push([a, b]);
  }
  return out;
}

// Waivers signed under a player's name (any spelling they played under), newest
// first, only those with contact details. Organizers only: the public data has
// no waiver details.
function plWaivers(p) {
  var norms = {}; norms[plNorm(p.name)] = true;
  (S.db.tournaments || []).forEach(function (t) { (t.events || []).forEach(function (e) {
    [].concat(e.teams || [], e.waitlist || []).forEach(function (r) {
      (r.players || []).forEach(function (n, i) { if ((r.pids || [])[i] === p.id) norms[plNorm(n)] = true; });
    });
  }); });
  var out = [];
  (S.db.tournaments || []).forEach(function (t) {
    (t.waivers || []).forEach(function (w) {
      if (!w || w.paper || !norms[plNorm(w.player)]) return;
      if (!(w.email || w.phone || w.ecName || w.ecPhone)) return;
      out.push({ t: t, w: w });
    });
  });
  return out.sort(function (a, b) { return (b.w.at || 0) - (a.w.at || 0); });
}
function plDay(ms) {
  if (!ms) return "";
  var d = new Date(ms);
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
}
// Players whose details equal something typed on a waiver: what an earlier
// version copied automatically (or, rarely, the same details typed by hand).
function plCopiedCount() {
  var seen = { email: {}, phone: {}, ecName: {}, ecPhone: {} }, n = 0;
  (S.db.tournaments || []).forEach(function (t) { (t.waivers || []).forEach(function (w) {
    if (w) Object.keys(seen).forEach(function (k) { if (w[k]) seen[k][String(w[k]).trim().toLowerCase()] = true; });
  }); });
  plList().forEach(function (p) {
    if (Object.keys(seen).some(function (k) { return p[k] && seen[k][String(p[k]).trim().toLowerCase()]; })) n++;
  });
  return n;
}

function plRow(p, hist) {
  var h = hist[p.id], n = h ? Object.keys(h.tours).length : 0;
  var bits = [];
  bits.push(n ? n + (n === 1 ? " tournament" : " tournaments") + (h.last ? " \u00b7 last " + fmtDate(h.last) : "") : "No tournaments yet");
  return '<button class="plrow" data-pact="edit" data-id="' + esc(p.id) + '">' +
    '<span class="plname">' + esc(p.name) + '</span>' +
    (p.review ? '<span class="chip plnew">New</span>' : p.rating ? '<span class="chip ev">' + esc(p.rating) + '</span>' : '') +
    '<span class="plmeta">' + esc(bits.join("")) + (p.email || p.phone ? ' \u00b7 contact on file' : '') + '</span></button>';
}
function fmtDate(d) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); if (!m) return d || "";
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m[2] - 1] + " " + (+m[3]) + ", " + m[1];
}
function plListHtml() {
  var q = plNorm(PL.q), hist = plHistory();
  var list = plList().filter(function (p) { return !q || plNorm(p.name + " " + (p.email || "") + " " + (p.phone || "")).indexOf(q) >= 0; });
  if (!list.length) return '<div class="empty small">' + (q ? 'No player matches \u201c' + esc(PL.q.trim()) + '\u201d.' : 'No players yet. They are added automatically when people register or are put on a team.') + '</div>';
  return list.map(function (p) { return plRow(p, hist); }).join("");
}

function viewPlayers() {
  return (PL.edit ? viewPlayerEdit() : viewPlayerList()) + plConfirmHtml();
}
function viewPlayerList() {
  var list = plList(), dups = plDuplicates();
  var h = masthead("Club players", esc(DC.name || "Club") + " \u00b7 organizers only", true);
  h += '<div class="fnote top">Everyone who has played or registered in this club. Players are added automatically when they register or are put on a team; names are matched ignoring capitals and accents. Contact details and ratings are seen only by organizers.</div>';
  if (dups.length) {
    h += '<div class="pldups"><button class="pldhead" data-pact="dups">' + dups.length + ' possible duplicate' + (dups.length === 1 ? '' : 's') + ' to review <span>' + (PL.dupOpen ? '\u25b4' : '\u25be') + '</span></button>';
    if (PL.dupOpen) {
      h += '<div class="fnote">Merging keeps one name everywhere: teams, waitlists, waivers and past results. Contact details from both are kept.</div>';
      dups.slice(0, 25).forEach(function (d) {
        h += '<div class="pldup"><div class="pldnames"><b>' + esc(d[0].name) + '</b> <span>and</span> <b>' + esc(d[1].name) + '</b></div>' +
          '<div class="pldacts"><button class="tbtn go" data-pact="keep" data-id="' + esc(d[1].id) + '" data-into="' + esc(d[0].id) + '">Keep \u201c' + esc(d[0].name) + '\u201d</button>' +
          '<button class="tbtn go" data-pact="keep" data-id="' + esc(d[0].id) + '" data-into="' + esc(d[1].id) + '">Keep \u201c' + esc(d[1].name) + '\u201d</button>' +
          '<button class="tbtn" data-pact="notdup" data-id="' + esc(d[0].id) + '" data-into="' + esc(d[1].id) + '">Not the same</button></div></div>';
      });
      if (dups.length > 25) h += '<div class="empty small">' + (dups.length - 25) + ' more after these.</div>';
    }
    h += '</div>';
  }
  h += plReviewHtml() + plJoinBox() + psSettingBox();
  var copied = plCopiedCount();
  if (copied) h += '<div class="plclean"><b>' + copied + ' player' + (copied === 1 ? ' has' : 's have') + ' contact details copied from waivers.</b> ' +
    'An earlier version copied them automatically, and a waiver can carry someone else\u2019s details. Clear them, then fill in what\u2019s right from each player\u2019s page, where their waivers are listed.' +
    '<button class="tbtn" data-pact="clearcopies">Clear copied details</button></div>';
  h += '<button class="cta" data-pact="new">+ Add player</button>';
  h += '<div class="fsec orgsearch"><label for="plq">Find a player</label><input type="search" id="plq" data-plq="1" autocomplete="off" placeholder="Name, email or phone" value="' + esc(PL.q) + '"></div>';
  h += '<div class="lbl">' + list.length + ' player' + (list.length === 1 ? '' : 's') + '</div><div id="pllist">' + plListHtml() + '</div><div class="pad"></div>';
  return h;
}

function plReviewNote(p) {
  var r = p.review || {}, when = r.at ? ' on ' + esc(plDay(r.at)) : '';
  if (r.join && r.pending && Object.keys(r.pending).length) {
    var lab = { email: 'Email', phone: 'Phone', ecName: 'Emergency contact', ecPhone: 'Emergency phone', rating: 'Skill rating', duprId: 'DUPR ID' };
    return '<div class="plclean"><b>Sent new details with the join link' + when + '.</b> Someone using this name joined with a confirmed email. Check they\u2019re right before using them:' +
      '<dl class="pljoin">' + Object.keys(lab).filter(function (k) { return r.pending[k]; }).map(function (k) { return '<dt>' + lab[k] + '</dt><dd>' + esc(r.pending[k]) + '</dd>'; }).join('') + '</dl>' +
      '<button class="tbtn go" data-pact="usejoin">Use these details</button> <button class="tbtn" data-pact="rvok" data-id="' + esc(p.id) + '">Dismiss</button></div>';
  }
  if (r.join) return '<div class="plclean"><b>Joined with the club link' + when + '.</b> The details below are what they typed, with a confirmed email. Fix anything if needed and tap Save to keep them, or delete them.</div>';
  return '<div class="plclean"><b>New from an inter-club tournament.</b> Added when they registered for ' + esc(r.tour || 'an inter-club tournament') +
    (r.from ? ' (' + esc(r.from) + ')' : '') + when + '. Fix the name if needed and tap Save to keep them, merge them into an existing player below, or delete them.</div>';
}
// The club's join link: organizers share it so players add themselves.
function jnLink() { return location.origin + "/" + encodeURIComponent(DC.org || "") + "?join"; }
function plJoinBox() {
  if (!DC.org || DC.inter) return '';
  return '<div class="pljoinbox"><b>Join link</b><span>Send it to your players: they add themselves with their name and contact details, confirmed by a code sent to their email. New players appear here to review.</span>' +
    '<code>' + esc(jnLink()) + '</code><div class="pldacts"><button class="tbtn go" data-pact="joinshare">Share link</button><button class="tbtn" data-pact="joincopy">Copy</button></div></div>';
}
// Players added by inter-club registrations (guests who picked this club).
function plReviewHtml() {
  var rv = plList().filter(function (p) { return p.review; });
  if (!rv.length) return '';
  var h = '<div class="plreview"><div class="plrvhead"><b>' + rv.length + ' player' + (rv.length === 1 ? '' : 's') + ' to review</b>' +
    (rv.length > 1 ? '<button class="tbtn go" data-pact="rvall">Keep all</button>' : '') + '</div>' +
    '<div class="fnote">Added by players themselves: with the club\u2019s join link, or by registering for an inter-club tournament as ' + esc(DC.name || 'this club') + ' players. ' +
    'Keep each one, fix the spelling (or merge with an existing player) from their page, or delete them.</div>';
  rv.forEach(function (p) {
    var r = p.review || {}, pend = r.pending && Object.keys(r.pending).length;
    var src = r.join ? (pend ? 'Already on the list \u2014 sent new contact details with the join link' : 'Joined with the club link') : [r.tour, r.from].filter(Boolean).join(' \u00b7 ');
    h += '<div class="plrv"><div class="plrvn"><b>' + esc(p.name) + '</b><span>' + esc(src) + (r.at ? ' \u00b7 ' + esc(plDay(r.at)) : '') + '</span></div>' +
      '<div class="pldacts">' + (pend
        ? '<button class="tbtn go" data-pact="edit" data-id="' + esc(p.id) + '">Review details</button><button class="tbtn" data-pact="rvok" data-id="' + esc(p.id) + '">Dismiss</button>'
        : '<button class="tbtn go" data-pact="rvok" data-id="' + esc(p.id) + '">Keep</button>' +
          '<button class="tbtn" data-pact="edit" data-id="' + esc(p.id) + '">Fix or merge</button>' +
          '<button class="tbtn danger" data-pact="rvdel" data-id="' + esc(p.id) + '">Delete</button>') + '</div></div>';
  });
  return h + '</div>';
}
function plField(key, label, type, extra) {
  var v = PL.draft[key] || "";
  return '<div class="fsec"><label for="pf' + key + '">' + label + '</label><input type="' + (type || "text") + '" id="pf' + key + '" data-pf="' + key + '" value="' + esc(v) + '"' + (extra || "") + '></div>';
}
function viewPlayerEdit() {
  var isNew = PL.edit === "new", p = isNew ? null : plById(PL.edit);
  if (!isNew && !p) { PL.edit = null; return viewPlayerList(); }
  var h = masthead(isNew ? "New player" : esc(p.name), "Club players \u00b7 organizers only", true);
  h += '<button class="tbtn" style="margin:12px 16px 0" data-pact="list">\u2039 All players</button>';
  if (p && p.review) h += plReviewNote(p);
  if (p) h += '<button class="fbtn wide pscta" data-pcact="open" data-id="' + esc(p.id) + '">\ud83d\udcca Score card \u2014 stats from every tournament</button>';
  h += '<div class="admform">' +
    plField("name", "Name", "text", ' maxlength="40" autocomplete="off"') +
    '<div class="fsec two"><div><label for="pfemail">Email</label><input type="email" id="pfemail" data-pf="email" value="' + esc(PL.draft.email || "") + '" maxlength="80" autocomplete="off"></div>' +
    '<div><label for="pfphone">Phone</label><input type="tel" id="pfphone" data-pf="phone" value="' + esc(PL.draft.phone || "") + '" maxlength="30" autocomplete="off"></div></div>' +
    '<div class="fsec two"><div><label for="pfecName">Emergency contact</label><input type="text" id="pfecName" data-pf="ecName" value="' + esc(PL.draft.ecName || "") + '" maxlength="60" autocomplete="off"></div>' +
    '<div><label for="pfecPhone">Emergency phone</label><input type="tel" id="pfecPhone" data-pf="ecPhone" value="' + esc(PL.draft.ecPhone || "") + '" maxlength="30" autocomplete="off"></div></div>' +
    '<div class="fsec"><label for="pfrating">Skill rating</label><input type="text" id="pfrating" data-pf="rating" inputmode="decimal" value="' + esc(PL.draft.rating || "") + '" maxlength="5" placeholder="e.g. 3.5" style="max-width:140px">' +
    '<div class="fnote">From 1.0 to 8.0. Optional.</div></div>' +
    '<div class="fsec"><label for="pfdupr">DUPR ID</label><input type="text" id="pfdupr" data-pf="duprId" value="' + esc(PL.draft.duprId || "") + '" maxlength="12" placeholder="e.g. 4KXQ7N" autocapitalize="characters" autocomplete="off" style="max-width:180px">' +
    '<div class="fnote">Optional. Goes into the DUPR results file, so results reach this player\u2019s DUPR rating.</div></div>' +
    (isNew ? '' : '<div class="fnote">Renaming changes the name everywhere: teams, waitlists, waivers and past results. Nothing here is filled in automatically; the details people typed on their waivers are listed below.</div>') +
    '<div class="facts"><button class="fbtn ghost" type="button" data-pact="list">Cancel</button><button class="fbtn" type="button" data-pact="save">' + (isNew ? 'Add player' : 'Save') + '</button></div></div>';
  if (isNew) return h + '<div class="pad"></div>';

  var wvs = plWaivers(p);
  h += '<div class="lbl rule">From waivers</div>';
  if (!wvs.length) h += '<div class="empty small">No signed waiver with contact details under this name.</div>';
  else {
    h += '<div class="fnote">What was typed when signing, newest first. Check it is really this player\u2019s, then tap <b>Use these</b> and <b>Save</b>.</div><div class="plwv">';
    wvs.forEach(function (x, i) {
      var w = x.w;
      h += '<div class="plwvrow' + (i === 0 ? ' latest' : '') + '">' +
        '<div class="plwvhead"><b>' + esc(x.t.name) + '</b>' + (i === 0 ? '<span class="chip ev">Latest</span>' : '') + '</div>' +
        '<div class="plwvmeta">Signed ' + esc(plDay(w.at)) + (w.player !== p.name ? ' as \u201c' + esc(w.player) + '\u201d' : '') +
          (w.verified === "email" ? ' \u00b7 email confirmed' : w.verified === "desk" ? ' \u00b7 at the desk' : '') + '</div>' +
        (w.flag ? '<div class="fnote bad">Same ' + esc(w.flag.join(' and ')) + ' as ' + esc((w.flagWith || []).join(', ')) + ' \u2014 check before using.</div>' : '') +
        '<dl>' + (w.email ? '<dt>Email</dt><dd>' + esc(w.email) + '</dd>' : '') + (w.phone ? '<dt>Phone</dt><dd>' + esc(w.phone) + '</dd>' : '') +
        (w.ecName || w.ecPhone ? '<dt>Emergency</dt><dd>' + esc([w.ecName, w.ecPhone].filter(Boolean).join(" \u00b7 ")) + '</dd>' : '') + '</dl>' +
        '<button class="tbtn' + (i === 0 ? ' go' : '') + '" data-pact="usewv" data-t="' + esc(x.t.id) + '" data-at="' + esc(String(w.at || "")) + '">Use these</button></div>';
    });
    h += '</div>';
  }

  var hist = plHistory()[p.id];
  h += '<div class="lbl rule">Played</div>';
  if (!hist) h += '<div class="empty small">Not on any team yet.</div>';
  else h += '<div class="plhist">' + hist.rows.slice().sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); }).map(function (r) {
    return '<div><b>' + esc(r.t) + '</b><span>' + esc(r.d) + ' \u00b7 ' + esc(r.team) + (r.wait ? ' \u00b7 waitlist' : '') + (r.date ? ' \u00b7 ' + esc(fmtDate(r.date)) : '') + '</span></div>';
  }).join("") + '</div>';

  var others = plList().filter(function (x) { return x.id !== p.id; });
  h += '<div class="lbl rule">Same person as someone else?</div>' +
    '<div class="admform"><div class="fsec"><label for="plinto">Merge into</label><select id="plinto" data-plinto="1"><option value="">\u2014 Choose the player to keep \u2014</option>' +
    others.map(function (x) { return '<option value="' + esc(x.id) + '"' + (PL.into === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join("") + '</select>' +
    '<div class="fnote">\u201c' + esc(p.name) + '\u201d disappears and everything they played moves to the player you choose.</div></div>' +
    '<button class="fbtn ghost wide" type="button" data-pact="merge">Merge</button></div>';
  h += '<div class="lbl rule">Remove</div><div class="admform">' +
    (hist ? '<div class="fnote">Players who are on a team can\u2019t be deleted. Merge them into another player instead.</div>'
      : '<button class="fbtn ghost wide danger" type="button" data-pact="delete">Delete player</button>') + '</div>';
  return h + '<div class="pad"></div>';
}

function plOpen(id) {
  PL.edit = id; PL.into = "";
  var p = id && id !== "new" ? plById(id) : null;
  PL.draft = p ? { name: p.name, email: p.email || "", phone: p.phone || "", ecName: p.ecName || "", ecPhone: p.ecPhone || "", rating: p.rating || "", duprId: p.duprId || "" } : { name: "", email: "", phone: "", ecName: "", ecPhone: "", rating: "", duprId: "" };
  window.scrollTo(0, 0); render();
}
function plSaveCheck(d) {
  if (!String(d.name || "").trim()) return "Give the player a name.";
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return "Check the email address.";
  if (d.rating && !/^(?:[1-7](?:\.\d{1,3})?|8(?:\.0{1,3})?)$/.test(d.rating.trim())) return "Rating must be a number from 1.0 to 8.0.";
  return "";
}

document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("[data-pact]"); if (!b || b.disabled) return;
  var a = b.getAttribute("data-pact"), id = b.getAttribute("data-id"), into = b.getAttribute("data-into");
  if (a === "cno") { if (b.hasAttribute("data-back") && e.target !== b) return; PL.confirm = null; return render(); }
  if (a === "cok") { var fn = PL.confirm && PL.confirm.fn; PL.confirm = null; render(); if (fn) fn(); return; }
  if (a === "open") return needPin(function () { PL.edit = null; PL.q = ""; S.screen = "players"; S.tourId = null; window.scrollTo(0, 0); render(); });
  if (a === "list") { PL.edit = null; window.scrollTo(0, 0); return render(); }
  if (a === "dups") { PL.dupOpen = !PL.dupOpen; return render(); }
  if (a === "new") return plOpen("new");
  if (a === "edit") return plOpen(id);
  if (a === "save") {
    var d = PL.draft, bad = plSaveCheck(d); if (bad) { toast(bad, 2600); return; }
    var body = { action: PL.edit === "new" ? "playerAdd" : "playerUpdate", id: PL.edit === "new" ? "" : PL.edit };
    ["name", "email", "phone", "ecName", "ecPhone", "rating", "duprId"].forEach(function (k) { body[k] = String(d[k] || "").trim(); });
    return needPin(function () { post(body, PL.edit === "new" ? "Player added" : "Saved").then(function (r) { if (r) { PL.edit = null; render(); } }); });
  }
  if (a === "keep" || a === "merge") {
    var from = a === "merge" ? PL.edit : id, to = a === "merge" ? PL.into : into;
    if (!to) { toast("Choose the player to keep.", 2400); return; }
    var fp = plById(from), tp = plById(to); if (!fp || !tp) return;
    return plConfirm("Merge \u201c" + fp.name + "\u201d into \u201c" + tp.name + "\u201d?", "Everything \u201c" + fp.name + "\u201d played moves to \u201c" + tp.name + "\u201d, and \u201c" + fp.name + "\u201d is removed. This can\u2019t be undone.", "Merge", function () {
      needPin(function () { post({ action: "playerMerge", id: from, into: to }, "Merged into " + tp.name).then(function (r) { if (r && a === "merge") { PL.edit = null; render(); } }); });
    });
  }
  if (a === "usewv") {
    var pp = plById(PL.edit); if (!pp || !PL.draft) return;
    var hitw = plWaivers(pp).filter(function (x) { return x.t.id === b.getAttribute("data-t") && String(x.w.at || "") === b.getAttribute("data-at"); })[0];
    if (!hitw) return;
    ["email", "phone", "ecName", "ecPhone"].forEach(function (k) { if (hitw.w[k]) PL.draft[k] = hitw.w[k]; });
    window.scrollTo(0, 0); render(); toast("Filled in from the waiver \u2014 tap Save to keep it", 2600); return;
  }
  if (a === "clearcopies") {
    var cc = plCopiedCount();
    return plConfirm("Clear copied details?", "Email, phone and emergency contact are removed from " + cc + " player" + (cc === 1 ? "" : "s") + " wherever they match something typed on a waiver. Waiver records are not changed, and each player\u2019s waivers stay listed on their page.", "Clear", function () {
      needPin(function () { post({ action: "playerClearWaiverCopies" }).then(function (r) { if (r && r.cleared) toast("Cleared details from " + r.cleared.players + " player" + (r.cleared.players === 1 ? "" : "s"), 2600); }); });
    });
  }
  if (a === "usejoin") {
    var jp = plById(PL.edit); if (!jp || !PL.draft || !jp.review || !jp.review.pending) return;
    Object.keys(jp.review.pending).forEach(function (k) { PL.draft[k] = jp.review.pending[k]; });
    window.scrollTo(0, 0); render(); toast("Filled in \u2014 tap Save to keep them", 2600); return;
  }
  if (a === "joincopy" || a === "joinshare") {
    var url = jnLink();
    if (a === "joinshare" && navigator.share) { navigator.share({ title: "Join " + (DC.name || "the club"), url: url }).catch(function () {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast("Join link copied"); }, function () { toast(url, 4000); });
    else toast(url, 4000);
    return;
  }
  if (a === "rvok" || a === "rvall") {
    return needPin(function () { post(a === "rvall" ? { action: "playerReviewOk", all: true } : { action: "playerReviewOk", ids: [id] }, a === "rvall" ? "All kept" : "Kept"); });
  }
  if (a === "rvdel") {
    var rp = plById(id); if (!rp) return;
    return plConfirm("Delete \u201c" + rp.name + "\u201d?", "They are removed from this club\u2019s player list. Their inter-club registration is not changed.", "Delete", function () {
      needPin(function () { post({ action: "playerDelete", id: rp.id }, "Player deleted"); });
    });
  }
  if (a === "notdup") return needPin(function () { post({ action: "playerNotDup", id: id, into: into }, "Marked as different players"); });
  if (a === "delete") {
    var dp = plById(PL.edit); if (!dp) return;
    return plConfirm("Delete \u201c" + dp.name + "\u201d?", "They are removed from the club\u2019s player list.", "Delete", function () {
      needPin(function () { post({ action: "playerDelete", id: dp.id }, "Player deleted").then(function (r) { if (r) { PL.edit = null; render(); } }); });
    });
  }
});
document.addEventListener("input", function (e) {
  var t = e.target; if (!t || !t.getAttribute) return;
  if (t.hasAttribute("data-plq")) { PL.q = t.value; var box = document.getElementById("pllist"); if (box) box.innerHTML = plListHtml(); return; }
  var k = t.getAttribute("data-pf"); if (k && PL.draft) PL.draft[k] = t.value;
});
document.addEventListener("change", function (e) {
  var t = e.target; if (t && t.hasAttribute && t.hasAttribute("data-plinto")) PL.into = t.value;
});

// Name suggestions: every box where a player's name is typed offers the club's
// players (names only). Picking one keeps the spelling consistent.
var PL_INPUTS = '[data-reg="p1"],[data-reg="p2"],[data-wl="p1"],[data-wl="p2"],[data-tform="p1"],[data-tform="p2"],[data-team$=":p:0"],[data-team$=":p:1"]';
function plSuggest(root) {
  if (typeof icOn === "function" && icOn()) return icSuggest(root);
  if (!DC.org || !S.db || !Array.isArray(S.db.players) || !S.db.players.length) return;
  var inputs = root.querySelectorAll(PL_INPUTS); if (!inputs.length) return;
  var dl = document.getElementById("dcplayers");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "dcplayers"; document.body.appendChild(dl); }
  var sig = S.db.players.length + ":" + (S.db.players[0] || {}).id;
  if (dl.getAttribute("data-sig") !== sig) {
    dl.innerHTML = plList().map(function (p) { return '<option value="' + esc(p.name) + '"></option>'; }).join("");
    dl.setAttribute("data-sig", sig);
  }
  for (var i = 0; i < inputs.length; i++) { inputs[i].setAttribute("list", "dcplayers"); inputs[i].setAttribute("autocomplete", "off"); }
}

// ---- join the club: the page a player opens from the join link --------------------
function jnBlank() { return { name: "", email: "", phone: "", ecName: "", ecPhone: "", rating: "", consent: false, code: "", codeSent: "", done: null }; }
function jnCodeBox(f) {
  var em = String(f.email || "").trim().toLowerCase(), sent = f.codeSent && f.codeSent === em;
  var h = '<div class="fsec"><label>Confirm your email</label>';
  if (!sent) return h + '<button type="button" class="fbtn ghost wide"' + (S.jnBusy ? ' disabled' : '') + ' data-act="jncode">' + (S.jnBusy ? 'Sending\u2026' : 'Email me a 6-digit code') + '</button>' +
    '<div class="fnote">We email a code to the address above to make sure it\u2019s yours.</div></div>';
  return h + '<input type="text" class="wvcodein" data-jn="code" value="' + esc(f.code) + '" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code">' +
    '<div class="fnote">Code sent to <b>' + esc(em) + '</b>. It expires in 15 minutes. Not there? Check spam, or <button type="button" class="linkbtn" data-act="jncode">send a new code</button>.</div></div>';
}
function viewJoin() {
  var f = S.join || (S.join = jnBlank());
  var h = masthead("Join " + esc(DC.name || "the club"), "Club player list", false);
  if (!DC.org || DC.inter) return h + '<div class="empty">This club doesn\u2019t take player sign-ups. Ask your club\u2019s organizers for the right link.</div>';
  if (f.done) {
    return h + '<div class="regbox"><div class="regh">\u2713 You\u2019re on the list</div><div class="regsub">' + esc(f.done.name) + '</div>' +
      '<div class="fnote">' + (f.done.existing ? 'You were already on the club\u2019s list, so the organizers will check your new details before using them.' : 'The organizers may check your details. You can now register for the club\u2019s tournaments.') + '</div>' +
      '<button class="fbtn wide" data-act="jnhome">See the club\u2019s tournaments</button></div><div class="pad"></div>';
  }
  var fld = function (k, label, type, extra) { return '<div><label>' + label + '</label><input type="' + type + '" data-jn="' + k + '" value="' + esc(f[k]) + '"' + (extra || '') + '></div>'; };
  h += '<div class="fnote top">Add yourself to ' + esc(DC.name || 'the club') + '\u2019s player list once, and you\u2019re ready for its tournaments. Your contact details are seen only by the club\u2019s organizers.</div>';
  h += '<div class="regbox"><div class="regh">Your details</div><div class="regsub">Takes about a minute</div>' +
    '<div class="fsec"><label>Full name</label><input type="text" data-jn="name" value="' + esc(f.name) + '" maxlength="40" autocomplete="name" placeholder="First and last name"></div>' +
    '<div class="fsec two" style="grid-template-columns:1fr 1fr">' + fld("email", "Email", "email", ' maxlength="80" autocomplete="email" placeholder="name@example.com"') + fld("phone", "Phone", "tel", ' maxlength="30" autocomplete="tel" placeholder="(555) 555-0123"') + '</div>' +
    '<div class="fsec two" style="grid-template-columns:1fr 1fr">' + fld("ecName", "Emergency contact", "text", ' maxlength="60" placeholder="Name (optional)"') + fld("ecPhone", "Emergency phone", "tel", ' maxlength="30" placeholder="Optional"') + '</div>' +
    '<div class="fsec"><label>Skill rating</label><input type="text" data-jn="rating" value="' + esc(f.rating) + '" inputmode="decimal" maxlength="5" placeholder="e.g. 3.5 (optional)" style="max-width:180px"></div>' +
    '<div data-jncodebox>' + jnCodeBox(f) + '</div>' +
    '<div class="fsec"><button type="button" class="wvagree' + (f.consent ? ' on' : '') + '" data-act="jnconsent"><span>' + (f.consent ? '\u2713' : '') + '</span>' +
    'I agree that ' + esc(DC.name || 'the club') + '\u2019s organizers keep these details to run club events and contact me about them.</button></div>' +
    '<button class="fbtn wide"' + (S.jnBusy ? ' disabled' : '') + ' data-act="jnsave">' + (S.jnBusy ? 'Saving\u2026' : 'Join ' + esc(DC.name || 'the club')) + '</button>' +
    '<div class="fnote">Already played here? Join anyway with the same name: the organizers will check your details.</div></div>';
  return h + '<div class="pad"></div>';
}
document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("[data-act]"); if (!b) return;
  var act = b.getAttribute("data-act"); if (!/^jn/.test(act) || !S.join) return;
  var f = S.join, trim = function (x) { return String(x || "").trim(); };
  if (act === "jnconsent") { f.consent = !f.consent; return render(); }
  if (act === "jnhome") { S.join = null; S.screen = "home"; history.replaceState(null, "", location.pathname); window.scrollTo(0, 0); return render(); }
  var nameOk = trim(f.name).split(/\s+/).length >= 2, mailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trim(f.email));
  if (act === "jncode") {
    if (S.jnBusy) return;
    var ce = !nameOk ? "Type your first and last name" : !mailOk ? "Type a valid email first" : "";
    if (ce) { toast(ce, 2400); return; }
    S.jnBusy = true; render();
    return wvApi({ action: "joinCode", name: trim(f.name), email: trim(f.email) }).then(function (r) {
      S.jnBusy = false;
      if (r.status === 200) { f.codeSent = trim(f.email).toLowerCase(); f.code = ""; toast("Code sent \u2014 check your email", 2600); }
      else toast(wvCap(r.j.error || "Couldn't send the code"), 3200);
      render();
    });
  }
  if (act === "jnsave") {
    if (S.jnBusy) return;
    var err = !nameOk ? "Type your first and last name" : !mailOk ? "A valid email is needed" : !trim(f.phone) ? "Phone number needed" :
      (f.rating && !/^(?:[1-7](?:\.\d{1,3})?|8(?:\.0{1,3})?)$/.test(trim(f.rating))) ? "Rating must be a number from 1.0 to 8.0" :
      f.codeSent !== trim(f.email).toLowerCase() ? "Tap \u201cEmail me a code\u201d first" : !/^\d{6}$/.test(trim(f.code)) ? "Enter the 6-digit code from your email" :
      !f.consent ? "Tick the box to agree" : "";
    if (err) { toast(err, 2600); return; }
    S.jnBusy = true; render();
    return wvApi({ action: "joinClub", name: trim(f.name), email: trim(f.email), phone: trim(f.phone), ecName: trim(f.ecName), ecPhone: trim(f.ecPhone), rating: trim(f.rating), code: trim(f.code), consent: true })
      .then(function (r) {
        S.jnBusy = false;
        if (r.status === 200) { f.done = { name: trim(f.name), existing: !!r.j.existing }; S.toast = ""; window.scrollTo(0, 0); }
        else toast(wvCap(r.j.error || "Not saved \u2014 try again"), 3400);
        render();
      });
  }
});
document.addEventListener("input", function (e) {
  var el = e.target; if (!el || !el.getAttribute || !S.join) return;
  var k = el.getAttribute("data-jn"); if (!k) return;
  S.join[k] = el.value;
  if (k === "email") { var box = document.querySelector("[data-jncodebox]"); if (box) box.innerHTML = jnCodeBox(S.join); }
});
