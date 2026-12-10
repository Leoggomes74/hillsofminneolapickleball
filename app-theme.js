// ---- tournament themes -------------------------------------------------------
// A theme recolors the app for one tournament: header, buttons, accent and
// page background, plus an optional header pattern. "default" is built in
// (the classic green look) and can't be edited or deleted. Every tournament
// without a theme uses it.
var THEME_DEFAULT = { id: "default", name: "Classic (default)", dark: "#123524", primary: "#2f6b45", accent: "#e0a92a", bg: "#f3f5f1", pattern: "none", builtin: true };
var THEME_PATTERNS = [["none", "None"], ["snow", "Snow"], ["candy", "Candy cane"], ["confetti", "Confetti"], ["stars", "Stars"]];
var THEME_PRESETS = [
  { name: "Holidays", dark: "#8e1b1b", primary: "#1f6b3a", accent: "#f0c75e", bg: "#fbf6f0", pattern: "snow" },
  { name: "Winter", dark: "#16324f", primary: "#2b6cb0", accent: "#bfe3f5", bg: "#f2f6fa", pattern: "snow" },
  { name: "Spring", dark: "#2f5d50", primary: "#c94f72", accent: "#f6d365", bg: "#fbf8f4", pattern: "confetti" },
  { name: "Summer", dark: "#0d3b54", primary: "#1a7f9a", accent: "#ffc857", bg: "#f2f7f9", pattern: "none" },
  { name: "Halloween", dark: "#2a1638", primary: "#c2530f", accent: "#f2a93b", bg: "#f7f3ee", pattern: "confetti" },
  { name: "Stars & stripes", dark: "#1b2f5e", primary: "#b3242f", accent: "#f0c75e", bg: "#f4f6fa", pattern: "stars" }
];

function themes() { return [THEME_DEFAULT].concat((S.db && S.db.themes) || []); }
function themeOf(id) { return themes().filter(function (x) { return x.id === id; })[0] || THEME_DEFAULT; }
function themeInUse(id) { return ((S.db && S.db.tournaments) || []).some(function (t) { return t.themeId === id; }); }
function themeBlank() { var p = THEME_PRESETS[0]; return { id: null, name: "", dark: p.dark, primary: p.primary, accent: p.accent, bg: p.bg, pattern: p.pattern }; }

