// All rendering. Reads S (app-state.js) and TModel (app-core.js).
// Escapes text for HTML text AND attribute values (quotes included), so a
// name like `" autofocus onfocus=…` stays text inside value="…" or data-val="…".
function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
function L(i) { return TModel.POOL_LETTERS[i]; }
function when(t) {
  if (!t || !t.date) return "Date to be set";
  var d = new Date(t.date + "T" + (t.time || "00:00"));
  if (isNaN(d)) return t.date;
  var s = d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  var tm = function (x) { return x.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
  s = t.time ? s + " · " + tm(d) : s;
  if (t.endDate || t.endTime) {
    var ed = t.endDate || t.date, e = new Date(ed + "T" + (t.endTime || "00:00"));
    if (!isNaN(e)) s += ed === t.date ? (t.endTime ? " – " + tm(e) : "")
      : " – " + e.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + (t.endTime ? " · " + tm(e) : "");
  }
  return s;
}
function fullAddress(t) {
  var sz = [t.state, t.zip].filter(Boolean).join(" ");
  return [t.address, t.city, sz].filter(Boolean).join(", ");
}
function contactHtml(t) {
  var p = [], fa = fullAddress(t);
  if (fa) p.push('<a href="https://maps.google.com/?q=' + encodeURIComponent(fa) + '" target="_blank" rel="noopener">' + esc(fa) + '</a>');
  if (t.phone) p.push('<a href="tel:' + esc(String(t.phone).replace(/[^+\d]/g, "")) + '">' + esc(t.phone) + '</a>');
  if (t.email) p.push('<a href="mailto:' + esc(t.email) + '">' + esc(t.email) + '</a>');
  return p.join('<br>');
}
function shortWhen(e) {
  if (!e || !e.date) return "TBD";
  var d = new Date(e.date + "T" + (e.time || "00:00"));
  if (isNaN(d)) return e.date;
  var to = e.endDate && e.endDate > e.date ? new Date(e.endDate + "T00:00") : null;
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + (to && !isNaN(to) ? " \u2013 " + to.toLocaleDateString([], { month: "short", day: "numeric" }) : "") +
    (e.time ? " · " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
}
function players(list) { return (list || []).filter(Boolean).join(" & "); }

function syncChip() {
  if (!CLOUD || S.sync === "live") return "";
  var cls = S.sync === "offline" ? " off" : (S.sync === "live" ? "" : " wait");
  var label = S.sync === "offline" ? "Retry" : (S.sync === "live" ? "Live" : "Sync");
  return '<button class="syncchip' + cls + '" data-act="refresh"><i></i><span>' + label + '</span></button>';
}

function masthead(title, sub, back, extra) {
  return '<div class="hd">' +
    (back ? '<button class="back" data-act="' + (S.retScreen && (S.screen === "types" || S.screen === "dirs" || S.screen === "themes") ? 'backform' : 'home') + '">‹</button>' : '') +
    '<div class="hdmain"><h1>' + title + '</h1><div class="sub">' + sub + '</div></div>' +
    '<div class="tools">' + (extra || '') + syncChip() + '</div></div>';
}

// ---- home ------------------------------------------------------------------
function viewHome() {
  var menuHtml = '';
  var live = tours(), archived = (S.db.tournaments || []).filter(function (t) { return t.archived; })
    .sort(function (x, y) { var kx = (x.date || "") + (x.time || ""), ky = (y.date || "") + (y.time || ""); return ky < kx ? -1 : ky > kx ? 1 : (y.createdAt || 0) - (x.createdAt || 0); });
  // A club's home: organizers can always sign in from the top bar, without scrolling.
  var signTop = DC.org && !(S.unlocked && !S.scorer) ? '<button class="hdsign" data-dc="signin" aria-label="Organizer sign in">\ud83d\udd11 Organizer</button>' : '';
  var h = masthead(DC.org && DC.name ? esc(DC.name) : "Pickleball<br>Tournaments", dcHomeSub(), false, signTop);
  // A club's home shows organizer tools only once an organizer has signed in; players
  // see their own buttons and the tournaments, with Organizer sign in below the list.
  // (The original single-club site keeps its old layout.)
  var orgView = !DC.org || (S.unlocked && !S.scorer);
  if (orgView) h += '<button class="cta" data-act="new">+ Create tournament</button>';
  if (DC.org && orgView) h += '<button class="cta ghost" data-pact="open">Club players</button><button class="cta ghost" data-act="wvclub">Club waiver</button>';
  if (DC.org && !DC.inter && (psCardsOn() || psOrganizer()) && psPlayed().length) h += '<button class="cta ghost" data-pcact="find">\ud83d\udcca Player stats</button>';
  h += '<button class="cta ghost" data-act="openhelp">❓ How to use this app</button>';
  if (!live.length) {
    h += S.sync === "loading" && DC.org ? '<div class="empty">Loading tournaments\u2026</div>'
      : orgView ? '<div class="empty">No tournaments yet. Create one, add its event types, and every schedule, pool and bracket builds itself.</div>'
      : '<div class="empty">No tournaments yet \u2014 check back soon.</div>';
  }
  h += '<div class="tlist">';
  live.forEach(function (t) {
    var evs = evsOf(t), done = 0, sched = 0, entries = 0, anyLive = false;
    evs.forEach(function (e) {
      var v = TModel.build(e);
      done += v.done.length; sched += v.scheduled; entries += (e.teams || []).length;
      if (v.live.length) anyLive = true;
    });
    var status = t.locked ? "Locked" : (done === 0 ? "Not started" : (done >= sched ? "Complete" : "In progress"));
    var regOn = !t.locked && t.regActive !== false && evs.some(function (e) { return e.regOpen !== false; });
    h += '<div class="tcard">' +
      '<button class="tmain" data-act="open" data-val="' + t.id + '">' +
        '<div class="trow"><div class="tname">' + esc(t.name) + '</div>' +
        (S.db.defaultId === t.id ? '<span class="pill">Default</span>' : '') +
        (anyLive ? '<span class="pill live">Live</span>' : '') + '</div>' +
        '<div class="tmeta">' + esc(when(t)) + '</div>' +
        '<div class="chips">' + (evs.length ? evs.map(function (e) {
          return '<span class="chip">' + esc(typeName(e.eventTypeId)) + '</span>';
        }).join('') : '<span class="chip">No events yet</span>') + '</div>' +
        '<div class="tmeta">' + evs.length + ' event' + (evs.length === 1 ? '' : 's') + ' · ' + entries + ' entries</div>' +
        '<div class="tfoot"><span class="tstat' + (status === "In progress" ? " on" : "") + '">' + status + '</span>' +
        '<span class="tprog">' + done + ' / ' + sched + ' matches</span></div>' +
      '</button>' +
      (regOn ? '<div class="regrow">' + evs.filter(function (x) {
        return x.regOpen !== false;
      }).map(function (x) {
        var nn = (x.teams || []).length, ff = x.maxTeams && nn >= x.maxTeams;
        return '<button class="regcta' + (ff ? ' wait' : '') + '" data-act="openreg" data-val="' + t.id + '|' + x.id + '">' +
          '<span>' + (ff ? 'Waitlist' : 'Register') + ' \u00b7 ' + esc(typeName(x.eventTypeId)) + '</span><i>' +
          (ff ? 'full \u00b7 ' + ((x.waitlist || []).length) + ' waiting' : (x.maxTeams ? (x.maxTeams - nn) + ' left' : nn + ' in')) + ' \u2192</i></button>';
      }).join('') + '</div>' : '') +
      '<button class="tmenu" data-act="menu" data-val="' + t.id + '">⋯</button>' +
      (S.menu === t.id ? (menuHtml = menu(t), '') : '') +
    '</div>';
  });
  // Archived tournaments stay folded away until asked for, so the page stays short.
  if (archived.length) {
    h += '</div><button type="button" class="archtoggle" data-act="archtoggle" aria-expanded="' + (S.archOpen ? 'true' : 'false') + '">' +
      '<span>Archived tournaments</span><b>' + archived.length + ' ' + (S.archOpen ? '\u25b4' : '\u25be') + '</b></button><div class="tlist">';
    if (S.archOpen) archived.forEach(function (t) {
      h += '<div class="tcard arch"><button class="tmain" data-act="open" data-val="' + t.id + '">' +
        '<div class="tname">' + esc(t.name) + '</div><div class="tmeta">' + esc(when(t)) + '</div></button>' +
        '<button class="tmenu" data-act="menu" data-val="' + t.id + '">⋯</button>' +
        (S.menu === t.id ? (menuHtml = menu(t), '') : '') + '</div>';
    });
  }
  h += '</div>';
  // Organizers sign in below the tournaments, and sign out here when done.
  if (DC.org && !orgView) h += '<button class="cta ghost orgsignin" data-dc="signin">\ud83d\udd11 Organizer sign in</button>';
  if (DC.org && orgView) h += '<button type="button" class="linkbtn cmtsignin" data-dc="signout">Organizer: sign out</button>';
  if (DC.org) h += '<a class="dcfoot" href="/?clubs">All clubs on <b>DinkCup</b> \u203a</a>';
  // The ⋯ menu is drawn after the lists, not inside a card: archived cards are
  // faded, and a menu inside one was faded too and covered by the cards after it.
  h += menuHtml;
  h += '<div class="pad"></div>';
  return h;
}

function menu(t) {
  var items = [];
  items.push(['edit', 'Edit setup & events']);
  items.push(['divlist', 'Teams & players by division']);
  if (waiverOn(t)) items.push(['wvrecords', 'Waiver records']);
  items.push(['checkin', 'Check-in']);
  items.push(['tvmode', 'TV display']);
  items.push(['dupr', 'DUPR results file']);
  items.push(['invite', 'Invitation image']);
  items.push(['duplicate', 'Duplicate']);
  if (S.db.defaultId !== t.id) items.push(['default', 'Open by default']);
  items.push([t.locked ? 'unlock' : 'lock', t.locked ? 'Unlock scoring' : 'Lock scoring']);
  items.push([t.archived ? 'restore' : 'archive', t.archived ? 'Restore' : 'Archive']);
  items.push(['confirmdelete', 'Delete permanently', 'danger']);
  return '<div class="menuwrap" data-act="closemenu" data-back="1"><div class="menusheet">' +
    items.map(function (i) {
      return '<button class="mi' + (i[2] ? ' ' + i[2] : '') + '" data-act="' + i[0] + '" data-val="' + t.id + '">' + i[1] + '</button>';
    }).join('') +
    '<button class="mi close" data-act="closemenu">Cancel</button></div></div>';
}

// ---- event type table ------------------------------------------------------
function viewTypes() {
  var h = masthead("Event types", "Master table · passcode protected", true);
  h += '<div class="fnote top">These are the event types you can add to any tournament. Rename or add your own — a type that is already used by a tournament cannot be deleted.</div>';
  types().forEach(function (x) {
    var d = S.typeDraft[x.id] || { name: x.name, singles: !!x.singles };
    var used = typeInUse(x.id);
    h += '<div class="ttrow">' +
      '<input type="text" data-tf="' + x.id + '" value="' + esc(d.name) + '" maxlength="40" aria-label="Event type name">' +
      '<div class="ttfoot">' +
        '<button class="tag' + (d.singles ? ' on' : '') + '" data-act="togsingles" data-val="' + x.id + '">' + (d.singles ? 'Singles' : 'Doubles') + '</button>' +
        '<span class="ttuse">' + (used ? 'In use' : 'Unused') + '</span>' +
        '<button class="tbtn" data-act="savetype" data-val="' + x.id + '">Save</button>' +
        '<button class="tbtn danger" data-act="deltype" data-val="' + x.id + '"' + (used ? ' disabled' : '') + '>Delete</button>' +
      '</div></div>';
  });
  h += '<div class="lbl rule">Add an event type</div>';
  h += '<div class="ttrow">' +
    '<input type="text" data-nt="1" value="' + esc(S.newType.name) + '" maxlength="40" placeholder="e.g. Mixed Doubles 3.5+">' +
    '<div class="ttfoot">' +
      '<button class="tag' + (S.newType.singles ? ' on' : '') + '" data-act="tognewsingles">' + (S.newType.singles ? 'Singles' : 'Doubles') + '</button>' +
      '<span class="ttuse">One player per entry?</span>' +
      '<button class="tbtn go" data-act="addtype">Add</button>' +
    '</div></div>';
  h += '<div class="pad"></div>';
  return h;
}

// ---- tournament directors --------------------------------------------------
function dirInputs(attr, d, keyPrefix) {
  return '<div class="fsec two" style="padding:0;grid-template-columns:1fr 1fr"><div><label>First name</label><input type="text" ' + attr + '="' + keyPrefix + 'first" value="' + esc(d.first || '') + '" maxlength="40" placeholder="Jane"></div>' +
    '<div><label>Last name</label><input type="text" ' + attr + '="' + keyPrefix + 'last" value="' + esc(d.last || '') + '" maxlength="40" placeholder="Smith"></div></div>' +
    '<div class="fsec" style="padding:8px 0 0"><label>Email</label><input type="email" ' + attr + '="' + keyPrefix + 'email" value="' + esc(d.email || '') + '" maxlength="80" placeholder="name@example.com"></div>';
}
function viewDirs() {
  var h = masthead("Tournament directors", "Master list · passcode protected", true);
  h += '<div class="fnote top">Pick a director from this list in tournament setup. Changing a name here updates every tournament they direct. A director assigned to a tournament can\u2019t be deleted.</div>';
  var list = directors();
  if (!list.length) h += '<div class="empty small">No directors yet. Add the first one below.</div>';
  list.forEach(function (x) {
    var d = S.dirDraft[x.id] || x, used = dirInUse(x.id);
    h += '<div class="ttrow">' + dirInputs('data-dd', d, x.id + ':') +
      '<div class="ttfoot"><span class="ttuse">' + (used ? 'Assigned' : 'Unassigned') + '</span>' +
        '<button class="tbtn" data-act="savedir" data-val="' + x.id + '">Save</button>' +
        '<button class="tbtn danger" data-act="deldir" data-val="' + x.id + '"' + (used ? ' disabled' : '') + '>Delete</button>' +
      '</div></div>';
  });
  h += '<div class="lbl rule">Add a tournament director</div>';
  h += '<div class="ttrow">' + dirInputs('data-nd', S.newDir, '') +
    '<div class="ttfoot"><span class="ttuse"></span><button class="tbtn go" data-act="adddir">Add</button></div></div>';
  h += '<div class="pad"></div>';
  return h;
}
function directorField(f) {
  var list = directors(), legacy = f.director && !directorOf(f.directorId);
  var opts = [['', legacy ? f.director + ' (not in list)' : '\u2014 Select a director \u2014']].concat(list.map(function (d) { return [d.id, dirName(d) + (d.email ? ' \u00b7 ' + d.email : '')]; }));
  var h = '<div class="fsec"><label>Tournament director</label>' + selectEl('data-field', 'directorId', f.directorId || '', opts) +
    '<button type="button" class="tbtn" style="margin-top:8px" data-act="formnewdir">' + (S.formDir ? 'Cancel' : '+ Add a new tournament director') + '</button>';
  if (S.formDir) {
    h += '<div class="regbox" style="margin:10px 0 0;padding:12px">' + dirInputs('data-fd', S.formDir, '') +
      '<button type="button" class="fbtn" style="margin-top:10px;width:100%" data-act="formadddir">Add and select</button></div>';
  }
  return h + '<div class="fnote">Chosen from the master list. Shown on Info, printouts and invitations.</div></div>';
}

// ---- create / edit ---------------------------------------------------------
function selectEl(attr, field, value, opts) {
  return '<select ' + attr + '="' + field + '">' + opts.map(function (o) {
    var v = o[0], l = o[1];
    return '<option value="' + esc(v) + '"' + (String(v) === String(value) ? ' selected' : '') + '>' + esc(l) + '</option>';
  }).join('') + '</select>';
}

function viewForm() {
  var f = S.form;
  var fmtOpts = TModel.FORMAT_KEYS.map(function (k) { return [k, TModel.FORMATS[k].label]; });
  var typeOpts = types().map(function (x) { return [x.id, x.name]; });
  var h = '<div class="hd"><button class="back" data-act="formcancel">‹</button><div class="hdmain"><h1>' +
    (f.mode === "new" ? "New tournament" : "Edit setup") + '</h1><div class="sub">' + (f.step === 3 ? "Entries" : esc(f.name || "Tournament setup")) + '</div></div></div>';

  if (f.step !== 3) {
    var TABS = [["general", "General"], ["venue", "Venue & contact"], ["reg", "Registration"], ["courts", "Courts & order"], ["div", "Divisions"]];
    var T = f.tab || "general", G = {};
    var _h = h; h = "";
    h += '<div class="fsec"><label>Tournament name</label><input type="text" data-field="name" value="' + esc(f.name) + '" placeholder="e.g. Hills of Minneola Fall Classic"></div>';
    h += directorField(f);
    h += '<div class="fsec two"><div><label>Start date</label><input type="date" data-field="date" value="' + esc(f.date) + '"></div>' +
      '<div><label>Start time</label><input type="time" data-field="time" value="' + esc(f.time) + '"></div></div>';
    h += '<div class="fsec two"><div><label>End date</label><input type="date" data-field="endDate" value="' + esc(f.endDate) + '" min="' + esc(f.date) + '"></div>' +
      '<div><label>End time</label><input type="time" data-field="endTime" value="' + esc(f.endTime) + '"></div></div>';
    h += '<div class="fsec"><label>Results passcode</label><input type="text" inputmode="numeric" pattern="[0-9]*" data-field="scorePin" value="' + esc(f.scorePin || '') + '" maxlength="12" placeholder="4 to 12 digits, e.g. 261047">' +
      '<div class="fnote">Give this to scorekeepers. It only enters and clears game results for this tournament \u2014 no setup, registration or other changes. Leave blank to allow only the organizer passcode.</div></div>';
    h += '<div class="fsec"><label>Player scoring</label><button type="button" class="regtoggle ' + (f.playerScoring ? 'on' : 'off') + '" data-ps="toggle">' +
      (f.playerScoring ? '\u25cf Players enter their own scores' : '\u25cb Off \u2014 scores entered at the desk') + '</button>' +
      '<div class="fnote">' + (f.playerScoring ? 'Players send the score of their game from the Me tab. Each one waits on the Now tab under <b>Scores to approve</b> until you or a scorer approves it. Scores entered with a passcode count right away.' : 'Only the organizer and results passcodes enter scores, as before.') + '</div></div>';
    h += themeField(f);
    h += '<div class="facts" style="margin:4px 0 0;grid-template-columns:1fr 1fr;display:grid"><button type="button" class="fbtn ghost" data-act="opentypes">⚙ Manage event types</button><button type="button" class="fbtn ghost" data-act="opendirs">👤 Manage directors</button><button type="button" class="fbtn ghost" data-act="openthemes" style="grid-column:1/-1">🎨 Manage themes</button></div>';
    G.general = h; h = _h;
    var _h = h; h = "";
    h += '<div class="fsec"><label>Address</label><input type="text" data-field="address" value="' + esc(f.address) + '" maxlength="120" placeholder="Venue name and street"></div>';
    h += '<div class="fsec two" style="grid-template-columns:2fr 1fr 1.2fr"><div><label>City</label><input type="text" data-field="city" value="' + esc(f.city || '') + '" maxlength="60" placeholder="Minneola"></div>' +
      '<div><label>State</label><input type="text" data-field="state" value="' + esc(f.state || '') + '" maxlength="2" placeholder="FL" style="text-transform:uppercase"></div>' +
      '<div><label>Zip code</label><input type="text" inputmode="numeric" data-field="zip" value="' + esc(f.zip || '') + '" maxlength="10" placeholder="34715"></div></div>';
    h += '<div class="fsec two"><div><label>Contact phone</label><input type="tel" data-field="phone" value="' + esc(f.phone) + '" maxlength="30" placeholder="e.g. (352) 555-0123"></div>' +
      '<div><label>Contact email</label><input type="email" data-field="email" value="' + esc(f.email) + '" maxlength="80" placeholder="name@example.com"></div></div>';
    G.venue = h; h = _h;
    var _h = h; h = "";
    h += '<div class="fsec"><label>Registration status</label>' +
      '<button type="button" class="regtoggle ' + (f.regActive ? 'on' : 'off') + '" data-act="toggleregactive">' +
      (f.regActive ? '● Active — players can register' : '○ Inactive — registration closed') + '</button>' +
      '<div class="fnote">When inactive, nobody can register or join the waitlist for any event in this tournament, even if spots remain.</div></div>';
    h += '<div class="fsec"><label>Registration fee</label><input type="text" data-field="fee" value="' + esc(f.fee) + '" placeholder="e.g. $40 per team" maxlength="40">' +
      '<div class="fnote">Shown on the Info tab and to anyone registering. Leave blank if the event is free.</div></div>';
    h += '<div class="fsec"><label>Entry naming</label>' +
      '<button type="button" class="regtoggle ' + (f.requireTeamName ? 'on' : 'off') + '" data-act="togglereqname">' +
      (f.requireTeamName ? '● Team name required' : '○ Players only — no team name') + '</button>' +
      '<div class="fnote">' + (f.requireTeamName
        ? 'Entrants pick a team/entry name plus their player name(s).'
        : 'Entrants enter only player name(s); their entry is listed by player name everywhere in the app.') + ' Applies to every event in this tournament.</div></div>';
    h += icScoreFields(f);
    h += '<div class="fsec"><label>Player waiver</label>' +
      '<button type="button" class="regtoggle ' + (f.waiverOn ? 'on' : 'off') + '" data-act="togglewaiver">' +
      (f.waiverOn ? '● Required — every player signs' : '○ Not required') + '</button>' +
      '<div class="fnote">' + (f.waiverOn ? 'Players sign online right after registering (partners sign separately), or from the Teams tab. Directors see who is missing under Waiver records.' : 'No waiver is collected for this tournament.') + '</div></div>';
    if (f.waiverOn && DC.org) {
      var own = f.waiverMode !== "club";
      h += '<div class="fsec"><label>Waiver text</label><div class="pools">' +
        '<button type="button" class="pbtn wide' + (!own ? ' on' : '') + '" data-act="wvmode" data-val="club">Club\u2019s waiver</button>' +
        '<button type="button" class="pbtn wide' + (own ? ' on' : '') + '" data-act="wvmode" data-val="own">Own text for this tournament</button></div>';
      if (!own) h += '<div class="wvprev">' + esc(clubWaiverText()) + '</div>' +
        '<div class="fnote">Players sign the club\u2019s standard waiver. Organizers change it from the home screen \u2192 <b>Club waiver</b>. It is locked into this tournament when the first player signs.</div></div>';
      else h += '<textarea data-field="waiverText" rows="12" maxlength="12000" style="min-height:240px;font-size:13px;line-height:1.45;margin-top:8px">' + esc(f.waiverText || '') + '</textarea>' +
        '<div class="fnote">' + (f.waiverFromClub ? 'This is the club\u2019s waiver as it was when the first player signed. Changing it means later players sign a different text from earlier ones. '
          : 'Starts from the club\u2019s waiver; changes apply to this tournament only. ') +
        '{tournament}, {organizer} and {venue} fill in automatically. <button type="button" class="linkbtn" data-act="waiverreset">Start again from the club\u2019s waiver</button></div></div>';
    }
    else if (f.waiverOn) h += '<div class="fsec"><label>Waiver text</label><textarea data-field="waiverText" rows="12" maxlength="12000" style="min-height:240px;font-size:13px;line-height:1.45">' + esc(f.waiverText || '') + '</textarea>' +
      '<div class="fnote">Pre-filled with a standard pickleball tournament waiver. {tournament}, {organizer} and {venue} fill in automatically. Have it reviewed for your state before use. <button type="button" class="linkbtn" data-act="waiverreset">Restore standard text</button></div></div>';
    G.reg = h; h = _h;
    var _h = h; h = "";
    h += '<div class="fsec"><label>Number of courts</label><input type="number" min="0" max="12" data-field="courtCount" value="' + esc(String(f.courtCount || 0)) + '">' +
      '<div class="fnote">Games are dealt out across these courts in running order, so each court gets the same number (±1). Limit a division to some courts on the Divisions tab. Leave at 0 if you do not track courts.</div></div>';
    if ((f.courtNames || []).length) {
      h += '<div class="fsec"><label>Court names</label><div class="cnames">' +
        f.courtNames.map(function (n, i) {
          return '<input type="text" data-cn="' + i + '" value="' + esc(n) + '" maxlength="24" placeholder="Court ' + (i + 1) + '">';
        }).join('') + '</div></div>';
    }
    var seqBtn = function (key, val, label) {
      return '<button type="button" class="pbtn wide' + (String(f[key]) === String(val) ? ' on' : '') + '" data-act="seqset" data-val="' + key + ':' + val + '">' + label + '</button>';
    };
    h += '<div class="fsec"><label>Game order · sequence</label><div class="pools">' +
      seqBtn("seqMode", "alternate", "Alternate divisions") + seqBtn("seqMode", "block", "One division at a time") + '</div>' +
      '<div class="fnote">' + (f.seqMode === "block"
        ? 'Every game of the first division, then every game of the next.'
        : 'Planned on your courts: nobody plays two games in a row when it can be avoided, each court switches between divisions, and courts are kept busy so the day ends as early as possible.') + '</div></div>';
    h += '<div class="fsec"><label>Game order · division priority</label><div class="pools">' +
      seqBtn("seqDivOrder", "setup", "As listed in setup") + seqBtn("seqDivOrder", "time", "By start time") + '</div></div>';
    h += '<div class="fsec"><label>Game order · dates</label><div class="pools">' +
      seqBtn("seqByDay", true, "Restart each date") + seqBtn("seqByDay", false, "One sequence") + '</div>' +
      '<div class="fnote">' + (f.seqByDay !== false
        ? 'Each distinct division date gets its own sequence, run in date order.'
        : 'Dates are ignored: all divisions share one sequence.') + '</div></div>';
    h += '<div class="fsec"><label>Game order · stages</label><div class="pools">' +
      seqBtn("seqStages", true, "Stages together") + seqBtn("seqStages", false, "Each division at its own pace") + '</div>' +
      '<div class="fnote">' + (f.seqStages !== false
        ? 'All pool play' + (f.seqByDay !== false ? ' of the day' : '') + ' finishes before any semifinal, then third place, then finals.'
        : 'A division moves on to its knockout as soon as its own pool games are in the order.') +
      (f.mode === "edit" ? ' Changing any game-order setting rebuilds the running order when you save.' : '') + '</div></div>';
    if (f.mode === "edit") {
      var trn = (S.db.tournaments || []).filter(function (x) { return x.id === f.id; })[0];
      var custom = trn && (trn.events || []).some(function (ev) { return ev.gameNo && Object.keys(ev.gameNo).length; });
      h += '<div class="fsec"><label>Game numbers</label>' +
        '<div class="gfilter" style="padding:0;margin:0 0 6px"><button type="button" class="gfb on" data-act="renumber">Regenerate from running order</button>' +
        (custom ? '<button type="button" class="gfb" data-act="renumberreset">Back to default</button>' : '') + '</div>' +
        '<div class="fnote">' + (custom ? 'Game # currently follows the running order (snapshot). ' : 'Game # currently follows the bracket/group structure, numbered per event. ') +
        'Regenerate to renumber every game 1, 2, 3\u2026 across the whole tournament in the current Order-tab sequence. Run it again after rebuilding or reordering.</div></div>';
    }
    G.courts = h; h = _h;
    var _h = h; h = "";
    h += '<div class="fnote top">One or more event types per tournament. Every event has its own start, pools, scoring formats and entry list.</div>';
    f.events.forEach(function (e, i) {
      var single = evSingle(e);
      h += '<div class="evcard"><div class="evhead"><b>Event ' + (i + 1) + '</b>' +
        (f.events.length > 1 ? '<button class="evdel" data-act="delev" data-val="' + i + '">Remove</button>' : '') + '</div>';
      h += '<div class="fsec"><label>Event type</label>' + selectEl("data-ef", i + ":eventTypeId", e.eventTypeId, typeOpts) +
        '<button type="button" class="tbtn" style="margin-top:8px" data-act="formnewtype" data-val="' + i + '">' + (S.formType && S.formType.ev === i ? 'Cancel' : '+ Add event type') + '</button>';
      if (S.formType && S.formType.ev === i) {
        h += '<div class="regbox" style="margin:10px 0 0;padding:12px">' +
          '<div class="fsec" style="padding:0"><label>Event type name</label><input type="text" data-ft="name" value="' + esc(S.formType.name) + '" maxlength="40" placeholder="e.g. Women\u2019s Doubles 3.5"></div>' +
          '<label class="chk" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" data-ft="singles"' + (S.formType.singles ? ' checked' : '') + '> Singles (one player per entry)</label>' +
          '<button type="button" class="fbtn" style="margin-top:10px;width:100%" data-act="formaddtype">Add and select</button></div>';
      }
      h += '</div>';
      var tEnd = f.endDate || f.date || "";
      h += '<div class="fsec two"><div><label>Start date</label><input type="date" data-ef="' + i + ':date" value="' + esc(e.date) + '" min="' + esc(f.date || "") + '"' + (tEnd ? ' max="' + esc(tEnd) + '"' : '') + '></div>' +
        '<div><label>End date</label><input type="date" data-ef="' + i + ':endDate" value="' + esc(e.endDate || "") + '" min="' + esc(e.date || f.date || "") + '"' + (tEnd ? ' max="' + esc(tEnd) + '"' : '') + '></div></div>' +
        '<div class="fsec two"><div><label>Start time</label><input type="time" data-ef="' + i + ':time" value="' + esc(e.time) + '"></div>' +
        '<div class="fnote" style="align-self:end;margin:0;padding:0 0 10px">Within the tournament\u2019s days' + (f.date ? ': ' + esc(fdDay(f.date)) + (tEnd && tEnd !== f.date ? ' \u2013 ' + esc(fdDay(tEnd)) : '') : '') + '.</div></div>';
      if ((f.courtNames || []).length) {
        var ecs = e.courts || [];
        h += '<div class="fsec"><label>Courts for this division</label><div class="pools" style="flex-wrap:wrap">' +
          '<button type="button" class="pbtn wide' + (!ecs.length ? ' on' : '') + '" data-act="evcourt" data-val="' + i + ':all">All courts</button>' +
          f.courtNames.map(function (cnm, ci) {
            return '<button type="button" class="pbtn wide' + (ecs.indexOf(ci) >= 0 ? ' on' : '') + '" data-act="evcourt" data-val="' + i + ':' + ci + '">' + esc(cnm || ('Court ' + (ci + 1))) + '</button>';
          }).join('') + '</div>' +
          '<div class="fnote">' + (ecs.length
            ? 'Games of this division only go to ' + ecs.map(function (ci) { return esc(f.courtNames[ci] || ('Court ' + (ci + 1))); }).join(', ') + '. Other divisions can share these courts.'
            : 'Games can go to any court.') + '</div></div>';
      }
      var isMix = e.format === "mixer", isElim = e.format === "elim", isPools = !isMix && !isElim, isCC = isPools && !!e.crossClub && icOn();
      if (isMix) h += '<div class="fsec"><label>Players now</label><input type="number" min="0" max="32" data-ef="' + i + ':teamCount" value="' + e.teamCount + '"></div>';
      else if (isCC) h += '<div class="fsec"><label>' + (single ? 'Players' : 'Teams') + ' now</label><input type="number" min="0" max="64" data-ef="' + i + ':teamCount" value="' + e.teamCount + '"></div>';
      else if (isElim && e.elimType && e.elimType !== "single") h += '<div class="fsec"><label>' + (single ? 'Players' : 'Teams') + ' now</label><input type="number" min="0" max="32" data-ef="' + i + ':teamCount" value="' + e.teamCount + '"></div>';
      else h += '<div class="fsec two"><div><label>' + (single ? 'Players' : 'Teams') + ' now</label><input type="number" min="0" max="32" data-ef="' + i + ':teamCount" value="' + e.teamCount + '"></div>' +
        '<div><label>' + (isElim ? 'Brackets' : 'Pools') + '</label><input type="number" min="1" max="8" data-ef="' + i + ':poolCount" value="' + e.poolCount + '"></div></div>';
      h += '<div class="fsec check"><label><input type="checkbox" data-ef="' + i + ':regOpen"' + (e.regOpen ? ' checked' : '') + '> Let people register themselves</label>' +
        '<div class="fnote">' + (e.regOpen
          ? (isMix ? 'Players sign up one by one on the Players page — no passcode, no partner needed.' : e.crossClub && icOn() && !isElim ? 'Anyone can add their pair on the Teams page, picking their club — no passcode. New pairs join the club games by themselves, and you can edit or remove them here afterwards.' : 'Anyone can add their team on the Teams page — no passcode. Entries drop into the emptiest pool and you can edit or remove them here afterwards.')
          : 'Closed — only you can add entries, with the Entries button.') + '</div></div>';
      if (e.regOpen) {
        h += '<div class="fsec"><label>Maximum entries (0 = no limit)</label><input type="number" min="0" max="32" data-ef="' + i + ':maxTeams" value="' + (e.maxTeams || 0) + '"></div>';
      }
      h += '<div class="fsec"><label>Format</label><div class="pools">' +
        '<button type="button" class="pbtn wide' + (isPools && !isCC ? ' on' : '') + '" data-act="setformat" data-val="' + i + ':pools">Pool play</button>' +
        (icOn() ? '<button type="button" class="pbtn wide' + (isCC ? ' on' : '') + '" data-act="setformat" data-val="' + i + ':clubs">Club vs. club</button>' : '') +
        '<button type="button" class="pbtn wide' + (isElim ? ' on' : '') + '" data-act="setformat" data-val="' + i + ':elim">Elimination</button>' +
        '<button type="button" class="pbtn wide' + (isMix ? ' on' : '') + '" data-act="setformat" data-val="' + i + ':mixer">Individual round robin</button></div>' +
        '<div class="fnote">' + (isElim
          ? 'Knockout brackets from the first round, no round robin. Choose the bracket type below.'
          : isMix ? 'Players register on their own. The app draws random partners and opponents every round, and players are ranked individually.'
          : isCC ? 'Every ' + (single ? 'player' : 'pair') + ' plays every ' + (single ? 'player' : 'pair') + ' from the other club(s), never their own club. One group, no pools to arrange.'
          : 'Round robin pools, with an optional knockout stage to decide the placings.') + '</div></div>';
      if (isMix) {
        h += '<div class="fsec two" style="grid-template-columns:1fr 1fr 1fr"><div><label>Rounds</label><input type="number" min="1" max="30" data-ef="' + i + ':mixRounds" value="' + esc(String(e.mixRounds)) + '"></div>' +
          '<div><label>Games per player</label><input type="number" min="1" max="30" data-ef="' + i + ':mixGames" value="' + esc(String(e.mixGames)) + '"></div>' +
          '<div><label>Rounds sitting out</label><input type="number" min="0" max="29" data-ef="' + i + ':mixSit" value="' + esc(String(e.mixSit)) + '"></div></div>';
        h += '<div class="fnote">' + mixBlurb(e.teamCount, e.mixRounds, e.mixGames, f.courtCount) + '</div>';
        h += '<div class="fsec last"><label>Game format</label>' + selectEl("data-ef", i + ":poolFormat", e.poolFormat, fmtOpts) + '</div>';
      } else if (isElim && e.elimType && e.elimType !== "single") {
        h += elimTypeBox(e, i);
        var nT = parseInt(e.teamCount, 10) || 0, dbl = e.elimType === "double";
        h += '<div class="fnote">' + (nT ? nT + ' ' + (single ? 'players' : 'teams') + ' in one bracket \u2014 ' + (dbl
            ? (nT >= 3 ? (2 * nT - 2) + ' matches, plus a deciding match if the losers-bracket ' + (single ? 'player' : 'team') + ' wins the final' + (e.deReset === false ? ' (off)' : '') : 'double elimination needs at least 3 entries')
            : (nT - 1) + ' main-draw matches, plus the consolation bracket') + '.' : 'The draw builds itself as people register.') + ' Byes go to the top seeds automatically.</div>';
        if (dbl) h += '<div class="fsec check"><label><input type="checkbox" data-ef="' + i + ':deReset"' + (e.deReset !== false ? ' checked' : '') + '> Deciding match if the losers-bracket ' + (single ? 'player' : 'team') + ' wins the final</label>' +
          '<div class="fnote">' + (e.deReset !== false ? 'True double elimination: nobody is out until they lose twice, so the winners-bracket champion gets a second chance in a deciding match.' : 'Off: one final decides it, even if the winners-bracket champion loses it.') + '</div></div>';
        else h += thirdCheck(e, i);
        h += '<div class="fsec"><label>Match format</label>' + selectEl("data-ef", i + ":koFormat", e.koFormat, fmtOpts) + '</div>';
        h += '<div class="fsec last"><label>Final format</label>' + selectEl("data-ef", i + ":finalFormat", e.finalFormat, fmtOpts) + '</div>';
      } else if (isElim) {
        h += elimTypeBox(e, i);
        h += '<div class="fnote">' + (e.teamCount ? e.teamCount + ' ' + (single ? 'players' : 'teams') : 'No entries yet') + ' across ' + e.poolCount + ' bracket' + (e.poolCount > 1 ? 's' : '') +
          (e.teamCount ? ' — ' + elimMatchCount(e) + ' matches to a champion.' : ' — the draw builds itself as people register.') + '</div>';
        if (e.poolCount > 1) {
          h += '<div class="fsec"><label>Teams advancing per bracket</label><input type="number" min="1" max="16" data-ef="' + i + ':advancePerBracket" value="' + (e.advancePerBracket || 1) + '">' +
            '<div class="fnote">' + (e.advancePerBracket > 1
              ? 'Each bracket plays down to ' + e.advancePerBracket + ', then the ' + (e.advancePerBracket * e.poolCount) + ' qualifiers cross over into one combined knockout.'
              : 'Leave at 1 for each bracket to play down to its own champion, with no combined stage.') + '</div></div>';
        }
        h += thirdCheck(e, i);
        h += '<div class="fsec"><label>Match format</label>' + selectEl("data-ef", i + ":koFormat", e.koFormat, fmtOpts) + '</div>';
        h += '<div class="fsec last"><label>Final format</label>' + selectEl("data-ef", i + ":finalFormat", e.finalFormat, fmtOpts) + '</div>';
      } else if (isCC) {
        h += ccBox(e, i, single);
        var rep0 = TModel.poolRepeat(e);
        h += '<div class="fsec"><label>Times to play each opponent</label><div class="pools">' + [1, 2].map(function (n) {
            return '<button type="button" class="pbtn' + (rep0 === n ? ' on' : '') + '" data-act="setrepeat" data-val="' + i + ':' + n + '">' + n + '\u00d7</button>';
          }).join('') + '</div></div>';
        h += '<div class="fsec"><label>Game format</label>' + selectEl("data-ef", i + ":poolFormat", e.poolFormat, fmtOpts) + '</div>';
        h += '<div class="fsec check"><label><input type="checkbox" data-ef="' + i + ':knockout"' + (e.knockout ? ' checked' : '') + '> Play a knockout stage</label>' +
          '<div class="fnote">' + (e.knockout ? 'After the club games, the top teams of the table play semifinals and a final (they can be from the same club).' : 'No knockout: the Clubs tab adds up the wins and names the winning club.') + '</div></div>';
        if (e.knockout) {
          h += thirdCheck(e, i);
          h += '<div class="fsec"><label>Semifinal format</label>' + selectEl("data-ef", i + ":koFormat", e.koFormat, fmtOpts) + '</div>';
          h += '<div class="fsec last"><label>Final format</label>' + selectEl("data-ef", i + ":finalFormat", e.finalFormat, fmtOpts) + '</div>';
        }
      } else {
        h += '<div class="fnote">' + (e.teamCount ? e.teamCount + ' ' + (single ? 'players' : 'teams') : 'No entries yet') + ' in ' + e.poolCount + ' pool' + (e.poolCount > 1 ? 's' : '') +
          (e.teamCount ? ' — round robin inside each pool' + (TModel.poolRepeat(e) > 1 ? ', played ' + repeatWord(TModel.poolRepeat(e)) : '') + ', ' + roundRobinCount(e) + ' matches.' : ' — the schedule builds itself as people register.') + '</div>';
        var rep = TModel.poolRepeat(e);
        h += '<div class="fsec"><label>Times to play the round robin</label><div class="pools">' + [1, 2, 3].map(function (n) {
            return '<button type="button" class="pbtn' + (rep === n ? ' on' : '') + '" data-act="setrepeat" data-val="' + i + ':' + n + '">' + n + '\u00d7</button>';
          }).join('') + '</div>' +
          '<div class="fnote">' + (rep === 1 ? 'Each team plays every other team in its pool once.'
            : 'Each team plays every other team in its pool ' + repeatWord(rep) + '. The ' + (rep === 2 ? 'second' : 'next') + ' time through follows the first, with the same pairings. All games count in the standings.') +
          (e.id && e.teamCount ? ' Changing this after games are played keeps the scores of the games that stay.' : '') + '</div></div>';
        h += '<div class="fsec"><label>Pool game format</label>' + selectEl("data-ef", i + ":poolFormat", e.poolFormat, fmtOpts) + '</div>';
        h += '<div class="fsec check"><label><input type="checkbox" data-ef="' + i + ':knockout"' + (e.knockout ? ' checked' : '') + '> Play a knockout stage</label>' +
          '<div class="fnote">' + knockoutBlurb(e) + '</div></div>';
        if (e.knockout) {
          h += thirdCheck(e, i);
          h += '<div class="fsec"><label>Semifinals' + (e.thirdPlace ? ' &amp; third place' : '') + ' format</label>' + selectEl("data-ef", i + ":koFormat", e.koFormat, fmtOpts) + '</div>';
          h += '<div class="fsec last"><label>Final format</label>' + selectEl("data-ef", i + ":finalFormat", e.finalFormat, fmtOpts) + '</div>';
        }
      }
      h += '</div>';
    });
    h += '<button class="fbtn ghost wide" data-act="addev">+ Add another event type</button>';

    G.div = h; h = _h;
    h += '<div class="gfilter ftabs">' + TABS.map(function (x) {
      return '<button type="button" class="gfb' + (T === x[0] ? ' on' : '') + '" data-act="ftab" data-val="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    h += G[T] || "";
    if (f.error) h += '<div class="ferr">' + esc(f.error) + '</div>';
    h += '<div class="facts"><button class="fbtn ghost" data-act="step" data-val="3">Entries →</button>' +
      '<button class="fbtn" data-act="formsubmit">' + (f.mode === "new" ? "Create tournament" : "Save changes") + '</button></div>';
  } else {
    h += '<div class="fnote top">Optional — leave an event empty and players will register themselves. Tap a pool letter to move an entry.</div>';
    f.events.forEach(function (e, ei) {
      var single = evSingle(e);
      var poolOpts = [];
      for (var p = 0; p < e.poolCount; p++) poolOpts.push(p);
      h += '<div class="bar"><h2>' + esc(typeName(e.eventTypeId)) + '</h2><div class="meta">' + e.teams.length + (single ? ' players' : ' teams') +
        (e.regOpen ? '<br>Registration open' : '') + '</div></div>';
      if (!e.teams.length) h += '<div class="empty small">No entries yet' + (e.regOpen ? ' — people can register themselves, or add them here.' : '. Add them below.') + '</div>';
      e.teams.forEach(function (t, i) {
        h += '<div class="trow2"><div class="tnum">' + (i + 1) + (t.registered ? '<b class="regdot" title="Self-registered">●</b>' : '') + '</div>' +
          '<div class="tfields">' +
            (f.requireTeamName && e.format !== "mixer" ? '<input type="text" data-team="' + ei + ':' + i + ':name" value="' + esc(t.name) + '" placeholder="' + (single ? 'Entry name' : 'Team name') + '">' : '') +
            '<div class="pgrid' + (single ? ' one' : '') + '">' +
              '<input type="text" data-team="' + ei + ':' + i + ':p:0" value="' + esc(t.players[0]) + '" placeholder="' + (single ? 'Player' : 'Player 1') + '">' +
              (single ? '' : '<input type="text" data-team="' + ei + ':' + i + ':p:1" value="' + esc(t.players[1]) + '" placeholder="Player 2">') +
            '</div>' +
            (icOn() ? '<select class="icsel" data-team="' + ei + ':' + i + ':club"><option value="">\u2014 Club \u2014</option>' + icMembers().map(function (m) {
              return '<option value="' + esc(m.slug) + '"' + (t.club === m.slug ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select>' : '') +
            '<div class="rowfoot">' +
              (e.poolCount > 1 ? '<div class="pools">' + poolOpts.map(function (p) {
                return '<button class="pbtn' + (t.pool === p ? ' on' : '') + '" data-act="pool" data-val="' + ei + ':' + i + ':' + p + '">' + L(p) + '</button>';
              }).join('') + '</div>' : '<div></div>') +
              '<button class="rowdel" data-act="delrow" data-val="' + ei + ':' + i + '">Remove</button>' +
            '</div>' +
          '</div></div>';
      });
      h += '<button class="fbtn ghost wide" data-act="addrow" data-val="' + ei + '">+ Add ' + (single ? 'a player' : 'a team') + '</button>';
      if (icOn() && e.poolCount > 1 && icClash(e)) h += '<div class="fnote bad">Some pools have two teams from the same club. Tap <b>Redistribute</b> to keep clubs apart.</div>';
      if (e.poolCount > 1 && e.teams.length) h += '<button class="fbtn ghost wide" data-act="autopool" data-val="' + ei + '">' + (icOn() ? 'Redistribute pools (clubs kept apart)' : 'Redistribute pools evenly') + '</button>';
    });
    if (f.error) h += '<div class="ferr">' + esc(f.error) + '</div>';
    h += '<div class="facts"><button class="fbtn ghost" data-act="step" data-val="1">‹ Setup</button>' +
      '<button class="fbtn" data-act="formsubmit">' + (f.mode === "new" ? "Create tournament" : "Save changes") + '</button></div>';
  }
  h += '<div class="pad"></div>';
  return h;
}

function mixBlurb(n, R, G, C) {
  n = parseInt(n, 10) || 0; C = parseInt(C, 10) || 0;
  var p = TModel.mixPlan(n, R, G, C);
  var s = 'Each player plays ' + p.G + ' game' + (p.G === 1 ? '' : 's') + ' and sits out ' + p.S + ' of ' + p.R + ' rounds.';
  if (!n) return s + ' The draw is made from the Rounds tab once players are in.';
  if (p.error) return s + ' <b style="color:var(--red,#b00)">' + esc(p.error) + '</b>';
  return s + ' With ' + n + ' players that is ' + p.total + ' games, up to ' + Math.max.apply(null, p.perRound) + ' per round' + (C ? ' on ' + C + ' court' + (C === 1 ? '' : 's') : '') + '.' +
    (p.short ? ' ' + p.short + ' player' + (p.short === 1 ? ' gets' : 's get') + ' one game fewer, because the slots don\u2019t divide evenly into foursomes.' : '');
}
// Elimination bracket type: single, with consolation, or double.
function elimTypeBox(e, i) {
  var ty = e.elimType === "double" || e.elimType === "cons" ? e.elimType : "single";
  var b = function (k, lbl) { return '<button type="button" class="pbtn wide' + (ty === k ? ' on' : '') + '" data-act="setelimtype" data-val="' + i + ':' + k + '">' + lbl + '</button>'; };
  return '<div class="fsec"><label>Bracket type</label><div class="pools">' + b("single", "Single elimination") + b("cons", "With consolation") + b("double", "Double elimination") + '</div>' +
    '<div class="fnote">' + (ty === "double" ? 'Nobody is out until they lose twice. A first loss drops you to the losers bracket; its champion meets the winners-bracket champion in the final.'
      : ty === "cons" ? 'One loss and you\u2019re out of the main draw \u2014 but everyone who loses their first match plays on in a consolation bracket, so every entry gets at least two matches.'
      : 'One loss and you\u2019re out.') + '</div></div>';
}
// Club vs. club switch for inter-club divisions, with how many games it makes.
function ccBox(e, i, single) {
  var unit = single ? 'player' : 'pair', h = '<div class="fsec">';
  var teams = (e.teams || []).filter(function (t) { return t && t.name; }), by = {};
  teams.forEach(function (t) { var k = t.club || '?'; by[k] = (by[k] || 0) + 1; });
  var keys = Object.keys(by), games = 0;
  for (var a = 0; a < keys.length; a++) for (var b = a + 1; b < keys.length; b++) games += by[keys[a]] * by[keys[b]];
  games *= TModel.poolRepeat(e);
  var split = keys.map(function (k) { return by[k] + ' ' + (k === '?' ? 'with no club' : esc(icName(k))); }).join(' \u00b7 ');
  return h + '<label>Games</label><div class="fnote" style="margin-top:0">' +
    (teams.length ? split + ' \u2014 <b>' + games + ' game' + (games === 1 ? '' : 's') + '</b>' + (TModel.poolRepeat(e) > 1 ? ' (every opponent twice)' : '') + '.' : 'The games build themselves as ' + unit + 's are added.') +
    ' The Clubs tab keeps the club score.</div></div>';
}
function roundRobinCount(e) {
  var pools = TModel.assignPools(e.teamCount, e.poolCount), counts = {};
  pools.forEach(function (p) { counts[p] = (counts[p] || 0) + 1; });
  var n = 0;
  Object.keys(counts).forEach(function (k) { var c = counts[k]; n += c * (c - 1) / 2; });
  return n * TModel.poolRepeat(e) + (e.knockout ? (e.thirdPlace ? 4 : 3) : 0);
}
function repeatWord(n) { return n === 2 ? "twice" : n === 3 ? "three times" : n + " times"; }
function thirdCheck(e, i) {
  return '<div class="fsec check"><label><input type="checkbox" data-ef="' + i + ':thirdPlace"' + (e.thirdPlace ? ' checked' : '') + '> Play a third-place match</label>' +
    '<div class="fnote">' + (e.thirdPlace ? 'The two semifinal losers play off for third place before the final.' : 'No third-place match — both semifinal losers finish joint third.') + '</div></div>';
}
function elimMatchCount(e) {
  var pools = TModel.assignPools(e.teamCount, e.poolCount), counts = {};
  pools.forEach(function (p) { counts[p] = (counts[p] || 0) + 1; });
  var n = 0;
  Object.keys(counts).forEach(function (k) { n += Math.max(0, counts[k] - 1); });
  if (e.thirdPlace) {
    var adv = parseInt(e.advancePerBracket, 10) || 1, bc = Object.keys(counts).length;
    if (adv > 1 && bc > 1) { if (adv * bc >= 4) n += 1; }
    else Object.keys(counts).forEach(function (k) { if (counts[k] >= 4) n += 1; });
  }
  return n;
}
function knockoutBlurb(e) {
  if (!e.knockout) return "Pool play only — the winner is top of the table.";
  var n = parseInt(e.poolCount, 10) || 1;
  var tail = e.thirdPlace === false ? " Then the final." : " Then third place and the final.";
  if (n === 1) return "Top four go to the semifinals: 1st v 4th, 2nd v 3rd." + tail;
  if (n === 2) return "Semifinals cross over: A1 v B2, B1 v A2." + tail;
  return "Pool winners qualify, filled to four by the best runners-up on point differential." + tail;
}

// ---- tournament: shared bits ----------------------------------------------
function matchRow(m, cls, evId, evTeams) {
  var open = m.ready && !tour().locked;
  var tag = open ? 'button' : 'div';
  var att = open ? (evId ? ' data-act="schedscore" data-val="' + evId + '|' + m.id + '"' : ' data-act="score" data-val="' + m.id + '"') : '';
  var find = function (name) { return (evTeams || []).filter(function (x) { return x.name === name; })[0]; };
  var pa = find(m.teamA), pb = find(m.teamB);
  var pl = function (x) { return x ? players(x.players) : ""; };
  return '<' + tag + ' class="' + cls + '"' + att + '><div class="n">#' + m.no + '</div>' +
    '<div class="t"><div>' + esc(m.teamA) + (pl(pa) ? '<span class="mp">' + esc(pl(pa)) + '</span>' : '') + '</div>' +
    '<div>' + esc(m.teamB) + (pl(pb) ? '<span class="mp">' + esc(pl(pb)) + '</span>' : '') + '</div></div>' +
    '<div class="s' + (m.status === "live" ? " on" : "") + '">' + m.scoreLine + '</div></' + tag + '>';
}

// ---- tournament screens ---------------------------------------------------
function viewEvent() {
  var t = tour();
  if (!t) return viewHome();
  var evs = evsOf(t), e = ev();
  if (!e) {
    return masthead(esc(t.name), "No events yet", true) +
      '<div class="empty">This tournament has no event types yet. Use ⋯ → Edit setup &amp; events to add one.</div>';
  }
  var v = TModel.build(e), h = "";
  var single = evSingle(e);
  var AK = { groups: "grpAll", bracket: "brkAll", recap: "recapAll", teams: "teamsAll", sched: "schedAll" };
  var allMode = evs.length > 1 && (S.tab === "notes" || S.tab === "info" || S.tab === "me" || (!!AK[S.tab] && S[AK[S.tab]] !== false));
  var nowAll = evs.length > 1 && (S.tab === "now" || allMode);
  var nowEv = S.tab === "now" ? (nowAll && S.nowDiv && S.nowDiv !== "all" ? evs.filter(function (x) { return x.id === S.nowDiv; })[0] : null) : (allMode ? null : e);
  var se = nowEv || e;
  var sub = nowAll && !nowEv
    ? 'All divisions · ' + evs.length + ' divisions' + (t.locked ? ' · Locked' : '')
    : esc(typeName(se.eventTypeId)) + ' · ' + (se.teams || []).length + (evSingle(se) ? ' players' : ' teams') + (t.locked ? ' · Locked' : '');
  h += '<div class="hd"><button class="back" data-act="home">‹</button><div class="hdmain"><h1>' + esc(t.name) + '</h1><div class="sub">' + sub + '</div></div>' +
    '<div class="tools">' + '<button class="ihelp" data-act="openhelp" aria-label="Help">?</button>' + syncChip() + '</div></div>';

  var DD = { me: 1, sched: 1, groups: 1, bracket: 1, teams: 1, rounds: 1, standings: 1, recap: 1, notes: 1, info: 1 };
  var ALLK = { groups: "grpAll", bracket: "brkAll", recap: "recapAll", teams: "teamsAll" };
  var NOPICK = { notes: 1, info: 1, me: 1 };
  if (evs.length > 1 && DD[S.tab] && S.tab !== "sched" && !NOPICK[S.tab]) {
    var allOn = ALLK[S.tab] ? S[ALLK[S.tab]] !== false : false;
    h += divPick(evs, allOn ? "all" : e.id, !!ALLK[S.tab]);
  } else if (evs.length > 1 && S.tab !== "now" && !DD[S.tab]) {
    h += '<div class="evbar">' + evs.map(function (x) {
      return '<button class="evchip' + (x.id === e.id ? ' on' : '') + '" data-act="pickev" data-val="' + x.id + '">' +
        esc(typeName(x.eventTypeId)) + '<i>' + esc(shortWhen(x)) + '</i></button>';
    }).join('') + '</div>';
  } else if (evs.length < 2) {
    h += '<div class="snap">' + esc(typeName(e.eventTypeId)) + ' · ' + esc(when(e)) + '</div>';
  }

  if (S.tab === "now" && icOn()) h += icBoard(t, true);
  if (S.tab === "now") h += tabNow(t, e, v);
  if (S.tab === "clubs") h += icOn() ? tabClubs(t) : tabNow(t, e, v);
  if (S.tab === "sched") h += tabSched(t, e, v);
  if (S.tab === "groups") h += tabGroups(t, e, v);
  if (S.tab === "rounds") h += tabRounds(t, e, v);
  if (S.tab === "standings") h += tabStandings(t, e, v);
  if (S.tab === "bracket") h += tabBracket(t, e, v);
  if (S.tab === "teams") h += tabTeams(t, e, v);
  if (S.tab === "recap") h += tabRecap(t, e, v);
  if (S.tab === "notes") h += tabNotes(t, e, v);
  if (S.tab === "info") h += tabInfo(t, e, v);
  if (S.tab === "me") h += tabMe(t);

  var tabs = [["now", "Now"], ["me", "Me"], ["sched", "Order"], ["groups", "Groups"], ["bracket", "Bracket"], ["teams", "Teams"], ["recap", "Recap"], ["notes", "Say"], ["info", "Info"]];
  if (e.format === "mixer") tabs = [["now", "Now"], ["me", "Me"], ["sched", "Order"], ["rounds", "Rounds"], ["standings", "Standings"], ["teams", "Players"], ["recap", "Recap"], ["notes", "Say"], ["info", "Info"]];
  else if (e.format === "elim") tabs = tabs.filter(function (x) { return x[0] !== "groups"; });
  else if (!e.knockout) tabs = tabs.filter(function (x) { return x[0] !== "bracket"; });
  if (icOn()) tabs.splice(1, 0, ["clubs", "Clubs"]);
  h += '<div class="nav"><div style="grid-template-columns:repeat(' + tabs.length + ',1fr)">' +
    tabs.map(function (x) {
      return '<button class="' + (S.tab === x[0] ? "on" : "") + '" data-act="tab" data-val="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div></div>';
  return h;
}

function tabNow(t, e, v) {
  var h = "", evs = evsOf(t), cn = courtsOf(t);
  var fd = S.nowDiv || "all", fc = S.nowCourt == null ? "all" : S.nowCourt;
  if (fd !== "all" && !evs.some(function (x) { return x.id === fd; })) fd = "all";
  if (fc !== "all" && cn[+fc] == null) fc = "all";
  var multi = evs.length > 1;
  var rows = TModel.master(t).filter(function (r) {
    return (fd === "all" || r.ev.id === fd) && (fc === "all" || r.courtIdx === +fc);
  });
  var live = rows.filter(function (r) { return r.m.status === "live"; });
  var next = rows.filter(function (r) { return r.m.status === "upcoming" && r.m.ready; }).slice(0, fc === "all" ? Math.max(4, cn.length) : 3);
  var done = rows.filter(function (r) { return r.m.status === "done"; });
  var pl = function (r, name) { var x = (r.ev.teams || []).filter(function (q) { return q.name === name; })[0]; return x ? players(x.players) : ""; };
  var tm = function (r, name) { var p = pl(r, name); return esc(name) + (p ? '<span class="tmp">' + esc(p) + '</span>' : ''); };
  var dv = function (r) { return multi && fd === "all" ? esc(typeName(r.ev.eventTypeId)) + ' · ' : ''; };
  var act = function (r) { return 'data-act="scoreev" data-val="' + esc(r.ev.id) + '|' + esc(r.m.id) + '"'; };
  if (multi || cn.length > 1) {
    h += '<div class="nowf">';
    if (multi) h += '<label><span>Division</span><select data-nowf="div"><option value="all">All divisions</option>' + evs.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (fd === x.id ? ' selected' : '') + '>' + esc(typeName(x.eventTypeId)) + '</option>';
    }).join('') + '</select></label>';
    if (cn.length > 1) h += '<label><span>Court</span><select data-nowf="court"><option value="all">All courts</option>' + cn.map(function (c, i) {
      return '<option value="' + i + '"' + (String(fc) === String(i) ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '</select></label>';
    h += '</div>';
  }
  h += psrDesk(t);
  h += ckBar(t);
  h += alOrgBox(t);
  if (t.locked) h += '<div class="snap">Scoring locked — results are final</div>';
  var filtered = fd !== "all" || fc !== "all";
  if (!live.length) {
    h += '<div class="note"><div class="k">' + (done.length ? "Nothing on court" : "Not started") + '</div><p>' +
      (t.locked ? "This tournament is finished." : filtered && !rows.length ? "No games match this filter." : "Tap any match to enter the score as it plays.") + '</p></div>';
  } else {
    h += '<div class="lbl">On court now</div>';
    live.forEach(function (r) {
      var m = r.m;
      h += '<div class="live"><div class="top"><span>' + dv(r) + esc(gLabel(m)) + (r.courtName ? ' · ' + esc(r.courtName) : '') + '</span><span>' + TModel.fmtLabel(m.fmtKey) + '</span></div>' +
        '<div class="row"><div class="tm">' + tm(r, m.teamA) + '</div><div class="sc">' + (m.multi ? m.winsA : m.scoreA) + '</div></div>' +
        '<div class="row"><div class="tm">' + tm(r, m.teamB) + '</div><div class="sc">' + (m.multi ? m.winsB : m.scoreB) + '</div></div>' +
        (t.locked ? '' : '<button class="act" ' + act(r) + '>Update score →</button>') + '</div>';
    });
  }
  if (next.length) {
    h += '<div class="lbl rule">Up next</div>';
    next.forEach(function (r) {
      var m = r.m, tag = t.locked ? 'div' : 'button', att = t.locked ? '' : ' ' + act(r);
      h += '<' + tag + ' class="next"' + att + '><div><div class="no"><span class="nok">Game</span>#' + m.no + '</div><div class="cd">' + esc(shortStage(m)) + '</div>' +
        (multi && fd === "all" ? '<div class="cd">' + esc(typeName(r.ev.eventTypeId)) + '</div>' : '') +
        (r.courtName ? '<div class="cd crt">' + esc(r.courtName) + '</div>' : '') + '</div>' +
        '<div><div class="t">' + tm(r, m.teamA) + '</div><div class="v">vs</div><div class="t">' + tm(r, m.teamB) + '</div></div></' + tag + '>';
    });
  }
  if (done.length) {
    h += '<div class="lbl rule">Latest results</div>';
    done.slice(-3).reverse().forEach(function (r) {
      var m = r.m;
      h += '<div class="res"><div><div class="k">' + dv(r) + esc(gLabel(m)) + (r.courtName ? ' · ' + esc(r.courtName) : '') + '</div><div class="t">' + tm(r, m.teamA) + '</div><div class="t">' + tm(r, m.teamB) + '</div></div>' +
        '<div class="s"><div style="opacity:0">·</div><div>' + (m.multi ? m.winsA : m.scoreA) + '</div><div>' + (m.multi ? m.winsB : m.scoreB) + '</div></div></div>';
    });
  }
  h += '<div class="pad"></div>';
  return h;
}
function gLabel(m) {
  return m.stage === "pool" ? m.stageLabel : "Game #" + m.no + " \u00b7 " + m.stageLabel;
}
function shortStage(m) {
  if (m.stage === "pool") return /Club vs\. club/.test(m.stageLabel || "") ? "Club vs. club" : "Group " + L(m.pool);
  if (m.stage === "mix") return "Round " + m.round;
  if (m.stage === "elimR" || m.stage === "lb" || m.stage === "cons") return m.stageLabel;
  if (m.stage === "sf") return "Semifinal";
  if (m.stage === "bronze") return "Third place";
  return /deciding/.test(m.stageLabel || "") ? "Final \u00b7 deciding match" : "Final";
}

// ---- printable team / player list ------------------------------------------
function viewHelp() {
  var h = '<div class="hd noprint"><button class="back" data-act="backhelp">‹</button>' +
    '<div class="hdmain"><h1>How to use this app</h1><div class="sub">Players, scorekeepers and organizers</div></div></div>';
  var sec = function (title, body) { return '<div class="lbl rule">' + esc(title) + '</div><div class="hlpbox">' + body + '</div>'; };
  h += '<div class="hlpbox intro">Everything works from your phone \u2014 no login, no app to install. Players need no passcode. Scorekeepers use the tournament\u2019s <b>results passcode</b>; everything else needs the <b>organizer passcode</b>. Both are 4 to 12 digits: type the code on the keypad and tap <b>Enter</b>.</div>';
  if (DC.org) h += sec("Your club", '<p>This is <b>' + esc(DC.name || "your club") + '</b> on DinkCup. Its own link is <b>' + esc(location.host + "/" + DC.org) + '</b> \u2014 bookmark it or share it with players. Other clubs and communities use DinkCup too; their tournaments, players and passcodes are completely separate.</p>' +
    '<p>To see every club, open <b>All clubs on DinkCup</b> at the bottom of the home screen (or go to <b>' + esc(location.host) + '</b>). Some clubs aren\u2019t listed there; you reach them only by their link.</p>' +
    '<p>Passcodes belong to one club. Your club\u2019s organizer passcode doesn\u2019t work anywhere else, and your phone keeps it only for this club.</p>');
  if (DC.org) h += sec("Club players (organizers)", '<p>Every club keeps one list of its players. Tap <b>Organizer sign in</b> on the club\u2019s home screen and enter the organizer passcode: <b>+ Create tournament</b>, <b>Club players</b> and <b>Club waiver</b> appear. Players never see them. <b>Organizer: sign out</b> at the bottom of the home screen signs you out.</p>' +
    '<p>Players are added automatically when they register, join a waitlist or are put on a team. Names are matched ignoring capitals and accents, so \u201cJos\u00e9 Castillo\u201d and \u201cjose castillo\u201d are one player. When registering, players see matching names as they type; picking one keeps the spelling consistent.</p>' +
    '<p>For each player you can keep email, phone, an emergency contact and a skill rating (1.0 to 8.0). Only organizers see these. Nothing is copied in automatically: each player\u2019s page lists what they typed on their signed waivers, newest first, and <b>Use these</b> fills the form for you to check and save. Waivers are still signed once per tournament.</p>' +
    '<p><b>Possible duplicates</b> (for example \u201cSandra\u201d and \u201cSandra Hernandez\u201d) are listed at the top: <b>Keep</b> one name and everything moves to it, including teams, waitlists, waivers and past results, or tap <b>Not the same</b>. Renaming a player changes the name everywhere too. Players who are on a team can\u2019t be deleted; merge them instead.</p><p><b>Score card:</b> open a player and tap <b>Score card</b> for their stats over every tournament in the club: win rate and record, titles and placings, games and points, close games, group play against playoffs, the last 10 results, partners and opponents, and their tournament history. <b>Share with player</b> sends them a link to the same card; it shows results only, never contact details. Players can also find their own card: <b>Player stats</b> on the club\u2019s home page (search your name) and <b>My score card</b> on a tournament\u2019s Me tab. To keep cards private, tap <b>Make private</b> under Club players: then only organizers and people with a shared card link can open them.</p><p><b>Join link:</b> Club players shows a link to send your players. They add themselves with their name, phone and, optionally, emergency contact and skill rating, confirming their email with a 6-digit code. New players appear under <b>Players to review</b> (Keep, Fix or merge, Delete). If the name is already on the list, nothing changes until you open the player and tap <b>Use these details</b>.</p>');
  h += sec("Finding your tournament", '<p>The home screen lists every open tournament. Tap one to open it. Past tournaments are under <b>Archived</b>, newest first.</p>' +
    '<p>Each tournament can have its own <b>theme</b>, so its pages may look different (holiday colors, snow in the header…). The home screen always uses the standard look.</p>' +
    '<p>If a tournament has more than one division (e.g. Men’s Doubles and Mixed), the chips at the top switch between them. Most tabs can also show <b>All divisions</b> at once.</p>');
  h += sec("Elimination brackets", '<p>Pick <b>Elimination</b> as a division\u2019s format, then a <b>Bracket type</b>:</p><ul class="hlplist">' +
    '<li><b>Single elimination</b> \u2014 one loss and you\u2019re out. You can split a big field into several brackets.</li>' +
    '<li><b>With consolation</b> \u2014 one loss ends your run in the main draw, but everyone who loses their first match plays on in a <b>consolation bracket</b> for a consolation champion. Everyone gets at least two matches.</li>' +
    '<li><b>Double elimination</b> \u2014 nobody is out until they lose twice. A first loss drops you to the <b>losers bracket</b>; its champion meets the winners-bracket champion in the <b>final</b>. If the losers-bracket team wins that final, a <b>deciding match</b> follows (you can switch this off). Third place goes to the loser of the losers-bracket final.</li></ul>' +
    '<p>Entries are seeded in list order, and byes go to the top seeds automatically when the field isn\u2019t 4, 8, 16\u2026 The Bracket tab shows each bracket as a list or a tree.</p>');
  h += sec("Tournament day: check-in, TV display, partners, DUPR", '<p><b>Check-in:</b> in the tournament\u2019s \u22ef menu (or the Now tab), tap <b>Check-in</b> and tick each player as they arrive. Search a name, or show only who\u2019s <b>not here yet</b>. Turn on <b>Players check in from their phone</b> and the Me tab gets an \u201cI\u2019m here\u201d button. Scorers can tick people in too.</p>' +
    '<p><b>TV display:</b> \u22ef menu \u2192 <b>TV display</b> opens a big-screen page for a clubhouse TV or laptop: each court\u2019s game, the next one, live scores and the latest results. It refreshes by itself; tap \u2715 to leave.</p>' +
    '<p><b>Looking for a partner:</b> on the Teams tab of a doubles division, players without a partner can post their name, a note and (if they want) a phone or email. Posts go away by themselves once that person registers; the poster or an organizer can remove one.</p>' +
    '<p><b>DUPR results file:</b> \u22ef menu \u2192 <b>DUPR results file</b> downloads every finished game as a CSV, with each player\u2019s DUPR ID from Club players (add it in the player\u2019s details). Upload it in your DUPR club under Matches \u2192 Add Matches \u2192 Import Matches via CSV; if DUPR\u2019s template has different columns, copy these across.</p>');
  h += sec("Players enter their own scores", '<p>This is optional, per tournament. Turn on <b>Player scoring</b> in the tournament setup, under Results passcode. Players then see <b>Enter score</b> under each of their games on the <b>Me</b> tab, send the score, and see \u201cwaiting for approval\u201d.</p>' +
    '<p>Each score waits on the <b>Now</b> tab under <b>Scores to approve</b>. The organizer or a scorer taps <b>Approve</b> (the score becomes official, and standings and game alerts move on) or <b>Reject</b>. To change a score, tap the game and enter the right one: scores entered with the organizer or results passcode count right away and replace the player\u2019s. With Player scoring off (the default), scores are entered at the desk only, as before.</p>');
  h += sec("Game alerts and messages", '<p><b>Players:</b> on the <b>Me</b> tab, pick your name and tap <b>Alert me when I\u2019m up</b>. Your phone then gets a notification when you\u2019re <b>on deck</b> (next on a court) and when it\u2019s <b>your turn</b>. <b>Send me a test</b> checks that alerts show on your phone. On iPhone, first tap <b>Share</b> and <b>Add to Home Screen</b>, then open DinkCup from the new icon: iPhones only show alerts from Home Screen apps.</p>' +
    '<p><b>Organizers:</b> on the <b>Now</b> tab, tap <b>Start game alerts</b> when play begins. Alerts follow the courts and running order on the Now tab and the scores you enter; each alert goes out once. Tap <b>Stop alerts</b> at the end of the day. <b>Message players</b> sends an email and/or a phone alert to everyone, one division or the waitlist. Emails come from signed waivers and Club players, and replies go to the tournament\u2019s contact email.</p>');
  h += sec("Your games (Me tab)", '<p>Open the <b>Me</b> tab and pick your name. Your phone remembers it for this tournament. You’ll see, across every division you play in:</p><ul class="hlplist">' +
    '<li><b>Up next</b> or <b>On court now</b> — the game number, court, opponents, partner, and how many games are ahead of yours.</li>' +
    '<li><b>Your record</b> — wins and losses, win rate, share of points won, average margin, sets won (best-of-3), best win, closest game and streaks.</li>' +
    '<li><b>Standing</b> — your place in the group table (your row highlighted) and whether you’re in a semifinal spot right now, qualified, out, or on the podium. In single elimination it shows how far you’ve gone and which game you play next if you win. In individual round robin it shows your rank and your record with each partner.</li>' +
    '<li><b>Your games</b> — every game you have, in running order, with court and result (W/L and scores).</li></ul>');
  h += sec("Tournament formats", '<ul class="hlplist">' +
    '<li><b>Pool play</b> — teams play a round robin in groups (once, or two or three times if the organizer chose so); the top teams can advance to semifinals, an optional third-place match and a final.</li>' +
    '<li><b>Single elimination</b> — a straight knockout bracket. Lose once and you’re out. There may be a third-place match.</li>' +
    '<li><b>Individual round robin</b> — you register alone. Each round you get a different partner and opponents, and you’re ranked on your own results.</li></ul>');
  h += sec("Registering", '<p>On the <b>Teams</b> tab (<b>Players</b> in individual round robin), if a division has room you’ll see a registration box. Enter your name — plus your partner and team name for doubles — and tap <b>Register</b>. No passcode needed.</p>' +
    '<p>Once the division is full, the box becomes a <b>Waitlist</b>. You’re listed by position (#1, #2…) and moved in, in order, if a spot opens. If registration is closed, the box doesn’t appear.</p>' +
    '<p>Made a typo? Ask the tournament director — corrections need the organizer passcode.</p>');
  if (DC.org) h += sec("Club waiver (organizers)", '<p>Each club has a standard waiver. Tap <b>Organizer sign in</b> on the home screen, then <b>Club waiver</b>, to change it. {tournament}, {organizer} and {venue} fill in automatically.</p>' +
    '<p>Every tournament uses the club\u2019s waiver unless you choose <b>Own text for this tournament</b> in Edit setup \u2192 Registration. Players still sign once for each tournament.</p>' +
    '<p>A tournament\u2019s waiver is locked in when its first player signs, so changing the club waiver later never changes what someone already signed.</p>');
  h += sec("Signing the waiver", '<p>If the tournament requires a waiver, <b>every player signs their own</b> — partners sign separately. Right after you register, the waiver opens automatically; when you’re done, tap <b>Sign for [partner]</b> to hand the phone over.</p>' +
    '<p>You can also sign any time from the <b>Sign waiver</b> button on the Teams tab, or from the waiver link the director sends. Pick your name, enter your email, phone and an emergency contact, type your full name as your signature and tick <b>I agree</b>.</p>' +
    '<p>Under 18? Choose <b>Under 18</b> — a parent or legal guardian must sign. On the Teams tab, a ✓ next to a name means signed; a <b>waiver</b> tag means still to sign. Your contact details are only visible to the director.</p>');
  h += sec("The tabs", '<ul class="hlplist">' +
    '<li><b>Now</b> — games on court, what’s up next with its court, and the latest results. Filter by division or court.</li>' +
    '<li><b>Me</b> — your own games, standing and stats (see above).</li>' +
    '<li><b>Order</b> — the full running order across every court, with game number, court and status (<b>Open</b> / <b>Live</b> / <b>Finished</b>). Search your name, then tap <b>Apply</b>; <b>Reset</b> shows everyone again.</li>' +
    '<li><b>Groups</b> — group standings (wins, losses, point differential) and every group game. Highlighted rows are advancing.</li>' +
    '<li><b>Bracket</b> — the knockout stage, including the third-place match if there is one. The champion is announced once the final is played.</li>' +
    '<li><b>Rounds</b> and <b>Standings</b> (individual round robin) — who you play with and against each round, plus who sits out. Players are ranked by wins, then losses, then point differential, then points won.</li>' +
    '<li><b>Teams</b> — every entry and its players, waiver status, registration and waitlist.</li>' +
    '<li><b>Recap</b> — podium, the numbers and the final standings.</li>' +
    '<li><b>Say</b> — leave a comment for everyone at the event. No passcode needed. The tournament director is emailed a copy.</li>' +
    '<li><b>Info</b> — date and time, the tournament director, venue address (tap it for Google Maps), contact phone and email (tap to call or write), and entry fee.</li></ul>' +
    '<p>Formats only show the tabs they use. Pool play without a knockout has no Bracket, and single elimination has no Groups.</p>');
  h += sec("Order of play and courts", '<p>Games don’t start at fixed times — they run in the order shown on the Order tab as courts free up. Watch <b>Up next</b> on the Now tab, or your own <b>Me</b> tab, so you’re ready when your court opens.</p>' +
    '<p>The automatic order is <b>planned on the courts</b>. It estimates how long each game takes from its scoring (about 13 minutes to 11, 19 minutes to 15, 35 minutes best of 3) and fills each court as it frees up, aiming to:</p><ul class="hlplist">' +
    '<li><b>Give everyone a rest</b> — at least one game off between your games. Someone playing in two divisions counts as one person.</li>' +
    '<li><b>Mix the divisions</b> — each court switches to a different division when another one can use it.</li>' +
    '<li><b>Finish early</b> — courts are kept busy so the day ends as soon as possible.</li></ul>' +
    '<p>When these clash, a back-to-back game is only accepted if avoiding it would make the day more than about 10 minutes longer. By default all group play comes before semifinals, third place and finals, the order <b>restarts on each date</b>, and a division with a later start time isn\u2019t scheduled before it. The organizer can instead run <b>one division at a time</b>.</p>' +
    '<p>Each game goes to the court that frees up first among the courts its division may use. A division limited to certain courts only ever plays on those. Times are estimates: games start as courts actually free up.</p>');
  h += sec("Entering results (scorekeepers)", '<p>Tap a game and enter the scores. When asked, type the tournament’s <b>results passcode</b> (the organizer gives it to you) and tap <b>Enter</b>. It works for this tournament only, and your phone remembers it until you close the browser.</p>' +
    '<p>To fix a score, open the game again, change it and save. To undo a game, clear both scores. The results passcode can’t change setup, registration, the draw, waivers, courts or the order of play.</p>');
  h += sec("Passcodes", '<ul class="hlplist">' +
    '<li><b>Typing it</b> — passcodes are 4 to 12 digits. A dot appears for each digit; tap <b>Enter</b> when done. On a computer you can type the digits and press Enter. <b>Delete</b> removes the last digit; <b>CLOSE</b> cancels.</li>' +
    '<li><b>Organizer passcode</b> — unlocks everything. It is kept on the server (the site\u2019s Vercel settings), never in the page, so only the site owner can change it. Don\u2019t give it to scorekeepers.</li>' +
    '<li><b>Results passcode</b> — set per tournament in setup. It only enters and clears scores for that tournament.</li>' +
    '<li><b>Too many wrong tries</b> — after 10 wrong passcodes, that phone has to wait 15 minutes (<b>Too many wrong passcodes</b>). After 50 wrong tries in an hour, a tournament\u2019s results passcode pauses for everyone; the organizer passcode keeps working.</li></ul>');
  h += sec("Organizers · tournament setup", '<p>The organizer passcode unlocks everything. Setup is split into tabs; one <b>Save</b> button saves them all, <b>Entries →</b> opens the entry list, and the <b>‹</b> arrow leaves (it asks first if you have unsaved changes).</p><ul class="hlplist">' +
    '<li><b>General</b> — name, director, start and end dates and times, results passcode (4 to 12 digits, different from the organizer passcode; leave blank so only you can enter scores) and <b>theme</b>. Also <b>Manage event types</b>, <b>Manage directors</b> and <b>Manage themes</b>. (The organizer passcode isn\u2019t set here — see <b>Passcodes</b>.)</li>' +
    '<li><b>Venue &amp; contact</b> — address, city, state, zip, contact phone and email.</li>' +
    '<li><b>Registration</b> — registration on/off, entry fee, whether a team name is required, and the player waiver. A standard pickleball waiver is pre-filled; edit it and have it reviewed for your state. <b>Restore standard text</b> brings back the default.</li>' +
    '<li><b>Courts &amp; order</b> — number of courts and their names, and the <b>game order</b>: <b>alternate divisions</b> (planned on the courts, as described in <b>Order of play and courts</b>) or one division at a time; division priority as listed or by start time; restart on each date or one sequence; stages together or each division at its own pace. Changing these rebuilds the running order when you save. Here you can also <b>Regenerate game numbers</b> from the running order.</li>' +
    '<li><b>Divisions</b> — add divisions, pick each one’s event type (or <b>+ Add event type</b>), format, scoring, date and time, size, and the <b>courts it may use</b> (all courts, or any mix; courts can be shared between divisions).</li></ul>');
  h += sec("Organizers · master lists", '<ul class="hlplist">' +
    '<li><b>Tournament directors</b> — first name, last name and email. Pick one in setup or tap <b>+ Add a new tournament director</b> without leaving setup. A director assigned to a tournament can’t be deleted.</li>' +
    '<li><b>Event types</b> — the division names you reuse (e.g. Mixed Doubles 3.5+), singles or doubles.</li>' +
    '<li><b>Themes</b> — the colors of a tournament’s pages. <b>Classic</b> is the built-in default and every new tournament starts with it. Tap <b>+ New theme</b>, start from a preset (Holidays, Winter, Spring, Summer, Halloween, Stars &amp; stripes) or pick your own header, main, accent and background colors, and add a header pattern (snow, candy cane, confetti, stars). The page previews it live. A theme used by a tournament can’t be deleted.</li></ul>');
  h += sec("Organizers · during the event", '<ul class="hlplist">' +
    '<li><b>Running order</b> — on the Order tab, move a game up or down (it stays within its day and stage), or tap <b>Rebuild automatic order</b> to plan it again; games already played or on court stay at the top. Under the button you\u2019ll see the <b>estimated playing time</b> and how many pool games are still back to back, which also updates after a manual move.</li>' +
    '<li><b>Courts</b> — tap a game’s court chip to pick another court or go back to automatic. Courts not assigned to that division are greyed out.</li>' +
    '<li><b>Game numbers</b> — after moving games or rebuilding the order, tap <b>Renumber games to match this order</b> on the Order tab so games are numbered 1, 2, 3\u2026 in the running order. It shows only when the numbers no longer match.</li>' +
    '<li><b>Printable score sheets</b> — from the Order tab.</li>' +
    '<li><b>Inter-club tournaments</b> — a club marked inter-club by the DinkCup administrator plays tournaments between its member clubs. Every team picks the club it plays for; both players must come from that club (players on no club\u2019s list pick the club they play for, and are added to that club\u2019s player list as <b>New</b>, for its organizers to keep, fix or delete under Club players). Name suggestions come from that club\u2019s player list. Registration puts teams of the same club in different pools where it can, and <b>Redistribute pools</b> in setup does the same. The <b>Clubs</b> tab adds up each club\u2019s points: placings 1st\u20134th in every division plus points per match won (set under Edit setup \u2192 Club scoring), and names the winning club once every division is decided.</li>' +
    '<li><b>Club vs. club</b> \u2014 in an inter-club tournament, pick <b>Club vs. club</b> as a division\u2019s format (Edit setup \u2192 Divisions \u2192 Format). Every pair then plays every pair from the other club(s), never their own club, in one group with no pools to arrange. Setup shows how many games that makes. Players can still register themselves, and new pairs join the schedule by themselves. For a pure club match, set Club scoring to 0 for placings and 1 per win: the Clubs tab then counts the wins.</li>' +
    '<li><b>Signing a waiver</b> — each player signs with their own name as registered (a parent signs with their own name for a minor), and confirms their email with a 6-digit code sent to it. No email on the phone? Sign in as organizer at the desk: the code is then not needed, so check the player is there in person. If the email or phone is already on file for another player, the signer confirms it is shared and the waiver shows <b>Check contacts</b> in the records.</li>' +
    '<li><b>Waiver records</b> — from the ⋯ menu or the Teams tab. See who hasn’t signed, every signature with contact and emergency details, and the date and time. Mark <b>Paper</b> for a paper waiver signed at the desk, or <b>Reset</b> to let a player sign again. <b>Copy link</b>, <b>Download CSV</b> or <b>Print</b>.</li>' +
    '<li><b>Teams &amp; players by division</b> — from the ⋯ menu (or <b>Printable team list</b> on the Teams tab), grouped by division and pool with waiver status.</li>' +
    '<li><b>Individual round robin</b> — set the rounds and games per player, then tap <b>Draw matches</b>. If players change, <b>Reshuffle</b> clears all scores and redraws.</li>' +
    '<li><b>Manage</b> — edit entries and groups, move people off the waitlist, override who qualifies, and share invitations.</li>' +
    '<li><b>Tournament menu (⋯)</b> — edit setup, duplicate, set as default, lock/unlock, archive or delete.</li></ul>' +
    '<p>A <b>Sync</b> or <b>Retry</b> badge at the top means changes are saving or the connection dropped. No badge means you’re up to date.</p>');
  h += sec("Organizers · limits, privacy and backups", '<ul class="hlplist">' +
    '<li><b>Forms anyone can use</b> are limited per phone or network, per 10 minutes: 8 registrations or waitlist entries, 6 comments and 30 waiver signatures and 10 waiver code requests. A code goes to the same email at most 4 times an hour. Past that, players see <b>Too many requests from this device</b> and wait a few minutes. Players on the same Wi-Fi count as one, so at a busy check-in desk, enter registrations yourself with the organizer passcode — organizers are never limited.</li>' +
    '<li><b>Comment emails</b> — the director gets at most 30 comment emails an hour; every comment still appears on the Say tab.</li>' +
    '<li><b>Private details</b> — players\u2019 contact and emergency details, results passcodes and directors\u2019 email addresses are only shown to the organizer.</li>' +
    '<li><b>Nothing is lost when two people save at once</b> — the second save waits its turn. On a very busy moment you may see <b>Busy \u2014 please try again</b>.</li>' +
    '<li><b>Backups</b> — one copy of all tournaments is kept each day for 30 days. The site owner can restore one (steps in the project README).</li>' +
    '<li><b>Preview links</b> — test copies of the site from Vercel show the live tournaments but can\u2019t save anything.</li></ul>');
  h += '<div class="pad"></div>';
  return h;
}

// ---- printable team / player list ------------------------------------------
function viewRoster() {
  var t = tour();
  if (!t) return viewHome();
  var cur = ev(), all = S.rosAll !== false, evs = evsOf(t);
  var list = all ? evs : evs.filter(function (x) { return cur && x.id === cur.id; });
  var scope = all ? "All divisions" : typeName(cur && cur.eventTypeId);
  var total = 0;
  list.forEach(function (x) { total += (x.teams || []).length; });

  var h = '<div class="hd noprint"><button class="back" data-act="backroster">‹</button>' +
    '<div class="hdmain"><h1>Teams by division</h1><div class="sub">' + esc(scope) + '</div></div></div>';
  h += '<div class="fnote top noprint">Every team and its players, grouped by division and pool. Print it for the registration desk.</div>';
  if (evs.length > 1) {
    h += '<div class="noprint">' + divPick(evs, all ? "all" : (cur && cur.id), true).replace('data-divpick="1"', 'data-divpick="ros"') + '</div>';
  }
  h += '<div class="facts noprint"><button class="fbtn ghost" data-act="backroster">Back</button><button class="fbtn" data-act="doprint">Print</button></div>';

  h += '<div class="psheet"><div class="phead"><div><div class="pt">' + esc(t.name) + '</div>' +
    '<div class="ps">' + esc(when(t)) + (t.director ? ' · TD: ' + esc(t.director) : '') + '</div></div>' +
    '<div class="ps r">' + total + ' entr' + (total === 1 ? 'y' : 'ies') + '<br>' + esc(scope) + '</div></div>';

  if (!total) {
    h += '<div class="empty">No entries yet.</div></div><div class="pad noprint"></div>';
    return h;
  }
  list.forEach(function (x) {
    var single = evSingle(x), teams = x.teams || [], pc = Math.max(1, x.poolCount || 1);
    h += '<div class="rsec"><div class="rh"><b>' + esc(typeName(x.eventTypeId)) + '</b>' +
      '<span>' + esc(when(x)) + ' · ' + teams.length + ' ' + (single ? 'player' : 'team') + (teams.length === 1 ? '' : 's') + '</span></div>';
    if (!teams.length) { h += '<div class="rnone">No entries yet.</div></div>'; return; }
    var pi, k = 0;
    for (pi = 0; pi < pc; pi++) {
      var inPool = teams.filter(function (q) { return (q.pool || 0) === pi; });
      if (!inPool.length) continue;
      if (pc > 1) h += '<div class="rpool">' + (x.format === "elim" ? 'Bracket ' : 'Group ') + L(pi) + '</div>';
      inPool.forEach(function (q) {
        k++;
        h += '<div class="rrow"><div class="rn">' + k + '</div>' +
          '<div class="rt">' + esc(q.name) + '</div>' +
          '<div class="rp">' + (q.players && q.players.length ? wvNames(t, q.players) : '—') + '</div>' +
          '<div class="rc">Paid ____</div></div>';
      });
    }
    var wq = x.waitlist || [];
    if (wq.length) {
      h += '<div class="rpool">Waitlist</div>';
      wq.forEach(function (q, wi) {
        h += '<div class="rrow"><div class="rn">W' + (wi + 1) + '</div>' +
          '<div class="rt">' + esc(q.name) + '</div>' +
          '<div class="rp">' + esc(players(q.players) || '—') + '</div>' +
          '<div class="rc">Waiting</div></div>';
      });
    }
    h += '</div>';
  });
  h += '<div class="pfoot">Check each player in at the desk and initial the line. Corrections go through the organizer on the Teams page.</div>';
  h += '</div><div class="pad noprint"></div>';
  return h;
}

// ---- printable blank score sheets ------------------------------------------
function viewPrint() {
  var t = tour();
  if (!t) return viewHome();
  var all = S.schedAll !== false, cur = ev();
  var list = TModel.master(t);
  if (!all && cur) list = list.filter(function (r) { return r.ev.id === cur.id; });
  var scope = all ? "All events" : typeName(cur && cur.eventTypeId);
  var h = '<div class="hd noprint"><button class="back" data-act="backsched">‹</button>' +
    '<div class="hdmain"><h1>Score sheets</h1><div class="sub">Blank · ' + esc(scope) + '</div></div></div>';
  h += '<div class="fnote top noprint">One line per match, in court order, with empty boxes to write the score. This sheet follows the filter set on the Order tab — currently <b>' + esc(scope) + '</b>. Print it, keep it at the table, then type the results in afterwards.</div>';
  h += '<div class="facts noprint"><button class="fbtn ghost" data-act="backsched">Back</button><button class="fbtn" data-act="doprint">Print</button></div>';

  h += '<div class="psheet"><div class="phead"><div><div class="pt">' + esc(t.name) + '</div>' +
    '<div class="ps">' + esc(when(t)) + (t.director ? ' · TD: ' + esc(t.director) : '') + (all ? '' : ' · ' + esc(scope)) + '</div></div>' +
    '<div class="ps r">' + list.length + ' matches<br>Sheet of ____</div></div>';

  if (!list.length) {
    h += '<div class="empty">No matches scheduled' + (all ? '' : ' for ' + esc(scope)) + ' yet.</div></div><div class="pad"></div>';
    return h;
  }

  list.forEach(function (r, i) {
    var m = r.m, games = TModel.fmt(m.fmtKey).games;
    var find = function (name) { return (r.ev.teams || []).filter(function (x) { return x.name === name; })[0]; };
    var pl = function (name) { var x = find(name); return x ? players(x.players) : ""; };
    var boxes = '';
    for (var g = 0; g < games; g++) boxes += '<i></i>';
    h += '<div class="prow"><div class="pno">' + (i + 1) + '</div>' +
      '<div class="pmid">' +
        '<div class="pev">' + esc(typeName(r.ev.eventTypeId)) + ' · ' + esc(m.stageLabel) + '</div>' +
        '<div class="pteam"><span>' + esc(m.ready ? m.teamA : (m.seedA || m.teamA)) + (pl(m.teamA) ? ' <small>· ' + esc(pl(m.teamA)) + '</small>' : '') + '</span><div class="pbx">' + boxes + '</div></div>' +
        '<div class="pteam"><span>' + esc(m.ready ? m.teamB : (m.seedB || m.teamB)) + (pl(m.teamB) ? ' <small>· ' + esc(pl(m.teamB)) + '</small>' : '') + '</span><div class="pbx">' + boxes + '</div></div>' +
      '</div>' +
      '<div class="pmeta"><b>' + esc(TModel.fmtLabel(m.fmtKey)) + '</b>' + (r.courtName ? '<span>Court · <b>' + esc(r.courtName) + '</b></span>' : '<span>Court ____</span>') + '<span>Time ____</span><span>Initials ____</span></div>' +
    '</div>';
  });
  h += '<div class="pfoot">Winner circles their own score. Both teams initial the line before leaving the court.</div>';
  h += '</div><div class="pad noprint"></div>';
  return h;
}

// Division dropdown used on Order / Groups / Bracket / Teams.
function divPick(evs, sel, withAll) {
  return '<div class="nowf"><label><span>Division</span><select data-divpick="1">' +
    (withAll ? '<option value="all"' + (sel === "all" ? ' selected' : '') + '>All divisions</option>' : '') +
    evs.map(function (x) { return '<option value="' + esc(x.id) + '"' + (sel === x.id ? ' selected' : '') + '>' + esc(typeName(x.eventTypeId)) + '</option>'; }).join('') +
    '</select></label></div>';
}

// ---- court order (all events, one sequence) --------------------------------
function tabSched(t, cur, v) {
  var full = TModel.master(t), evs = evsOf(t), all = S.schedAll !== false;
  var list = all ? full : full.filter(function (r) { return r.ev.id === cur.id; });
  var played = list.filter(function (r) { return r.m.status === "done"; }).length;
  var h = '<div class="bar"><h2>Court order</h2><div class="meta">' + played + ' of ' + list.length + ' played</div></div>';
  h += '<div class="fnote top">Every event shares the same courts, so this is the single running order for the whole tournament. Numbers are the tournament-wide court position. Move a match up or down to change the sequence — organizer passcode required.</div>';
  if (evs.length > 1) {
    h += divPick(evs, all ? "all" : cur.id, true);
  }
  var q = S.schedQ || "";
  h += '<div class="qfilter"><input type="text" data-field="schedQ" value="' + esc(q) + '" placeholder="Find a team or player…">' +
    '<button class="qapply" data-act="schedqapply">Apply</button>' +
    (q ? '<button class="qreset" data-act="schedqreset">Reset</button>' : '') + '</div>';
  h += '<button class="fbtn ghost wide" data-act="autosort">Rebuild automatic order</button>';
  // Estimate from the planner's simulation (typical game lengths per format).
  var estEnd = 0, b2b = 0;
  full.forEach(function (r) { if (r.estEnd > estEnd) estEnd = r.estEnd; if (r.backToBack && r.stageRank === 0 && r.m.status !== "done") b2b++; });
  if (full.length) {
    var hrs = Math.floor(estEnd / 60), mins = Math.round(estEnd % 60);
    h += '<div class="fnote">Estimated playing time' + (TModel.seqOf(t).byDay && Object.keys(full.reduce(function (o, r) { o[r.day] = 1; return o; }, {})).length > 1 ? ' (longest day)' : '') + ': about ' +
      (hrs ? hrs + ' h ' : '') + mins + ' min, using typical game lengths. ' +
      (b2b ? b2b + ' pool game' + (b2b === 1 ? '' : 's') + ' still back to back.' : 'No pool games back to back.') + '</div>';
  }
  // Game numbers: renumber right here after moving games, instead of going to Edit setup.
  var outOfStep = full.some(function (r, i) { return r.m.no !== i + 1; });
  if (full.length) h += outOfStep
    ? '<button class="fbtn wide" data-act="renumber">Renumber games to match this order</button>' +
      '<div class="fnote">Game numbers no longer follow this running order. Renumbering sets them 1, 2, 3\u2026 across the whole tournament in this order (organizer passcode).</div>'
    : '<div class="fnote">\u2713 Game numbers follow this running order.</div>';
  h += '<button class="fbtn ghost wide" data-act="openprint">⎙ Printable score sheets</button>';
  var findTeam = function (evTeams, name) { return (evTeams || []).filter(function (x) { return x.name === name; })[0]; };
  list.forEach(function (r) {
    var ta = findTeam(r.ev.teams, r.m.teamA), tb = findTeam(r.ev.teams, r.m.teamB);
    r.playersA = ta ? players(ta.players) : "";
    r.playersB = tb ? players(tb.players) : "";
  });
  if (q) {
    var ql = q.toLowerCase();
    list = list.filter(function (r) {
      return (r.m.teamA + " " + r.m.teamB + " " + r.playersA + " " + r.playersB).toLowerCase().indexOf(ql) !== -1;
    });
  }
  if (!list.length) return h + '<div class="empty">' + (q ? 'No matches found for “' + esc(q) + '”.' : 'No matches scheduled yet.') + '</div><div class="pad"></div>';
  h += '<div class="lbl rule">Running order</div>';
  list.forEach(function (r) {
    var m = r.m, i = r.court - 1, tappable = m.ready && !t.locked;
    var crt = r.courtName
      ? (t.locked
        ? '<span class="cch' + (r.courtManual ? ' man' : '') + '">' + esc(r.courtName) + '</span>'
        : '<button class="cch' + (r.courtManual ? ' man' : '') + '" data-act="courtpick" data-val="' + r.key + '">' + esc(r.courtName) + '</button>')
      : '';
    var cls = "srow" + (m.status === "done" ? " done" : "") + (m.status === "live" ? " onair" : "") + (r.courtName ? " hascrt" : "");
    h += '<div class="' + cls + '" data-row="' + i + '">' + (t.locked ? '<div class="sno">' + r.court + '</div>' : '<div class="sno grip" data-drag="' + i + '" title="Drag to move"><span>' + r.court + '</span><i aria-hidden="true">⋮⋮</i></div>') +
      '<' + (tappable ? 'button' : 'div') + ' class="sbody"' + (tappable ? ' data-act="schedscore" data-val="' + r.key + '"' : '') + '>' +
        '<div class="stop"><span class="chip ev">' + esc(typeName(r.ev.eventTypeId)) + '</span>' +
        '<span class="sgno">Game #' + m.no + '</span>' +
        '<span class="sstage">' + esc(m.stageLabel) + '</span>' +
        '<span class="stat ' + (m.status === "done" ? 'fin' : m.status === "live" ? 'liv' : 'opn') + '">' +
          (m.status === "done" ? 'Finished' : m.status === "live" ? 'Live' : 'Open') + '</span></div>' +
        '<div class="steams">' + esc(m.teamA) + ' <i>v</i> ' + esc(m.teamB) + '</div>' +
        (r.playersA || r.playersB ? '<div class="splayers">' + esc(r.playersA || '—') + ' <i>v</i> ' + esc(r.playersB || '—') + '</div>' : '') +
        '<div class="sscore' + (m.status === "live" ? ' on' : '') + '">' + (m.status === "upcoming" ? esc(shortWhen(r.ev)) : m.scoreLine + (m.status === "live" ? ' · live' : '')) + '</div>' +
      '</' + (tappable ? 'button' : 'div') + '>' +
      (crt ? '<div class="scrt">' + crt + '</div>' : '') +
      '<div class="smove">' +
        '<button class="mvb" data-act="mvup" data-val="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">▲</button>' +
        '<button class="mvb" data-act="mvdn" data-val="' + i + '"' + (i === full.length - 1 ? ' disabled' : '') + ' aria-label="Move down">▼</button>' +
      '</div></div>';
  });
  if (evs.length > 1) {
    h += '<div class="empty small">' + (all
      ? 'Automatic order alternates between the ' + evs.length + ' events round by round, then runs the semifinals, third-place matches and finals.'
      : 'Showing ' + esc(typeName(cur.eventTypeId)) + ' only — the numbers are still this match’s place in the whole tournament, and moving one swaps it with its tournament-wide neighbour.') + '</div>';
  }
  if (!t.locked) {
    h += '<div class="empty small">Drag a game by its number to move it, or use ▲ ▼. Games stay within their day and stage.</div>';
  }
  return h + '<div class="pad"></div>';
}

function tabGroups(t, e, v) {
  var evs = evsOf(t), all = S.grpAll !== false;
  var h = "";
  var show = (all ? evs : [e]);
  show.forEach(function (x) {
    var xv = x.id === e.id ? v : TModel.build(x);
    if (evs.length > 1) {
      h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(x.eventTypeId)) + '</span>' +
        '<span>' + xv.done.length + ' of ' + xv.scheduled + ' played</span></div>';
    }
    h += '<div class="gwrap">';
    xv.tables.forEach(function (rows, pi) {
      var pg = xv.pool.filter(function (m) { return m.pool === pi; });
      var played = pg.filter(function (m) { return m.status === "done"; }).length;
      h += '<div class="gblock">';
      h += '<div class="bar"><h2>' + (xv.tables.length > 1 ? 'Group ' + L(pi) : 'Standings') + '</h2><div class="meta">' + played + ' of ' + pg.length + ' played</div></div>';
      h += '<div class="sthead"><div>#</div><div>Team</div><div class="r">W</div><div class="r">L</div><div class="r">Diff</div></div>';
      rows.forEach(function (r) {
        h += '<div class="strow' + (advances(x, xv, pi, r.pos) ? " adv" : "") + '"><div class="p">' + r.pos + '</div>' +
          '<div class="t">' + esc(r.team) + (players(r.players) ? '<span class="mp">' + esc(players(r.players)) + '</span>' : '') + '</div>' +
          '<div class="w">' + r.w + '</div><div class="l">' + r.l + '</div><div class="d">' + r.diff + '</div></div>';
      });
      h += '<div class="lbl">' + (xv.tables.length > 1 ? 'Group ' + L(pi) + ' matches' : 'Matches') + '</div>';
      pg.forEach(function (m) { h += matchRow(m, "mrow", x.id === e.id ? null : x.id, x.teams); });
      h += '</div>';
    });
    h += '</div>';
  });
  return h + '<div class="pad"></div>';
}
function advances(e, v, poolIndex, pos) {
  if (!e.knockout) return pos === 1;
  var n = v.tables.length;
  if (n === 1) return pos <= 4;
  if (n === 2) return pos <= 2;
  return pos === 1;
}

function tabBracket(t, e, v) {
  var evs = evsOf(t);
  if (evs.length < 2 || S.brkAll === false) return tabBracketOne(t, e, v);
  var list = evs.filter(function (x) { return x.format === "elim" || (x.format !== "mixer" && x.knockout); });
  if (!list.length) return '<div class="empty">No division has a bracket.</div><div class="pad"></div>';
  var h = "";
  list.forEach(function (x) {
    var xv = x.id === e.id ? v : TModel.build(x);
    var body = tabBracketOne(t, x, xv).split('<div class="pad"></div>').join('');
    if (x.id !== e.id) body = body.split('data-act="score" data-val="').join('data-act="scoreev" data-val="' + x.id + '|');
    h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(x.eventTypeId)) + '</span><span>' + xv.done.length + ' of ' + xv.scheduled + ' played</span></div>' + body;
  });
  return h + '<div class="pad"></div>';
}
function tabBracketOne(t, e, v) {
  if (e.format === "elim") return tabElim(t, e, v);
  var ko = v.ko;
  if (!ko) return '<div class="bar"><h2>Knockout</h2></div><div class="empty">This event is pool play only — the winner is top of the table.</div>';
  var h = '<div class="bar"><h2>Knockout</h2><div class="meta">' + (ko.seeded ? "Seeded" : "Awaiting pool results") + '</div></div>';
  h += '<div class="lbl">Semifinals · ' + TModel.fmtLabel(e.koFormat) + '</div>';
  h += '<div class="kowrap">' + koCardEditable(t, e, ko.sf[0], "sf1a", "sf1b") + koCardEditable(t, e, ko.sf[1], "sf2a", "sf2b") + '</div>';
  if (ko.bronze) h += '<div class="lbl rule">Third place · ' + TModel.fmtLabel(e.koFormat) + '</div>' + koCard(t, ko.bronze, null, e.teams);
  if (ko.third) h += '<div class="award">Third place · ' + esc(ko.third) + '</div>';
  h += '<div class="lbl rule">Final · ' + TModel.fmtLabel(e.finalFormat) + '</div>';
  h += koCard(t, ko.final, "fin", e.teams);
  if (ko.champ) h += '<div class="award gold">Champions · ' + esc(ko.champ) + '</div>';
  h += '<div class="empty small">' + knockoutBlurb({ knockout: true, poolCount: v.tables.length, thirdPlace: !!ko.bronze }) + '</div><div class="pad"></div>';
  return h;
}
function koCardEditable(t, e, m, slotAKey, slotBKey) {
  var ready = m.ready && !t.locked;
  var mkSide = function (name, slotKey, win, val, seed) {
    var editBtn = t.locked ? '' : '<button class="qpick" data-act="qualpick" data-val="' + e.id + '|' + slotKey + '|all">' + (name === "To be decided" ? "Assign" : "Change") + '</button>';
    return '<div class="s' + (win ? ' w' : '') + '"><div><div class="seed">' + esc(seed) + '</div><div><div class="tm">' + esc(name) + '</div>' + editBtn + '</div></div>' +
      (m.status === "upcoming" ? '<div></div>' : '<div class="num">' + val + '</div>') + '</div>';
  };
  var h = '<div class="sf"><div class="h">' + esc('Game #' + m.no + ' · ' + m.stageLabel + (m.multi ? ' · ' + TModel.fmtLabel(m.fmtKey) : '')) + '</div>' +
    mkSide(m.teamA, slotAKey, m.winner === m.teamA, m.multi ? m.winsA : m.scoreA, m.seedA) +
    mkSide(m.teamB, slotBKey, m.winner === m.teamB, m.multi ? m.winsB : m.scoreB, m.seedB);
  if (m.multi && m.status !== "upcoming") {
    h += '<div class="pips">' + m.games.map(function (g, i) {
      return '<span>G' + (i + 1) + ' ' + (g.status === "upcoming" ? "\u2013" : g.a + "\u2013" + g.b) + '</span>';
    }).join('') + '</div>';
  }
  if (ready) h += '<button class="qscore" data-act="score" data-val="' + m.id + '">Enter score \u2192</button>';
  return h + '</div>';
}

function koCard(t, m, cls, evTeams) {
  var tappable = m.ready && !t.locked;
  var tag = tappable ? 'button' : 'div', att = tappable ? ' data-act="score" data-val="' + m.id + '"' : '';
  var head = 'Game #' + m.no + ' · ' + m.stageLabel + (m.multi ? ' · ' + TModel.fmtLabel(m.fmtKey) : '') + (tappable ? ' · tap to score' : '');
  var find = function (name) { return (evTeams || []).filter(function (x) { return x.name === name; })[0]; };
  var line = function (name, seed, val, win) {
    var pl = find(name), pt = pl ? players(pl.players) : "";
    return '<div class="s' + (win ? ' w' : '') + '"><div><div class="seed">' + esc(seed) + '</div><div><div class="tm">' + esc(name) + '</div>' +
      (pt ? '<div class="tmp">' + esc(pt) + '</div>' : '') + '</div></div>' +
      (m.status === "upcoming" ? '<div></div>' : '<div class="num">' + val + '</div>') + '</div>';
  };
  var h = '<' + tag + ' class="sf ' + (cls || '') + '"' + att + '><div class="h">' + esc(head) + '</div>' +
    line(m.teamA, m.seedA, m.multi ? m.winsA : m.scoreA, m.winner === m.teamA) +
    line(m.teamB, m.seedB, m.multi ? m.winsB : m.scoreB, m.winner === m.teamB);
  if (m.multi && m.status !== "upcoming") {
    h += '<div class="glist">' + m.games.map(function (g, i) {
      return '<span>G' + (i + 1) + ' ' + (g.status === "upcoming" ? "–" : g.a + "–" + g.b) + '</span>';
    }).join('') + '</div>';
  }
  return h + '</' + tag + '>';
}

function qualCard(t, e, m, bracketCount, inB) {
  var ready = m.ready && !t.locked;
  var mkSide = function (name, slot, win, val, side) {
    var bIdx, slotKey, third;
    if (inB) { bIdx = inB.bi; slotKey = m.id + '-' + side; third = 'm' + inB.bi + ':' + m.roundRank; }
    else { bIdx = (slot - 1) % bracketCount; slotKey = 'b' + bIdx + '-r' + Math.floor((slot - 1) / bracketCount); third = bIdx; }
    var editBtn = t.locked ? '' : '<button class="qpick" data-act="qualpick" data-val="' + e.id + '|' + slotKey + '|' + third + '">' + (name === "To be decided" ? "Assign" : "Change") + '</button>';
    return '<div class="s' + (win ? ' w' : '') + '"><div><div class="tm">' + esc(name) + '</div>' + editBtn + '</div>' +
      (m.status === "upcoming" ? '<div></div>' : '<div class="num">' + val + '</div>') + '</div>';
  };
  var h = '<div class="sf"><div class="h">' + esc('Game #' + m.no + ' · ' + m.stageLabel) + '</div>' +
    mkSide(m.teamA, m.slotA, m.winner === m.teamA, m.multi ? m.winsA : m.scoreA, 'A') +
    mkSide(m.teamB, m.slotB, m.winner === m.teamB, m.multi ? m.winsB : m.scoreB, 'B');
  if (m.multi && m.status !== "upcoming") {
    h += '<div class="pips">' + m.games.map(function (g, i) {
      return '<span>G' + (i + 1) + ' ' + (g.status === "upcoming" ? "\u2013" : g.a + "\u2013" + g.b) + '</span>';
    }).join('') + '</div>';
  }
  if (ready) h += '<button class="qscore" data-act="score" data-val="' + m.id + '">Enter score \u2192</button>';
  return h + '</div>';
}

function qualSheet() {
  if (!S.qualPick) return "";
  var t = tour(); if (!t) return "";
  var parts = S.qualPick.split("|"), eid = parts[0], slotKey = parts[1], bRaw = parts[2];
  var e = (t.events || []).filter(function (x) { return x.id === eid; })[0]; if (!e) return "";
  var inRank = null;
  if (bRaw && bRaw.charAt(0) === 'm') { var mp = bRaw.slice(1).split(':'); bRaw = mp[0]; inRank = +mp[1]; }
  var bIdx = bRaw === "all" ? null : +bRaw;
  var teams = bIdx == null ? (e.teams || []) : (e.teams || []).filter(function (x) { return (x.pool || 0) === bIdx; });
  var cur = (e.qualOverride || {})[slotKey];
  var pick = function (val, label) {
    return '<button class="cpick' + (cur === val ? ' on' : '') + '" data-act="setqual" data-val="' + eid + '@@' + slotKey + '@@' + esc(val) + '">' + esc(label) + '</button>';
  };
  var gameBtns = "";
  if (bIdx != null) {
    var bv = TModel.build(e);
    (bv.elim || []).forEach(function (b, bj) {
      if (!b.matches.length) return;
      if (inRank != null && bj !== bIdx) return;
      var maxRk = inRank != null ? inRank - 1 : Math.max.apply(null, b.matches.map(function (m) { return m.roundRank; }));
      b.matches.filter(function (m) { return m.roundRank === maxRk; }).forEach(function (m) {
        gameBtns += pick('@W:' + m.id, 'Winner Game #' + m.no + ' \u00b7 ' + (m.winner || (m.teamA + ' vs ' + m.teamB)));
      });
    });
    teams = e.teams || [];
  }
  var btns = teams.map(function (x) { return pick(x.name, x.name); }).join('');
  var title = inRank != null ? "Assign \u00b7 " + (((TModel.build(e).all || []).filter(function (m) { return slotKey.indexOf(m.id + '-') === 0; })[0] || {}).stageLabel || "slot") : bIdx == null ? "Assign \u00b7 Semifinal" : "Assign \u00b7 Quarterfinal slot";
  return '<div class="back2" data-act="qualclose" data-back="1"><div class="sheet">' +
    '<div class="h"><b>' + title + '</b><button data-act="qualclose">CLOSE</button></div>' +
    '<div class="msg">' + (bIdx == null ? 'Pick which entry fills this slot.' : 'Pick the earlier game whose winner plays here, or place a team directly (e.g. a bye).') + '</div>' +
    (gameBtns ? '<div class="fsec"><div class="lbl" style="padding:0 0 6px">Winner of game</div><div class="cpicks">' + gameBtns + '</div></div>' : '') +
    '<div class="fsec">' + (gameBtns ? '<div class="lbl" style="padding:0 0 6px">Team</div>' : '') + '<div class="cpicks">' + (btns || '<div class="empty small">No entries yet.</div>') + '</div>' +
    '<div class="fnote">' + (cur
      ? 'Manually set. Reset to let the app fill it automatically.'
      : 'Not set \u2014 filled automatically' + (bIdx == null ? ' from pool standings.' : ' once the brackets finish their games.')) + '</div></div>' +
    (cur ? '<button class="rm" data-act="setqual" data-val="' + eid + '@@' + slotKey + '@@auto">Back to automatic</button>' : '') +
    '<div class="acts"><button class="lv" data-act="qualclose">Close</button></div></div></div>';
}

function elimTree(t, e, brackets, combined) {
  var sections = [];
  brackets.forEach(function (b, bi) {
    if (!b.matches.length) return;
    var byRound = {};
    b.matches.filter(notBronze).sort(byNo).forEach(function (m) { (byRound[m.roundRank] = byRound[m.roundRank] || []).push(m); });
    var rounds = Object.keys(byRound).map(Number).sort(function (x, y) { return x - y; }).map(function (rk) { return { title: byRound[rk][0].stageLabel.split(' \u00b7 ')[0], matches: byRound[rk], inB: rk > 1 ? { bi: bi } : null }; });
    sections.push({ label: brackets.length > 1 ? 'Bracket ' + TModel.POOL_LETTERS[bi] : null, rounds: rounds, bronze: b.matches.filter(isBronze)[0] });
  });
  if (combined) {
    var byRoundC = {};
    combined.matches.filter(notBronze).sort(byNo).forEach(function (m) { (byRoundC[m.roundRank] = byRoundC[m.roundRank] || []).push(m); });
    var roundsC = Object.keys(byRoundC).map(Number).sort(function (x, y) { return x - y; }).map(function (rk) { return { title: byRoundC[rk][0].stageLabel, matches: byRoundC[rk], assign: rk === combined.firstRoundRank ? combined.bracketCount : 0 }; });
    sections.push({ label: 'Combined bracket', rounds: roundsC, bronze: combined.matches.filter(isBronze)[0] });
  }
  if (!sections.length) return '<div class="empty">Not enough entries yet to build the bracket.</div>';
  return sections.map(function (sec) {
    return (sec.label ? '<div class="lbl rule">' + esc(sec.label) + '</div>' : '') + treeLayout(t, e, sec.rounds) +
      (sec.bronze ? '<div class="lbl rule">Third place</div><div class="btpos" style="position:relative;width:190px;height:78px">' + btCard(t, sec.bronze, null) + '</div>' : '');
  }).join('');
}
function isBronze(m) { return m.stage === "bronze"; }
function notBronze(m) { return m.stage !== "bronze"; }
function elimThird(list) { var b = list.filter(isBronze)[0]; return b && b.winner ? b.winner : null; }
// Tidy-tree layout: each game sits level with the games that feed it, so
// byes and manual slot assignments still read as a proper bracket.
function byNo(a, b) { return (a.no || 0) - (b.no || 0); }
function treeLayout(t, e, rounds) {
  var editing = !t.locked && rounds.some(function (r) { return r.assign || r.inB; });
  var W = 190, GAP = 34, H = editing ? 166 : 78, SLOT = H + 14, TOP = 26;
  var colOf = {}, feeders = {};
  rounds.forEach(function (r, ci) { r.matches.forEach(function (m) { colOf[m.id] = ci; }); });
  rounds.forEach(function (r, ci) {
    if (!ci) return;
    var prev = rounds[ci - 1].matches;
    r.matches.forEach(function (m) {
      feeders[m.id] = ['A', 'B'].map(function (s) {
        var src = m['src' + s], nm = m['team' + s];
        return prev.filter(function (p) { return src ? p.id === src : (p.winner && p.winner === nm); })[0] || null;
      }).filter(Boolean).sort(byNo);
    });
  });
  var y = {}, leaf = 0, fed = {};
  Object.keys(feeders).forEach(function (k) { feeders[k].forEach(function (f) { fed[f.id] = true; }); });
  var place = function (m) {
    var fs = feeders[m.id] || [];
    if (!fs.length) { y[m.id] = leaf++ * SLOT + SLOT / 2; return; }
    fs.forEach(place);
    y[m.id] = fs.reduce(function (s, f) { return s + y[f.id]; }, 0) / fs.length;
  };
  for (var ci = rounds.length - 1; ci >= 0; ci--) rounds[ci].matches.forEach(function (m) { if (!fed[m.id] && y[m.id] == null) place(m); });
  var height = TOP + Math.max(1, leaf) * SLOT, width = rounds.length * (W + GAP) - GAP;
  var lines = '', cards = '', heads = '';
  rounds.forEach(function (r, ci) {
    var x = ci * (W + GAP);
    heads += '<div class="btcolh" style="left:' + x + 'px;width:' + W + 'px">' + esc(r.title) + '</div>';
    r.matches.forEach(function (m) {
      var cy = TOP + y[m.id];
      cards += '<div class="btpos" style="left:' + x + 'px;top:' + (cy - H / 2) + 'px;width:' + W + 'px;height:' + H + 'px">' +
        btCard(t, m, (r.assign || r.inB) ? e : null, r.assign, r.inB) + '</div>';
      (feeders[m.id] || []).forEach(function (f) {
        var fx = colOf[f.id] * (W + GAP) + W, fy = TOP + y[f.id], mx = fx + GAP / 2;
        lines += '<path d="M' + fx + ' ' + fy + 'H' + mx + 'V' + cy + 'H' + x + '"></path>';
      });
    });
  });
  return '<div class="bttree"><div class="btcanvas" style="width:' + width + 'px;height:' + height + 'px">' +
    '<svg class="btlines" width="' + width + '" height="' + height + '">' + lines + '</svg>' + heads + cards + '</div></div>';
}
function btCard(t, m, e, bc, inB) {
  var tappable = m.ready && !t.locked;
  if (e && !t.locked) {
    var row = function (name, slot, win, val, side) {
      var bIdx, key, third;
      if (inB) { bIdx = inB.bi; key = m.id + '-' + side; third = 'm' + inB.bi + ':' + m.roundRank; }
      else { bIdx = (slot - 1) % bc; key = 'b' + bIdx + '-r' + Math.floor((slot - 1) / bc); third = bIdx; }
      return '<div class="btrow' + (win ? ' win' : '') + '"><span>' + esc(name) + '</span><b>' + (m.status === "upcoming" ? '' : val) + '</b></div>' +
        '<button class="btassign" data-act="qualpick" data-val="' + e.id + '|' + key + '|' + third + '">' + (name === "To be decided" ? 'Assign' : 'Change') + '</button>';
    };
    return '<div class="btm' + (m.status === "done" ? " done" : "") + '"><div class="btno">Game #' + m.no + '</div>' +
      row(m.teamA, m.slotA, m.winner === m.teamA, m.multi ? m.winsA : m.scoreA, 'A') +
      row(m.teamB, m.slotB, m.winner === m.teamB, m.multi ? m.winsB : m.scoreB, 'B') +
      (tappable ? '<button class="btassign sc" data-act="score" data-val="' + m.id + '">Enter score \u2192</button>' : '') + '</div>';
  }
  var att = tappable ? ' data-act="score" data-val="' + m.id + '"' : '';
  var tag = tappable ? 'button' : 'div';
  return '<' + tag + ' class="btm' + (m.status === "done" ? " done" : "") + '"' + att + '><div class="btno">Game #' + m.no + '</div>' +
    '<div class="btrow' + (m.winner === m.teamA ? ' win' : '') + '"><span>' + esc(m.teamA) + '</span><b>' + (m.status === "upcoming" ? '' : (m.multi ? m.winsA : m.scoreA)) + '</b></div>' +
    '<div class="btrow' + (m.winner === m.teamB ? ' win' : '') + '"><span>' + esc(m.teamB) + '</span><b>' + (m.status === "upcoming" ? '' : (m.multi ? m.winsB : m.scoreB)) + '</b></div>' +
    '</' + tag + '>';
}

// Double elimination / consolation: the brackets as sections of columns.
function dblSections(d) {
  var part = function (list, label) {
    var cols = {};
    list.forEach(function (m) { (cols[m.col] = cols[m.col] || []).push(m); });
    var rounds = Object.keys(cols).map(Number).sort(function (a, b) { return a - b; }).map(function (c) {
      var ms = cols[c].filter(notBronze).sort(byNo);
      return { title: (ms[0] || cols[c][0]).colTitle, matches: ms };
    }).filter(function (r) { return r.matches.length; });
    return rounds.length ? { label: label, rounds: rounds, bronze: list.filter(isBronze)[0] } : null;
  };
  return (d.mode === "double"
    ? [part(d.main, "Winners bracket"), part(d.back, "Losers bracket"), part(d.final, "Final")]
    : [part(d.main, "Main draw"), part(d.cons, "Consolation bracket")]).filter(Boolean);
}
function dblAwards(d) {
  var h = '', p = function (n) { return d.places.filter(function (x) { return x.place === n; }).map(function (x) { return esc(x.name); }).join(' & '); };
  if (d.champion) h += '<div class="award gold">Champion \u00b7 ' + esc(d.champion) + '</div>';
  if (p(2)) h += '<div class="award">Second place \u00b7 ' + p(2) + '</div>';
  if (p(3)) h += '<div class="award">Third place \u00b7 ' + p(3) + '</div>';
  if (d.consChampion) h += '<div class="award">Consolation champion \u00b7 ' + esc(d.consChampion) + '</div>';
  return h;
}
function tabDbl(t, e, v, view) {
  var d = v.dbl, secs = dblSections(d);
  var h = '';
  if (!secs.length) return h + '<div class="empty">Not enough entries yet to build the bracket.</div><div class="pad"></div>';
  secs.forEach(function (sec, si) {
    h += '<div class="lbl rule"' + (si ? '' : ' style="margin-top:4px"') + '>' + esc(sec.label) + '</div>';
    if (view === "tree") {
      h += treeLayout(t, e, sec.rounds);
      if (sec.bronze) h += '<div class="lbl rule">Third place</div><div class="btpos" style="position:relative;width:190px;height:78px">' + btCard(t, sec.bronze, null) + '</div>';
      return;
    }
    sec.rounds.forEach(function (r) {
      h += '<div class="lbl">' + esc(r.title) + '</div><div class="kowrap">' + r.matches.map(function (m) { return koCard(t, m, m.stage === "final" ? "fin" : null, e.teams); }).join('') + '</div>';
    });
    if (sec.bronze) h += '<div class="lbl">Third place</div><div class="kowrap">' + koCard(t, sec.bronze, null, e.teams) + '</div>';
  });
  h += dblAwards(d);
  h += '<div class="empty small">' + (d.mode === "double"
    ? 'Double elimination \u2014 nobody is out until they lose twice. A first loss drops you to the losers bracket.' + (e.deReset !== false ? ' If the losers-bracket team wins the final, a deciding match follows.' : '')
    : 'Single elimination with consolation \u2014 everyone who loses their first match plays on in the consolation bracket.') + ' Byes go to the top seeds.</div><div class="pad"></div>';
  return h;
}
function tabElim(t, e, v) {
  var view = S.elimView === "tree" ? "tree" : "list";
  if (v.dbl) {
    return '<div class="bar"><h2>Bracket</h2><div class="meta">' + (v.dbl.mode === "double" ? 'Double elimination' : 'With consolation') + '</div></div>' +
      '<div class="gfilter"><button class="gfb' + (view === "list" ? " on" : "") + '" data-act="elimview" data-val="list">List view</button>' +
      '<button class="gfb' + (view === "tree" ? " on" : "") + '" data-act="elimview" data-val="tree">Tree view</button></div>' + tabDbl(t, e, v, view);
  }
  var h = '<div class="bar"><h2>Bracket</h2><div class="meta">' + (v.elim.length > 1 ? v.elim.length + ' brackets' : 'Single elimination') + '</div></div>';
  h += '<div class="gfilter"><button class="gfb' + (view === "list" ? " on" : "") + '" data-act="elimview" data-val="list">List view</button>' +
    '<button class="gfb' + (view === "tree" ? " on" : "") + '" data-act="elimview" data-val="tree">Tree view</button></div>';
  if (view === "tree") {
    h += elimTree(t, e, v.elim, v.combined);
    h += '<div class="empty small">Single elimination \u2014 one loss and you\u2019re out.</div><div class="pad"></div>';
    return h;
  }
  var any = false;
  v.elim.forEach(function (b, bi) {
    if (v.elim.length > 1) h += '<div class="lbl' + (bi ? ' rule' : '') + '">Bracket ' + TModel.POOL_LETTERS[bi] + '</div>';
    if (!t.locked && b.teams.length > 2) {
      var byes = e.byeTeams || [];
      h += '<div class="byebox"><div class="byeh">Give a bye to the next round</div>' +
        '<div class="byerow">' + b.teams.map(function (x) {
          return '<button class="byebtn' + (byes.indexOf(x.name) !== -1 ? ' on' : '') + '" data-act="togglebye" data-val="' + e.id + '|' + x.name + '">' + esc(x.name) + '</button>';
        }).join('') + '</div>' +
        '<div class="fnote">Tap a team to send it straight to the round after this one, skipping its own game here. Everyone else plays as normal to fill the rest.</div></div>';
    }
    if (!b.matches.length) {
      h += b.teams.length ? '<div class="empty small">' + b.teams.length + ' ' + (b.teams.length === 1 ? 'entry' : 'entries') + ' \u2014 all advance directly to the combined bracket.</div>' : '<div class="empty small">Waiting for entries in this bracket.</div>';
      return;
    }
    any = true;
    var byRound = {};
    b.matches.slice().sort(byNo).forEach(function (m) { (byRound[m.roundRank] = byRound[m.roundRank] || []).push(m); });
    Object.keys(byRound).map(Number).sort(function (x, y) { return x - y; }).forEach(function (rk) {
      h += '<div class="lbl rule">' + esc(byRound[rk][0].stageLabel.split(' \u00b7 ')[0]) + '</div>';
      h += '<div class="kowrap">' + byRound[rk].map(function (m) { return rk > 1 && !isBronze(m) ? qualCard(t, e, m, 1, { bi: bi }) : koCard(t, m, m.stage === "final" ? "fin" : null, e.teams); }).join('') + '</div>';
    });
    if (elimThird(b.matches)) h += '<div class="award">Third place \u00b7 ' + esc(elimThird(b.matches)) + '</div>';
    if (b.champion) h += '<div class="award gold">Champion \u00b7 ' + esc(b.champion) + '</div>';
  });
  if (v.combined) {
    any = true;
    h += '<div class="lbl rule" style="margin-top:4px">Combined bracket</div>';
    var byRound2 = {};
    v.combined.matches.slice().sort(byNo).forEach(function (m) { (byRound2[m.roundRank] = byRound2[m.roundRank] || []).push(m); });
    Object.keys(byRound2).map(Number).sort(function (x, y) { return x - y; }).forEach(function (rk) {
      h += '<div class="lbl rule">' + esc(byRound2[rk][0].stageLabel) + '</div>';
      h += '<div class="kowrap">' + byRound2[rk].map(function (m) {
        return rk === v.combined.firstRoundRank ? qualCard(t, e, m, v.combined.bracketCount) : koCard(t, m, m.stage === "final" ? "fin" : null, e.teams);
      }).join('') + '</div>';
    });
    if (elimThird(v.combined.matches)) h += '<div class="award">Third place \u00b7 ' + esc(elimThird(v.combined.matches)) + '</div>';
    if (v.combined.champion) h += '<div class="award gold">Champions \u00b7 ' + esc(v.combined.champion) + '</div>';
  }
  if (!any) h += '<div class="empty">Not enough entries yet to build the bracket \u2014 at least two per bracket.</div>';
  h += '<div class="empty small">Single elimination \u2014 one loss and you\u2019re out.' + (v.combined ? ' Top finishers from each bracket cross over into a combined knockout.' : ' Byes go to the top seeds when the bracket size isn\u2019t a power of two.') + '</div><div class="pad"></div>';
  return h;
}

function tabRounds(t, e, v) {
  var n = (e.teams || []).length, courts = TModel.courtsOf(t).length;
  var p = TModel.mixPlan(n, e.mixRounds || 6, e.mixGames || 5, courts), mx = v.mix;
  var h = '<div class="bar"><h2>Rounds</h2><div class="meta">' + p.R + ' rounds · ' + p.G + ' games each</div></div>';
  h += '<div class="fnote top">' + mixBlurb(n, p.R, p.G, courts) + '</div>';
  if (mx.stale) h += '<div class="note"><div class="k">Player list changed</div><p>Some players were added or removed after the draw. Reshuffle so everyone is included.</p></div>';
  if (!t.locked) {
    if (S.mixAsk) {
      h += '<div class="note"><div class="k">Reshuffle?</div><p>A new draw replaces every match and clears ' + S.mixAsk + ' recorded score' + (S.mixAsk === 1 ? '' : 's') + '.</p></div>' +
        '<div class="facts"><button class="fbtn ghost" data-act="mixcancel">Cancel</button><button class="fbtn" data-act="mixgo">Reshuffle</button></div>';
    } else if (!p.error) {
      h += '<button class="fbtn wide" data-act="mixgen">' + (mx.rounds.length ? 'Reshuffle matches' : 'Draw matches') + '</button>';
    }
  }
  if (!mx.rounds.length) return h + '<div class="empty">' + (p.error ? esc(p.error) : 'No matches yet. Once players have registered, draw the matches — organizer passcode required.') + '</div><div class="pad"></div>';
  mx.rounds.forEach(function (rd) {
    var done = rd.matches.filter(function (m) { return m.status === "done"; }).length;
    h += '<div class="lbl rule">Round ' + rd.no + ' · ' + done + '/' + rd.matches.length + ' played</div>';
    rd.matches.forEach(function (m) { h += matchRow(m, "mrow"); });
    if (rd.sit.length) h += '<div class="empty small">Sitting out: ' + rd.sit.map(esc).join(', ') + '</div>';
  });
  return h + '<div class="pad"></div>';
}
function mixTable(rows, final) {
  var cols = 'grid-template-columns:22px minmax(0,1fr) 26px 26px 34px 34px 40px';
  var h = '<div class="lbl rule">' + (final ? 'Final standings' : 'Standings') + '</div>' +
    '<div class="mini h" style="' + cols + '"><div>#</div><div>Player</div><div class="r">W</div><div class="r">L</div><div class="r">PW</div><div class="r">PL</div><div class="r">Diff</div></div>';
  rows.forEach(function (r) {
    h += '<div class="mini' + (r.pos <= 3 && r.g ? ' adv' : '') + '" style="' + cols + '"><div>' + r.pos + '</div><div class="t">' + esc(r.player) + '</div>' +
      '<div class="r">' + r.w + '</div><div class="r">' + r.l + '</div><div class="r">' + r.pf + '</div><div class="r">' + r.pa + '</div><div class="r">' + r.diff + '</div></div>';
  });
  return h + '<div class="empty small">Ranked by wins, then fewest losses, then point differential, then points won. PW = points won, PL = points lost.</div>';
}
function mixPodium(e, v) {
  var tb = v.mix.table, fin = v.mix.finished;
  if (!tb.length || !v.done.length) return '';
  var rec = function (r) { return r.rec + ' · ' + r.diff; };
  return '<div class="podium"><div class="top"><div class="lbl">' + (fin ? '★ 1st place · ' + esc(typeName(e.eventTypeId)) : 'Leading so far') + '</div><div class="nm">' + esc(tb[0].player) + '</div><div class="pl">' + rec(tb[0]) + '</div></div>' +
    (tb[1] ? '<div class="row"><div><div class="p">' + (fin ? '2nd place' : '2nd') + '</div><div class="t">' + esc(tb[1].player) + '</div></div><b>' + rec(tb[1]) + '</b></div>' : '') +
    (tb[2] ? '<div class="row"><div><div class="p">' + (fin ? '3rd place' : '3rd') + '</div><div class="t">' + esc(tb[2].player) + '</div></div><b>' + rec(tb[2]) + '</b></div>' : '') + '</div>';
}
function tabStandings(t, e, v) {
  var h = '<div class="bar"><h2>Standings</h2><div class="meta">' + v.done.length + ' of ' + v.scheduled + ' games</div></div>';
  if (!v.mix.table.length) return h + '<div class="empty">No players yet.</div><div class="pad"></div>';
  h += mixPodium(e, v);
  if (!v.mix.finished) h += '<div class="fnote top">Placings are provisional until every game is scored.</div>';
  return h + mixTable(v.mix.table, v.mix.finished) + '<div class="pad"></div>';
}
function tabTeams(t, e, v) {
  var evs = evsOf(t);
  if (evs.length < 2 || S.teamsAll === false) return tabTeamsOne(t, e, v, false);
  var h = wvBar(t);
  if (!t.locked && t.regActive !== false) h += '<div class="note"><div class="k">Want to play?</div><p>Pick your division in the list above to register or join the waitlist.</p></div>';
  evs.forEach(function (x) {
    var xv = x.id === e.id ? v : TModel.build(x);
    var n = (x.teams || []).length, cap = x.maxTeams || 0;
    h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(x.eventTypeId)) + '</span><span>' + n + (cap ? ' of ' + cap : '') + (evSingle(x) ? ' players' : ' teams') + '</span></div>';
    h += tabTeamsOne(t, x, xv, true);
  });
  h += '<button class="fbtn ghost wide" data-act="openroster">⎙ Printable team list</button>';
  h += '<div class="empty small">Organizers: pick a division to edit, move or remove entries.</div>';
  return h + '<div class="pad"></div>';
}
function tabTeamsOne(t, e, v, ro) {
  var single = evSingle(e);
  var n = (e.teams || []).length, cap = e.maxTeams || 0;
  var open = e.regOpen !== false && !t.locked && t.regActive !== false && (!cap || n < cap);
  if (ro) t = Object.assign({}, t, { locked: true });
  var h = ro ? '' : '<div class="bar"><h2>' + (single ? 'Players' : 'Teams') + '</h2><div class="meta">' + n + (cap ? ' of ' + cap : '') + (e.format === "mixer" ? ' · individual' : ' · ' + e.poolCount + (e.format === "elim" ? ' bracket' : ' pool') + (e.poolCount > 1 ? 's' : '')) + '</div></div>';
  if (!ro && t.regActive === false) h += '<div class="empty small">Registration is currently closed for this tournament.</div>';
  if (!ro) h += wvBar(t);

  if (ro) {} else if (open) {
    h += '<div class="regbox"><div class="regh">Register for ' + esc(typeName(e.eventTypeId)) + '</div>' +
      '<div class="regsub">' + esc(when(e)) + ' · no passcode needed' + (cap ? ' · ' + (cap - n) + ' place' + (cap - n === 1 ? '' : 's') + ' left' : '') + '</div>' +
      (t.fee ? '<div class="regfee">Entry fee · <b>' + esc(t.fee) + '</b></div>' : '') +
      icSelect('data-reg="club"', S.reg.club) +
      (t.requireTeamName === false || e.format === "mixer" ? '' : '<div class="fsec"><label>' + (single ? 'Entry name' : 'Team name') + '</label><input type="text" data-reg="team" value="' + esc(S.reg.team) + '" placeholder="' + (single ? 'How should we list you?' : 'What is your team called?') + '" maxlength="40"></div>') +
      '<div class="fsec"><label>Your name</label><input type="text" data-reg="p1" value="' + esc(S.reg.p1) + '" placeholder="First and last name" maxlength="40"></div>' +
      (single ? '' : '<div class="fsec"><label>Partner name</label><input type="text" data-reg="p2" value="' + esc(S.reg.p2) + '" placeholder="First and last name" maxlength="40"></div>') +
      '<button class="fbtn wide"' + (S.regBusy ? ' disabled' : '') + ' data-act="register">' + (S.regBusy ? 'Registering\u2026' : 'Register') + '</button>' +
      '<div class="fnote">' + (e.format === "mixer" ? 'You\u2019re added to the player list; partners are drawn at random once registration closes.' : (icOn() ? 'You go straight into the draw, in a pool away from your club\u2019s other teams where possible.' : 'You go straight into the draw and the emptiest pool.')) + (t.fee ? ' The ' + esc(t.fee) + ' entry fee is payable to the Tournament Organization.' : '') + ' Organizers can correct any detail afterwards.</div></div>';
  } else if (e.regOpen !== false && cap && n >= cap && !t.locked && t.regActive !== false) {
    var wq = e.waitlist || [];
    h += '<div class="regbox wlbox"><div class="regh">Waitlist · ' + esc(typeName(e.eventTypeId)) + '</div>' +
      '<div class="regsub">Event full · all ' + cap + ' spots taken · ' + wq.length + ' waiting</div>' +
      icSelect('data-wl="club"', S.wl.club) +
      (t.requireTeamName === false || e.format === "mixer" ? '' : '<div class="fsec"><label>' + (single ? 'Entry name' : 'Team name') + '</label><input type="text" data-wl="team" value="' + esc(S.wl.team) + '" placeholder="' + (single ? 'How should we list you?' : 'What is your team called?') + '" maxlength="40"></div>') +
      '<div class="fsec"><label>Your name</label><input type="text" data-wl="p1" value="' + esc(S.wl.p1) + '" placeholder="First and last name" maxlength="40"></div>' +
      (single ? '' : '<div class="fsec"><label>Partner name</label><input type="text" data-wl="p2" value="' + esc(S.wl.p2) + '" placeholder="First and last name" maxlength="40"></div>') +
      '<button class="fbtn wide"' + (S.wlBusy ? ' disabled' : '') + ' data-act="joinwait">' + (S.wlBusy ? 'Joining\u2026' : 'Join the waitlist') + '</button>' +
      '<div class="fnote">Nothing to pay yet. If a spot opens up the organizer moves the next name in, in order, and you go straight into a pool.</div></div>';
  }

  if (!ro) h += pfBox(t, e);
  if (!n) {
    h += '<div class="empty' + (ro ? ' small' : '') + '">Nobody has entered yet.</div>' + (ro ? '' : '<div class="pad"></div>');
    return h;
  }
  var idxOf = {};
  (e.teams || []).forEach(function (x, i) { idxOf[x.name] = i; });
  if (e.format === "mixer") {
    var recOf = {};
    (v.mix ? v.mix.table : []).forEach(function (r) { recOf[r.player] = r; });
    (e.teams || []).forEach(function (x, i) {
      var pn = (x.players || [])[0] || x.name, r = recOf[pn];
      h += '<div class="team"><div><div class="n">' + wvNames(t, [pn]) + icChip(x.club) + '</div>' + (r && r.g ? '<div class="p">' + r.g + ' played · ' + r.pf + '\u2013' + r.pa + ' points</div>' : '') + '</div>' +
        '<div class="r">' + (r && r.g ? r.rec : '') + '</div>' +
        (t.locked ? '' : '<button class="tedit" data-act="editteam" data-val="' + i + '">Edit</button>') + '</div>';
    });
  } else if (e.format === "elim") {
    var pcB = Math.max(1, e.poolCount || 1);
    for (var bi = 0; bi < pcB; bi++) {
      var inB = (e.teams || []).filter(function (x) { return (x.pool || 0) === bi; });
      if (!inB.length) continue;
      if (pcB > 1) h += '<div class="lbl" style="color:var(--green)">Bracket ' + TModel.POOL_LETTERS[bi] + '</div>';
      inB.forEach(function (x) {
        h += '<div class="team"><div><div class="n">' + esc(x.name) + icChip(x.club) + '</div><div class="p">' + wvNames(t, x.players) + '</div></div>' +
          '<div class="r"></div>' +
          (t.locked ? '' : '<button class="tedit" data-act="editteam" data-val="' + idxOf[x.name] + '">Edit</button>') + '</div>';
      });
    }
  } else {
    v.tables.forEach(function (rows, pi) {
      if (v.tables.length > 1) h += '<div class="lbl" style="color:var(--green)">Group ' + L(pi) + '</div>';
      rows.forEach(function (r) {
        h += '<div class="team"><div><div class="n">' + esc(r.team) + icChip(((e.teams || [])[idxOf[r.team]] || {}).club) + '</div><div class="p">' + wvNames(t, r.players) + '</div></div>' +
          '<div class="r">' + r.rec + '</div>' +
          (t.locked ? '' : '<button class="tedit" data-act="editteam" data-val="' + idxOf[r.team] + '">Edit</button>') + '</div>';
      });
    });
  }
  if (ro) { var wq = e.waitlist || []; if (wq.length) h += '<div class="lbl">Waitlist · ' + wq.length + ' waiting</div>' + wq.map(function (w, i) { return '<div class="team"><div><div class="n">' + esc(w.name) + '</div><div class="p">' + esc(players(w.players) || '—') + '</div></div><div class="r">#' + (i + 1) + '</div></div>'; }).join(''); return h; }
  h += waitList(t, e, single, n, cap);
  h += '<button class="fbtn ghost wide" data-act="openroster">⎙ Printable ' + (single ? 'player' : 'team') + ' list</button>';
  h += '<div class="empty small">Organizers: tap <b>Edit</b> on any entry to correct names, move it to another pool or remove it — passcode required.</div>';
  h += '<div class="pad"></div>';
  return h;
}

function waitList(t, e, single, n, cap) {
  var wq = e.waitlist || [];
  if (!wq.length) return "";
  var room = !cap || n < cap;
  var h = '<div class="lbl rule">Waitlist · ' + wq.length + ' waiting</div>';
  wq.forEach(function (w, i) {
    h += '<div class="team"><div><div class="n">' + esc(w.name) + '</div><div class="p">' + esc(players(w.players) || '—') + '</div></div>' +
      '<div class="r">#' + (i + 1) + '</div>' +
      (t.locked ? '<div></div>' : '<div class="wacts">' +
        '<button class="tedit"' + (room ? '' : ' disabled') + ' data-act="promotewait" data-val="' + w.id + '">Move in</button>' +
        '<button class="tedit del" data-act="delwait" data-val="' + w.id + '">Drop</button></div>') +
      '</div>';
  });
  h += '<div class="empty small">' + (room
    ? 'A spot is free — <b>Move in</b> puts the next ' + (single ? 'player' : 'team') + ' into the emptiest pool. Passcode required.'
    : 'The event is full. As soon as an entry is removed, <b>Move in</b> becomes available for the name at the top.') + '</div>';
  return h;
}

function tabRecap(t, e, v) {
  var evs = evsOf(t);
  if (icOn()) return icBoard(t, true) + tabRecapBody(t, e, v, evs);
  return tabRecapBody(t, e, v, evs);
}
function tabRecapBody(t, e, v, evs) {
  if (evs.length < 2 || S.recapAll === false) return tabRecapOne(t, e, v);
  var h = "";
  evs.forEach(function (x) {
    var xv = x.id === e.id ? v : TModel.build(x);
    var body = tabRecapOne(t, x, xv).split('<div class="pad"></div>').join('');
    if (x.id !== e.id) body = body.split('data-act="score" data-val="').join('data-act="scoreev" data-val="' + x.id + '|');
    h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(x.eventTypeId)) + '</span><span>' + xv.done.length + ' of ' + xv.scheduled + ' played</span></div>' + body;
  });
  return h + '<div class="pad"></div>';
}
function tabRecapOne(t, e, v) {
  var h = '<div class="bar"><h2>Recap</h2><div class="meta">' + v.done.length + ' of ' + v.scheduled + ' matches</div></div>';
  if (!v.done.length) return h + '<div class="empty">Nothing to recap yet. As matches are scored, this page fills in with the podium, the numbers and the standings.</div>';
  var names = {};
  (e.teams || []).forEach(function (x) { names[x.name] = players(x.players); });
  var pts = 0;
  v.done.forEach(function (m) { pts += m.ptsA + m.ptsB; });
  if (e.format === "mixer") {
    h += mixPodium(e, v);
    h += '<div class="kpi"><div><b>' + v.done.length + '</b><span>Games played</span></div><div><b>' + pts + '</b><span>Points scored</span></div>' +
      '<div><b>' + (v.done.length ? (pts / v.done.length).toFixed(1) : "0") + '</b><span>Avg points per game</span></div>' +
      '<div><b>' + (e.teams || []).length + '</b><span>Players</span></div></div>';
    h += mixTable(v.mix.table, v.mix.finished);
    h += '<div class="hl thanks"><div>Thank you to all ' + (e.teams || []).length + ' players in the ' + esc(typeName(e.eventTypeId)) + ' — ' + v.done.length + ' games played with new partners every round.</div></div>';
    return h + '<div class="pad"></div>';
  }
  if (e.format === "elim") {
    h += '<div class="kpi"><div><b>' + v.done.length + '</b><span>Matches played</span></div><div><b>' + pts + '</b><span>Points scored</span></div>' +
      '<div><b>' + (v.done.length ? (pts / v.done.length).toFixed(1) : "0") + '</b><span>Avg points per match</span></div>' +
      '<div><b>' + v.elim.length + '</b><span>Bracket' + (v.elim.length > 1 ? 's' : '') + '</span></div></div>';
    if (v.combined && v.combined.champion) {
      h += '<div class="podium"><div class="top"><div class="lbl">★ Champion · ' + esc(typeName(e.eventTypeId)) + '</div>' +
        '<div class="nm">' + esc(v.combined.champion) + '</div><div class="pl">' + esc(names[v.combined.champion] || "") + '</div></div></div>';
    }
    v.elim.forEach(function (b, bi) {
      if (!b.champion) return;
      h += '<div class="podium"><div class="top"><div class="lbl">' + (v.elim.length > 1 ? '★ Bracket ' + TModel.POOL_LETTERS[bi] + ' champion' : '★ Champion · ' + esc(typeName(e.eventTypeId))) + '</div>' +
        '<div class="nm">' + esc(b.champion) + '</div><div class="pl">' + esc(names[b.champion] || "") + '</div></div></div>';
    });
    var kdone2 = v.done;
    if (kdone2.length) {
      h += '<div class="lbl rule">Results</div>';
      kdone2.forEach(function (m) {
        h += '<div class="ktile"><div class="h2">' + esc(m.stageLabel) + '</div>' +
          '<div class="l' + (m.winner === m.teamA ? " w" : "") + '"><span>' + esc(m.teamA) + '</span><b>' + (m.multi ? m.winsA : m.scoreA) + '</b></div>' +
          '<div class="l' + (m.winner === m.teamB ? " w" : "") + '"><span>' + esc(m.teamB) + '</span><b>' + (m.multi ? m.winsB : m.scoreB) + '</b></div></div>';
      });
    }
    h += '<div class="hl thanks"><div>Thank you to all ' + (e.teams || []).length + ' entries in the ' + esc(typeName(e.eventTypeId)) + ' — ' + v.done.length + ' matches played, every line called honestly and every match finished with a handshake at the net.</div></div>';
    return h + '<div class="pad"></div>';
  }
  var ko = v.ko;
  var margins = v.done.map(function (m) { return { m: m, gap: Math.abs(m.ptsA - m.ptsB) }; });
  var close = margins.slice().sort(function (x, y) { return x.gap - y.gap; })[0];
  var wide = margins.slice().sort(function (x, y) { return y.gap - x.gap; })[0];
  var best = null, unbeaten = [];
  v.tables.forEach(function (rows) {
    rows.forEach(function (r) {
      if (!best || r.d > best.d) best = r;
      if (r.w && !r.l) unbeaten.push(r.team);
    });
  });

  if (ko && ko.champ) {
    h += '<div class="podium"><div class="top"><div class="lbl">★ Champions · ' + esc(typeName(e.eventTypeId)) + '</div><div class="nm">' + esc(ko.champ) + '</div><div class="pl">' + esc(names[ko.champ] || "") + '</div></div>' +
      (ko.runner ? '<div class="row"><div><div class="p">Runner-up</div><div class="t">' + esc(ko.runner) + '</div></div><b>' + esc(names[ko.runner] || "") + '</b></div>' : '') +
      (ko.third ? '<div class="row"><div><div class="p">Third place</div><div class="t">' + esc(ko.third) + '</div></div><b>' + esc(names[ko.third] || "") + '</b></div>' : '') +
      '</div>';
  } else if (!e.knockout && v.tables[0] && v.tables[0].length) {
    var top = v.tables[0][0];
    h += '<div class="podium"><div class="top"><div class="lbl">Top of the table</div><div class="nm">' + esc(top.team) + '</div><div class="pl">' + esc(names[top.team] || "") + '</div></div></div>';
  }
  h += '<div class="kpi"><div><b>' + v.done.length + '</b><span>Matches played</span></div><div><b>' + pts + '</b><span>Points scored</span></div>' +
    '<div><b>' + (v.done.length ? (pts / v.done.length).toFixed(1) : "0") + '</b><span>Avg points per match</span></div>' +
    '<div><b>' + unbeaten.length + '</b><span>Unbeaten in pools</span></div></div>';
  h += '<div class="lbl rule" style="margin-top:4px">Highlights</div>';
  if (best) h += '<div class="hl"><b>Best pool</b><div>' + esc(best.team) + ' finished ' + best.rec + ' with a differential of ' + best.diff + '.</div></div>';
  if (close) h += '<div class="hl"><b>Closest</b><div>' + esc(close.m.teamA) + ' ' + close.m.ptsA + '–' + close.m.ptsB + ' ' + esc(close.m.teamB) + ' — decided by ' + close.gap + '.</div></div>';
  if (wide && close && wide.gap > close.gap) h += '<div class="hl"><b>Most decisive</b><div>' + esc(wide.m.teamA) + ' ' + wide.m.ptsA + '–' + wide.m.ptsB + ' ' + esc(wide.m.teamB) + '.</div></div>';
  if (unbeaten.length) h += '<div class="hl"><b>Unbeaten</b><div>' + unbeaten.map(esc).join(" · ") + ' came through the pools without a loss.</div></div>';
  v.tables.forEach(function (rows, pi) {
    h += '<div class="lbl rule">' + (v.tables.length > 1 ? 'Group ' + L(pi) : 'Final table') + '</div>' +
      '<div class="mini h"><div>#</div><div>Team</div><div class="r">W–L</div><div class="r">Diff</div></div>';
    rows.forEach(function (r) {
      h += '<div class="mini' + (advances(e, v, pi, r.pos) ? " adv" : "") + '"><div>' + r.pos + '</div><div class="t">' + esc(r.team) + '</div>' +
        '<div class="r">' + r.rec + '</div><div class="r">' + r.diff + '</div></div>';
    });
  });
  var kdone = ko ? ko.matches.filter(function (m) { return m.status === "done"; }) : [];
  if (kdone.length) {
    h += '<div class="lbl rule">Knockout</div>';
    kdone.forEach(function (m) {
      h += '<div class="ktile"><div class="h2">' + esc(m.stageLabel) + '</div>' +
        '<div class="l' + (m.winner === m.teamA ? " w" : "") + '"><span>' + esc(m.teamA) + '</span><b>' + (m.multi ? m.winsA : m.scoreA) + '</b></div>' +
        '<div class="l' + (m.winner === m.teamB ? " w" : "") + '"><span>' + esc(m.teamB) + '</span><b>' + (m.multi ? m.winsB : m.scoreB) + '</b></div></div>';
    });
  }
  h += '<div class="hl thanks"><div>Thank you to all ' + (e.teams || []).length + ' entries in the ' + esc(typeName(e.eventTypeId)) + ' — ' + v.done.length + ' matches played, every line called honestly and every match finished with a handshake at the net.</div></div>';
  return h + '<div class="pad"></div>';
}

function noteWhen(ms) {
  var d = new Date(ms);
  if (isNaN(d)) return "";
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " · " +
    d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function tabNotes(t, e, v) {
  var evs = evsOf(t), nAll = true;
  var notes = (t.notes || []).filter(function (n) { return nAll || !n.ev || n.ev === e.id; }).sort(function (x, y) { return y.at - x.at; });
  var h = '<div class="bar"><h2>Say something</h2><div class="meta">' + notes.length + (notes.length === 1 ? ' comment' : ' comments') + '</div></div>';
  h += '<div class="fnote top">Suggestions, thanks, gripes about the heat — anything you want the organizers to read. No passcode needed.</div>';
  h += '<div class="fsec"><label>Your name</label><input type="text" data-note="who" value="' + esc(S.note.who) + '" placeholder="Who is this?" maxlength="40"></div>';
  h += '<div class="fsec"><label>Comment or suggestion</label><textarea data-note="text" rows="4" placeholder="What would you tell the organizers?" maxlength="600">' + esc(S.note.text) + '</textarea></div>';
  h += '<button class="fbtn wide"' + (S.noteBusy ? ' disabled' : '') + ' data-act="postnote">' + (S.noteBusy ? 'Posting…' : 'Post comment') + '</button>';
  if (!notes.length) {
    h += '<div class="empty">No comments yet — be the first.</div>';
  } else {
    h += '<div class="lbl rule">What people are saying</div>';
    notes.forEach(function (n) {
      var nev = n.ev && evs.length > 1 ? evs.filter(function (x) { return x.id === n.ev; })[0] : null;
      h += '<div class="cmt"><div class="chead"><span class="cwho">' + esc(n.who) + (nev ? ' <span class="chip ev">' + esc(typeName(nev.eventTypeId)) + '</span>' : '') + '</span><span class="cat">' + esc(noteWhen(n.at)) + '</span></div>' +
        '<p>' + esc(n.text) + '</p>' +
        (S.unlocked ? '<button class="cdel" data-act="delnote" data-val="' + n.id + '">Remove</button>' : '') + '</div>';
    });
    if (!S.unlocked) h += '<button type="button" class="linkbtn cmtsignin" data-dc="signin">Organizers: sign in to remove comments</button>';
  }
  return h + '<div class="pad"></div>';
}

function tabInfo(t, e, v) {
  var single = evSingle(e);
  var counts = v.tables.map(function (r, i) { return r.length + ' in ' + L(i); });
  var evs = evsOf(t);
  var h = '<div class="bar"><h2>Format &amp; rules</h2></div>';
  h += sec("This tournament", esc(t.name) + ' — ' + esc(when(t)) + '. ' + evs.length + ' division' + (evs.length === 1 ? '' : 's') + ' on the programme.' +
    (t.director ? ' Tournament director: <b>' + esc(t.director) + '</b>' + (directorOf(t.directorId) && directorOf(t.directorId).email ? ' (<a href="mailto:' + esc(directorOf(t.directorId).email) + '">' + esc(directorOf(t.directorId).email) + '</a>)' : '') + '.' : ''));
  if (fullAddress(t) || t.phone || t.email) h += sec("Venue &amp; contact", contactHtml(t));
  h += sec("Registration fee", t.fee
    ? '<b>' + esc(t.fee) + '</b>, payable to the Tournament Organization.'
    : 'No entry fee for this tournament.');
  h += '<button class="fbtn ghost wide" data-act="invite" data-val="' + t.id + '">✉ Generate invitation image</button>';
  h += '<div class="lbl rule">Divisions</div>';
  evs.forEach(function (x) {
    var xv = TModel.build(x);
    h += '<div class="erow' + (x.id === e.id && evs.length < 2 ? ' on' : '') + '"><div><div class="en">' + esc(typeName(x.eventTypeId)) + '</div>' +
      '<div class="ed">' + esc(when(x)) + '</div>' +
      '<div class="ed">' + (x.teams || []).length + (evSingle(x) ? ' players' : ' teams') + ' · ' + x.poolCount + (x.format === "elim" ? ' bracket' : ' pool') + (x.poolCount > 1 ? 's' : '') +
      ' · ' + (x.format === "mixer" ? 'individual round robin' : x.format === "elim" ? (x.elimType === "double" ? 'double elimination' : x.elimType === "cons" ? 'single elimination with consolation' : 'single elimination') : x.crossClub ? 'club vs. club' + (TModel.poolRepeat(x) > 1 ? ', every opponent twice' : '') : ((TModel.poolRepeat(x) > 1 ? 'round robin ' + repeatWord(TModel.poolRepeat(x)) + ' · ' : '') + (x.knockout ? 'knockout' : 'pool play only'))) +
      (x.regOpen !== false && !t.locked ? ' · <b style="color:var(--green)">entries open</b>' : '') + '</div></div>' +
      '<div class="ep">' + xv.done.length + '/' + xv.scheduled + '</div></div>';
  });
  var infoAll = evs.length > 1;
  var evBlock = function (e, v) {
    var single = evSingle(e), counts = v.tables.map(function (r, i) { return r.length + ' in ' + L(i); });
    var h = "";
  h += sec("This division", esc(typeName(e.eventTypeId)) + ' — ' + esc(when(e)) + '. ' +
    (e.teams || []).length + ' ' + (single ? 'players' : 'teams') +
    (e.format === "mixer"
      ? ' playing individually over ' + (e.mixRounds || 6) + ' rounds: ' + (e.mixGames || 5) + ' games each, partners and opponents drawn at random every round.'
      : e.format === "elim" && v.dbl
      ? ' in one bracket. ' + (v.dbl.mode === "double" ? 'Double elimination \u2014 nobody is out until they lose twice; the losers-bracket champion meets the winners-bracket champion in the final' + (e.deReset !== false ? ', with a deciding match if the losers-bracket side wins it' : '') : 'Single elimination with consolation \u2014 everyone who loses their first match plays on in a consolation bracket') + '.'
      : e.format === "elim"
      ? (v.elim.length > 1 ? ' across ' + v.elim.length + ' brackets' : ' in a single bracket') + '. Single elimination — one loss and you\u2019re out: ' + v.scheduled + ' matches to a champion' + (v.elim.length > 1 ? ' per bracket' : '') + '.'
      : (v.tables.length > 1 ? ' in ' + v.tables.length + ' pools (' + counts.join(', ') + ')' : ' in a single pool') +
        '. Everyone plays everyone in their pool: ' + v.pool.length + ' pool matches' + (e.knockout ? ' plus ' + (v.ko && !v.ko.bronze ? 'three' : 'four') + ' knockout matches' : '') + '.'));
  h += '<div class="secwrap">';
  h += sec("Scoring", e.format === "mixer"
    ? 'Every game: ' + TModel.fmtLabel(e.poolFormat).toLowerCase() + '. Both partners get the result and the points of the game. Traditional side-out scoring — only the serving team scores.'
    : e.format === "elim"
    ? 'Early rounds: ' + TModel.fmtLabel(e.koFormat).toLowerCase() + '. Final: ' + TModel.fmtLabel(e.finalFormat).toLowerCase() + '.' +
      ' Traditional side-out scoring — only the serving team scores. Call the score out loud before every serve.'
    : 'Pool games: ' + TModel.fmtLabel(e.poolFormat).toLowerCase() + '.' +
    (e.knockout ? (v.ko && !v.ko.bronze ? ' Semifinals: ' : ' Semifinals and third place: ') + TModel.fmtLabel(e.koFormat).toLowerCase() + '. Final: ' + TModel.fmtLabel(e.finalFormat).toLowerCase() + '.' : '') +
    ' Traditional side-out scoring — only the serving team scores. Call the score out loud before every serve.');
  h += sec(e.format === "mixer" ? "Placings" : "Advancing", e.format === "mixer"
    ? 'Players are ranked individually by wins, then fewest losses, then point differential (points won minus points lost), then points won. The top three take 1st, 2nd and 3rd place.'
    : e.format === "elim"
    ? 'Single elimination — lose once and you\u2019re out. Byes go to the top seeds when a bracket isn\u2019t a clean power of two.'
    : knockoutBlurb({ knockout: e.knockout, poolCount: v.tables.length, thirdPlace: !!(v.ko && v.ko.bronze) }) +
    ' Ties break on head-to-head, then point differential, then points scored.');
    h += '</div>';
    return h;
  };
  (infoAll ? evs : [e]).forEach(function (x) {
    var xv = x.id === e.id ? v : TModel.build(x);
    if (infoAll) h += '<div class="gevhead"><span class="chip ev">' + esc(typeName(x.eventTypeId)) + '</span><span>' + esc(when(x)) + '</span></div>';
    h += evBlock(x, xv);
  });
  h += '<div class="lbl rule">Rules</div><div class="secwrap">';
  h += sec("Serving", 'Underhand only — contact below the navel, paddle head below the wrist. Drop serves allowed. The serve must clear the kitchen and land in the diagonal court; the NVZ line is a fault. No lets. Two-bounce rule: the return and the third shot must both bounce before anyone volleys.');
  h += sec("Kitchen", 'No volleying in or touching the non-volley zone line. Momentum carrying you in after a volley is a fault, even after the ball is dead. Enter freely for a bounced ball — just exit before your next volley.');
  h += sec("Line calls", 'Players call their own lines; a ball touching the line is in. Any doubt goes to the opponent. If the teams disagree, the call of the side where the ball landed stands — no replay.');
  h += sec("Time-outs", 'One time-out per team per game, 90 seconds, between rallies only. Medical time-outs are the Tournament Director’s call and don’t count against you.');
  h += sec("Before you play", 'Paddle finger method decides serve, receive or side. Three-minute shared warm-up. More than five minutes late to your court is a forfeit.');
  h += sec("Conduct", 'Courtesy first, handshake at the net after every match. Unsportsmanlike behavior draws a technical foul worth a point to the other team; a second forfeits the game. Outdoor balls only, non-marking shoes.');
  h += sec("Safety — Florida heat", 'Drink water every round and wear sunscreen. Dizziness, nausea or confusion means stop playing and find the Tournament Director. Call “ball on court” to stop a rally when a stray ball comes through.', true);
  h += sec("Who can change what", 'Anyone can read every event and leave a comment on the Say page. Entering scores, creating or editing tournaments, adding event types and moderating comments all need the organizer passcode.');
  h += sec("Tournament Director", (t.director ? '<b>' + esc(t.director) + '</b> is directing this tournament. ' : '') + 'Protests go to the TD verbally, immediately after the incident. The TD has final say on scheduling, weather and every dispute. Anything not covered here follows USAPA rules.');
  h += '</div>';
  return h + '<div class="pad"></div>';
}
function sec(title, body, accent) {
  return '<div class="sec"><h3' + (accent ? ' class="acc"' : '') + '>' + title + '</h3><p>' + body + '</p></div>';
}

// ---- overlays --------------------------------------------------------------
function sheet() {
  var t = tour(), e = ev(); if (!t || !e || !S.editing) return "";
  var v = TModel.build(e), m = v.byId[S.editing];
  if (!m) return "";
  var rows = S.draft.map(function (d, i) {
    var label = m.multi ? 'Game ' + (i + 1) : '';
    return (label ? '<div class="glabel">' + label + '</div>' : '') +
      pairRow(i, 'a', m.teamA, d.a) + pairRow(i, 'b', m.teamB, d.b);
  }).join('');
  return '<div class="back2" data-act="sheetclose" data-back="1"><div class="sheet">' +
    '<div class="h"><b>' + esc(typeName(e.eventTypeId)) + ' · ' + esc(m.stageLabel) + '</b><button data-act="sheetclose">CLOSE</button></div>' +
    rows +
    (anyExisting() ? '<button class="rm" data-act="clear">Remove this result</button>' : '') +
    '<div class="acts"><button class="lv" data-act="save" data-val="live">Save in progress</button>' +
    '<button class="fn" data-act="save" data-val="done">' + (m.multi ? 'Save games' : 'Final score') + '</button></div></div></div>';
}
function anyExisting() {
  return S.draft.some(function (d) { return d.played; });
}
function pairRow(i, side, name, val) {
  return '<div class="r"><div class="tm">' + esc(name) + '</div><div class="step">' +
    '<button class="minus" data-step2="' + i + ':' + side + ':-1">–</button>' +
    '<input class="v" type="number" inputmode="numeric" min="0" max="30" data-num="' + i + ':' + side + '" value="' + val + '" aria-label="Score for ' + esc(name) + '">' +
    '<button class="plus" data-step2="' + i + ':' + side + ':1">+</button></div></div>';
}

function teamSheet() {
  var t = tour(), e = ev(), d = S.teamEdit;
  if (!t || !e || !d) return "";
  var single = evSingle(e), pc = Math.max(1, e.poolCount || 1);
  var pools = '';
  if (pc > 1) {
    var i, btns = '';
    for (i = 0; i < pc; i++) btns += '<button class="pbtn' + (d.pool === i ? ' on' : '') + '" data-act="teampool" data-val="' + i + '">' + L(i) + '</button>';
    pools = '<div class="fsec"><label>Pool</label><div class="pools">' + btns + '</div>' +
      '<div class="fnote">Moving an entry renumbers that pool’s round robin, so scores already entered in the old and new pools are cleared.</div></div>';
  }
  return '<div class="back2" data-act="teamclose" data-back="1"><div class="sheet">' +
    '<div class="h"><b>Edit entry · ' + esc(typeName(e.eventTypeId)) + '</b><button data-act="teamclose">CLOSE</button></div>' +
    (t.requireTeamName === false || e.format === "mixer" ? '' : '<div class="fsec"><label>' + (single ? 'Entry name' : 'Team name') + '</label><input type="text" data-tform="name" value="' + esc(d.name) + '" maxlength="40"></div>') +
    '<div class="fsec"><label>' + (single ? 'Player' : 'Player 1') + '</label><input type="text" data-tform="p1" value="' + esc(d.p1) + '" maxlength="40"></div>' +
    (single ? '' : '<div class="fsec"><label>Player 2</label><input type="text" data-tform="p2" value="' + esc(d.p2) + '" maxlength="40"></div>') +
    icSelect('data-tform="club"', d.club, 'Club') +
    pools +
    (d.confirm
      ? '<div class="msg"><b>Remove “' + esc(d.name) + '”?</b> Its pool’s round robin is rebuilt and any scores already entered in that pool are cleared.</div>' +
        '<div class="acts"><button class="lv" data-act="teamclose">Keep it</button><button class="fn danger" data-act="teamdel">Remove entry</button></div>'
      : '<button class="rm" data-act="teamaskdel">Remove this entry</button>' +
        '<div class="acts"><button class="lv" data-act="teamclose">Cancel</button><button class="fn" data-act="teamsave">Save entry</button></div>') +
    '</div></div>';
}

function courtSheet() {
  if (!S.courtPick) return "";
  var t = tour(); if (!t) return "";
  var names = TModel.courtsOf(t);
  var row = TModel.master(t).filter(function (r) { return r.key === S.courtPick; })[0];
  if (!row) return "";
  if (!names.length) {
    return '<div class="back2" data-act="courtclose" data-back="1"><div class="sheet">' +
      '<div class="h"><b>No courts yet</b><button data-act="courtclose">CLOSE</button></div>' +
      '<div class="msg">Set the number of courts and their names in the tournament master data first.</div>' +
      '<div class="acts"><button class="lv" data-act="courtclose">Close</button></div></div></div>';
  }
  var btns = names.map(function (n, i) {
    if (row.courtsOk.indexOf(i) < 0) return '<button class="cpick off" disabled title="Not assigned to this division">' + esc(n) + '</button>';
    return '<button class="cpick' + (row.courtIdx === i ? ' on' : '') + '" data-act="setcourt" data-val="' + row.key + '@@' + i + '">' + esc(n) + '</button>';
  }).join('');
  var limited = row.courtsOk.length < names.length;
  return '<div class="back2" data-act="courtclose" data-back="1"><div class="sheet">' +
    '<div class="h"><b>Court · #' + row.court + '</b><button data-act="courtclose">CLOSE</button></div>' +
    '<div class="msg">' + esc(typeName(row.ev.eventTypeId)) + ' · ' + esc(row.m.stageLabel) + '<br>' +
      esc(row.m.teamA) + ' v ' + esc(row.m.teamB) + '</div>' +
    '<div class="fsec"><label>Play on</label><div class="cpicks">' + btns + '</div>' +
      '<div class="fnote">' + (row.courtManual
        ? 'Set by hand. Reset it to let the app keep the load even across courts.'
        : 'Suggested automatically to keep games per court balanced.') +
      (limited ? ' Greyed-out courts aren’t assigned to this division (change that in setup → Divisions).' : '') + '</div></div>' +
    (row.courtManual
      ? '<button class="rm" data-act="setcourt" data-val="' + row.key + '@@auto">Back to the suggested court</button>'
      : '') +
    '<div class="acts"><button class="lv" data-act="courtclose">Close</button></div></div></div>';
}

function gate() {
  if (!S.gate) return "";
  return '<div class="back2" data-act="gateclose" data-back="1"><div class="sheet gate">' +
    '<div class="h"><b>' + (S.gateScore ? 'Passcode' : 'Organizer passcode') + '</b><button data-act="gateclose">CLOSE</button></div>' +
    '<div class="msg">' + (S.pinChecking ? 'Checking\u2026' : S.gateScore ? 'Enter the organizer passcode or this tournament\u2019s results passcode, then tap Enter.' : 'Organizer passcode required, then tap Enter. A results passcode only enters game results.') + '</div>' +
    // One dot per digit typed, so any length from PIN_MIN to PIN_MAX fits.
    '<div class="dots' + (S.pin.length ? '' : ' empty') + '" aria-live="polite" aria-label="' + S.pin.length + ' digits entered">' +
      (S.pin.length
        ? Array.apply(null, Array(S.pin.length)).map(function () { return '<i class="' + (S.bad ? "bad" : "on") + '"></i>'; }).join('')
        : '<span>' + PIN_MIN + ' to ' + PIN_MAX + ' digits</span>') + '</div>' +
    '<div class="keys">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) {
      return '<button data-act="pin" data-val="' + n + '">' + n + '</button>';
    }).join('') +
    '<button class="wide" data-act="pin" data-val="del">Delete</button><button data-act="pin" data-val="0">0</button>' +
    '<button class="wide ok" data-act="pin" data-val="ok"' + (S.pin.length < PIN_MIN || S.pinChecking ? ' disabled' : '') + '>Enter</button></div></div></div>';
}

function confirmBox() {
  if (!S.confirm) return "";
  var t = (S.db.tournaments || []).filter(function (x) { return x.id === S.confirm; })[0];
  if (!t) return "";
  return '<div class="back2" data-act="confirmclose" data-back="1"><div class="sheet">' +
    '<div class="h"><b>Delete tournament</b><button data-act="confirmclose">CLOSE</button></div>' +
    '<div class="msg">“' + esc(t.name) + '”, all its events and all their scores will be removed permanently. Archive instead if you might want it back.</div>' +
    '<div class="acts"><button class="lv" data-act="confirmclose">Keep it</button>' +
    '<button class="fn danger" data-act="purge" data-val="' + t.id + '">Delete forever</button></div></div></div>';
}

function render() {
  if (DC.notFound || (DC.mode !== "org" && DC.mode !== "legacy")) return renderDC();
  if (DC.disabled) { document.getElementById("app").innerHTML = viewOrgDisabled() + gate(); return; }
  if (S.dragging) { S.renderPending = true; return; }
  var h = "";
  if (S.screen === "home") h = viewHome();
  else if (S.screen === "print") h = viewPrint();
  else if (S.screen === "roster") h = viewRoster();
  else if (S.screen === "waiver") h = viewWaiver();
  else if (S.screen === "waivers") h = viewWaivers();
  else if (S.screen === "help") h = viewHelp();
  else if (S.screen === "invite") h = viewInvite();
  else if (S.screen === "types") h = viewTypes();
  else if (S.screen === "dirs") h = viewDirs();
  else if (S.screen === "themes") h = viewThemes();
  else if (S.screen === "players") h = viewPlayers();
  else if (S.screen === "join") h = viewJoin();
  else if (S.screen === "pcard") h = viewScoreCard();
  else if (S.screen === "pfind") h = viewPlayerFind();
  else if (S.screen === "clubwaiver") h = viewClubWaiver();
  else if (S.screen === "msg") h = viewMsg();
  else if (S.screen === "checkin") h = viewCheckin();
  else if (S.screen === "tv") h = viewTV();
  else if (S.screen === "new" || S.screen === "edit") h = S.form ? viewForm() : viewHome();
  else h = viewEvent();
  h += sheet() + teamSheet() + courtSheet() + qualSheet() + gate() + confirmBox();
  if (S.toast) h += '<div class="toast"><span>' + esc(S.toast) + '</span></div>';
  applyTheme(currentTheme());
  document.documentElement.classList.toggle("tvon", S.screen === "tv");
  document.getElementById("app").innerHTML = h;
  plSuggest(document.getElementById("app"));
  dcTitle();
  if (S.screen === "invite") {
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawInvite);
    else setTimeout(drawInvite, 0);
  }
}