function hexRgb(h) { h = String(h || "").replace("#", ""); if (h.length === 3) h = h.replace(/./g, "$&$&"); var n = parseInt(h, 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function rgbHex(c) { return "#" + c.map(function (x) { x = Math.round(Math.max(0, Math.min(255, x))).toString(16); return x.length < 2 ? "0" + x : x; }).join(""); }
function mixHex(a, b, t) { var x = hexRgb(a), y = hexRgb(b); return rgbHex([0, 1, 2].map(function (i) { return x[i] + (y[i] - x[i]) * t; })); }
function rgba(h, a) { var c = hexRgb(h); return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }

// Which theme the screen should wear right now.
function currentTheme() {
  if (S.screen === "themes" && S.thDraft) return S.thDraft;
  if ((S.screen === "new" || S.screen === "edit") && S.form) return themeOf(S.form.themeId);
  if (S.screen === "home" || S.screen === "types" || S.screen === "dirs" || S.screen === "themes") return THEME_DEFAULT;
  var t = typeof tour === "function" ? tour() : null;
  return t ? themeOf(t.themeId) : THEME_DEFAULT;
}

function themeCss(th) {
  if (!th || th.id === "default") return "";
  var w = "#ffffff", d = th.dark, p = th.primary, a = th.accent, bg = th.bg;
  return ":root{" +
    "--dark:" + d + ";--ink:" + d + ";--green:" + p + ";--gold:" + a + ";--bg:" + bg + ";" +
    "--mint:" + mixHex(p, w, .86) + ";--soft:" + mixHex(p, w, .9) + ";--line:" + mixHex(p, w, .86) + ";" +
    "--n3:" + mixHex(p, w, .78) + ";--div:" + rgba(d, .38) + ";" +
    "--tint:" + mixHex(p, w, .88) + ";--tint2:" + mixHex(p, w, .78) + ";--soft2:" + mixHex(p, w, .94) + ";" +
    "--green2:" + mixHex(p, d, .5) + ";--accent2:" + mixHex(a, w, .35) + ";--outer:" + mixHex(d, "#000000", .25) + ";" +
    "--navbg:" + rgba(d, .94) + ";--darkrgb:" + hexRgb(d).join(",") + ";--goldrgb:" + hexRgb(a).join(",") + "}";
}

function applyTheme(th) {
  th = th || THEME_DEFAULT;
  var el = document.getElementById("tour-theme");
  if (!el) { el = document.createElement("style"); el.id = "tour-theme"; document.head.appendChild(el); }
  var css = themeCss(th);
  if (el.textContent !== css) el.textContent = css;
  var b = document.body;
  THEME_PATTERNS.forEach(function (p) { b.classList.remove("th-" + p[0]); });
  if (th.pattern && th.pattern !== "none") b.classList.add("th-" + th.pattern);
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", th.dark || THEME_DEFAULT.dark);
}

function themeSwatch(th) {
  return '<span class="thsw">' + [th.dark, th.primary, th.accent, th.bg].map(function (c) {
    return '<i style="background:' + esc(c) + '"></i>';
  }).join('') + '</span>';
}

// Setup → General: theme picker.
function themeField(f) {
  var cur = themeOf(f.themeId);
  return '<div class="fsec"><label>Theme</label>' +
    '<div class="thpick">' + themes().map(function (x) {
      return '<button type="button" class="thopt' + (x.id === cur.id ? ' on' : '') + '" data-act="formtheme" data-val="' + esc(x.id) + '">' +
        themeSwatch(x) + '<b>' + esc(x.name) + '</b></button>';
    }).join('') + '</div>' +
    '<div class="fnote">Colors the tournament pages for everyone who opens this tournament. The setup page previews it.</div></div>';
}

// ---- themes master list screen --------------------------------------------
function viewThemes() {
  var d = S.thDraft;
  var h = masthead("Themes", "Master list \u00b7 passcode protected", true);
  if (!d) {
    h += '<div class="fnote top">Pick a theme in tournament setup \u2192 General. New tournaments start with the default theme. A theme used by a tournament can\u2019t be deleted.</div>';
    themes().forEach(function (x) {
      var used = themeInUse(x.id);
      h += '<div class="ttrow throw">' +
        '<div class="thhead">' + themeSwatch(x) + '<b>' + esc(x.name) + '</b>' + (x.pattern && x.pattern !== "none" ? '<span class="ttuse">' + esc(patternName(x.pattern)) + '</span>' : '') + '</div>' +
        '<div class="ttfoot"><span class="ttuse">' + (x.builtin ? 'Built in' : used ? 'In use' : 'Not used') + '</span>' +
        (x.builtin ? '' :
          '<button class="tbtn" data-act="edittheme" data-val="' + esc(x.id) + '">Edit</button>' +
          '<button class="tbtn danger" data-act="deltheme" data-val="' + esc(x.id) + '"' + (used ? ' disabled' : '') + '>Delete</button>') +
        '</div></div>';
    });
    h += '<div class="facts" style="grid-template-columns:1fr;display:grid"><button class="fbtn" data-act="newtheme">+ New theme</button></div>';
    h += '<div class="pad"></div>';
    return h;
  }
  h += '<div class="lbl rule">' + (d.id ? 'Edit theme' : 'New theme') + '</div>';
  if (!d.id) {
    h += '<div class="fsec"><label>Start from</label><div class="thpick">' + THEME_PRESETS.map(function (p, i) {
      return '<button type="button" class="thopt" data-act="themepreset" data-val="' + i + '">' + themeSwatch(p) + '<b>' + esc(p.name) + '</b></button>';
    }).join('') + '</div></div>';
  }
  h += '<div class="fsec"><label>Name</label><input type="text" data-th="name" value="' + esc(d.name) + '" maxlength="40" placeholder="e.g. Holidays 2026"></div>';
  var col = function (k, label, note) {
    return '<div class="thcol"><input type="color" data-th="' + k + '" value="' + esc(d[k]) + '"><div><b>' + label + '</b><span>' + note + '</span></div></div>';
  };
  h += '<div class="fsec"><label>Colors</label><div class="thcols">' +
    col("dark", "Header", "Top bar and dark text") +
    col("primary", "Main", "Buttons, tabs, highlights") +
    col("accent", "Accent", "Subtitles and badges") +
    col("bg", "Background", "Page behind the cards") + '</div>' +
    '<div class="fnote">Keep the header and main colors dark enough for white text. Changes preview live on this page.</div></div>';
  h += '<div class="fsec"><label>Header pattern</label><div class="pools" style="flex-wrap:wrap">' + THEME_PATTERNS.map(function (p) {
    return '<button type="button" class="pbtn wide' + (d.pattern === p[0] ? ' on' : '') + '" data-act="themepattern" data-val="' + p[0] + '">' + p[1] + '</button>';
  }).join('') + '</div></div>';
  h += '<div class="facts"><button class="fbtn ghost" data-act="themecancel">Back to list</button>' +
    '<button class="fbtn" data-act="savetheme">' + (d.id ? 'Save theme' : 'Add theme') + '</button></div>';
  h += '<div class="pad"></div>';
  return h;
}
function patternName(k) { var p = THEME_PATTERNS.filter(function (x) { return x[0] === k; })[0]; return p ? p[1] + ' pattern' : ''; }

var HEX_RE = /^#[0-9a-f]{6}$/i;
function themeInvalid(d) {
  if (!String(d.name || "").trim()) return "Give the theme a name";
  if (!["dark", "primary", "accent", "bg"].every(function (k) { return HEX_RE.test(d[k] || ""); })) return "Pick all four colors";
  return "";
}

// Click actions. Returns true when handled.
function themeAct(act, val) {
  if (act === "openthemes") {
    needPin(function () {
      S.retScreen = (S.screen === "new" || S.screen === "edit") && S.form ? S.screen : null;
      S.screen = "themes"; S.thDraft = null; window.scrollTo(0, 0); render();
    });
    return true;
  }
  if (act === "formtheme" && S.form) { S.form.themeId = val; render(); return true; }
  if (act === "newtheme") { S.thDraft = themeBlank(); window.scrollTo(0, 0); render(); return true; }
  if (act === "edittheme") {
    var x = themeOf(val); if (x.builtin) return true;
    S.thDraft = { id: x.id, name: x.name, dark: x.dark, primary: x.primary, accent: x.accent, bg: x.bg, pattern: x.pattern || "none" };
    window.scrollTo(0, 0); render(); return true;
  }
  if (act === "themecancel") { S.thDraft = null; window.scrollTo(0, 0); render(); return true; }
  if (act === "themepreset" && S.thDraft) {
    var p = THEME_PRESETS[+val]; if (!p) return true;
    ["dark", "primary", "accent", "bg", "pattern"].forEach(function (k) { S.thDraft[k] = p[k]; });
    if (!String(S.thDraft.name || "").trim()) S.thDraft.name = p.name;
    render(); return true;
  }
  if (act === "themepattern" && S.thDraft) { S.thDraft.pattern = val; render(); return true; }
  if (act === "savetheme" && S.thDraft) {
    var d = S.thDraft, bad = themeInvalid(d);
    if (bad) { toast(bad, 2600); return true; }
    needPin(function () {
      post({ action: d.id ? "updateTheme" : "addTheme", id: d.id || "", name: d.name.trim(), dark: d.dark, primary: d.primary, accent: d.accent, bg: d.bg, pattern: d.pattern }, d.id ? "Theme saved" : "Theme added")
        .then(function (r) {
          if (!r) return;
          if (!d.id && S.retScreen && S.form && r.id) S.form.themeId = r.id;
          S.thDraft = null; render();
        });
    });
    return true;
  }
  if (act === "deltheme") {
    if (themeInUse(val)) { toast("Used by a tournament", 2600); return true; }
    needPin(function () { post({ action: "removeTheme", id: val }, "Theme removed"); });
    return true;
  }
  return false;
}

// Typing in the theme editor: update the draft and preview without re-rendering.
function themeInput(el) {
  if (!S.thDraft) return;
  var k = el.getAttribute("data-th");
  S.thDraft[k] = el.value;
  if (k !== "name") applyTheme(S.thDraft);
}
