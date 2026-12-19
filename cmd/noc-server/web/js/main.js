// Server-Dashboard: Router, Darstellung, Live-Daten.
// Designsprache: MoritzHammer/library DESIGN.md. Deutsch, Du-Form, keine Gedankenstriche.

// ─── HILFEN ───
function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

// Ältere Server-Versionen schicken Großbuchstaben und Mittelpunkt-Ketten: hier glätten.
function tidy(s) {
  var t = String(s == null ? '' : s).replace(/\s·\s/g, ', ');
  if (/[A-ZÄÖÜ]{5,}/.test(t) && t === t.toUpperCase() && /[A-ZÄÖÜ]/.test(t)) {
    t = t.charAt(0) + t.slice(1).toLowerCase();
  }
  return t;
}
// Dezimalpunkt in Messwerten („18.4 Mbit/s“) als deutsches Komma, ohne IP-Adressen anzufassen.
function deNum(s) { return String(s == null ? '' : s).replace(/(^|[^\d.])(\d+)\.(\d+)(?![\d.])/g, '$1$2,$3'); }
function fmt1(v) { return (Number(v) || 0).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
function fmt2(v) { return (Number(v) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function timeNow() {
  return new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
// Schreibt nur, wenn sich der Inhalt geändert hat: offene Zeilen und Fokus bleiben bei Live-Updates erhalten.
function setHTML(el, html) {
  if (!el) return;
  if (el.__html !== html) { el.innerHTML = html; el.__html = html; }
}
function setText(el, txt) {
  if (el && el.textContent !== String(txt)) el.textContent = String(txt);
}

// ─── ZUSTAND ───
var state = {
  simMode: 'live',
  view: 'uebersicht',
  containerFilter: 'all',
  embedMode: 'proxy',
  embedsMounted: false,
  liveConnected: false,
  everConnected: false,
  failNotified: false,
  pollEverySec: 5,
  openFolds: new Set(),
  lastPayload: null,
  beszelDirectURL: 'http://192.168.178.90:8099',
  beszelFrameURL: '/beszel',
  kumaDirectURL: 'http://192.168.178.90:3001/status/overview',
  kumaFrameURL: '/status/overview',
  proxyAvailable: false,
  activeBeszelSrc: '',
  activeKumaSrc: '',
  wakeLock: null
};

// ─── TOASTS (EIN SATZ, ENDET MIT PUNKT) ───
function toast(msg, kind) {
  var stack = $('#toast-stack');
  if (!stack) return;
  var el = document.createElement('div');
  el.className = 'toast' + (kind ? ' toast--' + kind : '');
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(function () { el.remove(); }, 4200);
}

// ─── GERÄTE-EINSTELLUNGEN (localStorage, gleiche Regeln wie boot.js) ───
var PREFS_KEY = 'noc_ui_prefs';
function readPrefs() {
  var p = { v: 2, theme: 'system', view: 'standard', embed: 'proxy' };
  try {
    var raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (raw && raw.v === 2) {
      if (raw.theme === 'day' || raw.theme === 'night') p.theme = raw.theme;
      if (raw.view === 'kiosk') p.view = 'kiosk';
      if (raw.embed === 'direct') p.embed = 'direct';
    }
  } catch (e) {}
  return p;
}
function writePrefs(patch) {
  var p = readPrefs();
  Object.keys(patch).forEach(function (k) { p[k] = patch[k]; });
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) {}
  updatePrefSummary();
}

var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
var THEME_LABEL = { system: 'System', day: 'Tag', night: 'Nacht' };

function applyTheme(pref) {
  var root = document.documentElement;
  if (pref !== 'day' && pref !== 'night') pref = 'system';
  var resolved = pref === 'system' ? (darkQuery && darkQuery.matches ? 'night' : 'day') : pref;
  root.setAttribute('data-theme-pref', pref);
  root.setAttribute('data-theme', resolved);
  $$('[data-theme-btn]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-btn') === pref));
  });
  // Browserleiste: bei „System“ entscheidet das Gerät, sonst die gewählte Fläche.
  var mL = $('#meta-theme-light'), mD = $('#meta-theme-dark');
  var forced = resolved === 'night' ? '#101113' : '#F5F2EC';
  if (mL) mL.setAttribute('content', pref === 'system' ? '#F5F2EC' : forced);
  if (mD) mD.setAttribute('content', pref === 'system' ? '#101113' : forced);
}
if (darkQuery) {
  var onSchemeChange = function () { if (readPrefs().theme === 'system') applyTheme('system'); };
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSchemeChange);
  else if (darkQuery.addListener) darkQuery.addListener(onSchemeChange);
}

function applyView(view) {
  view = view === 'kiosk' ? 'kiosk' : 'standard';
  document.documentElement.setAttribute('data-view', view);
  $$('[data-view-btn]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view-btn') === view));
  });
  if (view === 'kiosk') requestWakeLock(); else releaseWakeLock();
}

function applyEmbedMode(mode) {
  state.embedMode = mode === 'direct' ? 'direct' : 'proxy';
  $$('[data-embed-mode]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-embed-mode') === state.embedMode));
  });
}

function updatePrefSummary() {
  var p = readPrefs();
  var txt = THEME_LABEL[p.theme] + (p.view === 'kiosk' ? ', Kiosk' : '');
  $$('[data-pref-summary]').forEach(function (el) { setText(el, txt); });
}

// ─── BILDSCHIRM WACH HALTEN (NUR KIOSK) ───
function requestWakeLock() {
  if (!('wakeLock' in navigator) || state.wakeLock || document.hidden) return;
  navigator.wakeLock.request('screen').then(function (lock) {
    state.wakeLock = lock;
    lock.addEventListener('release', function () { state.wakeLock = null; });
  }).catch(function () {});
}
function releaseWakeLock() {
  if (state.wakeLock) { state.wakeLock.release().catch(function () {}); state.wakeLock = null; }
}
document.addEventListener('visibilitychange', function () {
  if (!document.hidden && document.documentElement.getAttribute('data-view') === 'kiosk') requestWakeLock();
});

// ─── VOLLBILD ───
function syncFullscreenButtons() {
  var on = Boolean(document.fullscreenElement);
  $$('[data-action="fullscreen"]').forEach(function (b) { b.setAttribute('aria-pressed', String(on)); });
  $$('[data-fullscreen-label]').forEach(function (l) { setText(l, on ? 'Vollbild beenden' : 'Vollbild starten'); });
}
document.addEventListener('fullscreenchange', syncFullscreenButtons);
function toggleFullscreen() {
  var de = document.documentElement;
  if (!de.requestFullscreen) { toast('Dieser Browser kann kein Vollbild.', 'error'); return; }
  if (!document.fullscreenElement) {
    de.requestFullscreen().then(requestWakeLock).catch(function () { toast('Vollbild wurde vom Browser abgelehnt.', 'error'); });
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(function () {});
  }
}

// ─── ROUTER (HASH-ADRESSEN, DESIGN.md 9.3) ───
var VIEWS = {
  '': { id: 'uebersicht', title: 'Übersicht' },
  'dienste': { id: 'dienste', title: 'Dienste' },
  'updates': { id: 'updates', title: 'Updates' },
  'verlauf': { id: 'verlauf', title: 'Verlauf' },
  'monitoring': { id: 'monitoring', title: 'Monitoring' },
  'mehr': { id: 'mehr', title: 'Mehr' },
  'einstellungen': { id: 'einstellungen', title: 'Einstellungen' }
};
// Unterseiten von „Mehr“: auf dem Handy bleibt „Mehr“ markiert.
var MOBILE_PARENT = { monitoring: 'mehr', einstellungen: 'mehr' };

function parseHash() {
  var h = (location.hash || '').replace(/^#\/?/, '');
  var q = '';
  var qi = h.indexOf('?');
  if (qi !== -1) { q = h.slice(qi + 1); h = h.slice(0, qi); }
  var params = {};
  q.split('&').forEach(function (pair) {
    if (!pair) return;
    var kv = pair.split('=');
    params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
  });
  return { path: h.replace(/\/$/, ''), params: params };
}

function route(isInitial) {
  var r = parseHash();
  var def = VIEWS[r.path];
  if (!def) {
    // Alte Reiter-Namen und Unbekanntes führen zur nächsthöheren Ebene.
    var legacy = { 'noc': '', 'wud': 'updates', 'telemetry': 'verlauf', 'kuma-beszel': 'monitoring' };
    location.replace('#/' + (legacy[r.path] != null ? legacy[r.path] : ''));
    return;
  }
  var changed = state.view !== def.id;
  state.view = def.id;
  $$('.view').forEach(function (v) { v.hidden = v.getAttribute('data-view') !== def.id; });

  var mobileCurrent = MOBILE_PARENT[def.id] || def.id;
  $$('[data-nav]').forEach(function (a) {
    var target = a.getAttribute('data-nav');
    var isMobileItem = a.classList.contains('mbn-item');
    var current = isMobileItem ? target === mobileCurrent : target === def.id;
    if (current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = 'Server: ' + def.title;

  if (def.id === 'verlauf' && r.params.filter) setContainerFilter(r.params.filter);
  if (def.id === 'monitoring') ensureEmbedFramesLoaded(false);

  var anchor = r.params.sec ? document.getElementById('sec-' + r.params.sec) : null;
  if (anchor) {
    anchor.scrollIntoView({ block: 'start' });
  } else if (changed && !isInitial) {
    window.scrollTo(0, 0);
  }
  if (!isInitial && changed) {
    var main = $('#main');
    if (main) main.focus({ preventScroll: true });
  }
}
window.addEventListener('hashchange', function () { route(false); });

// ─── UHR ───
(function () {
  var clockEl = $('#hdr-clock');
  function tick() { setText(clockEl, timeNow()); }
  tick();
  setInterval(tick, 1000);
})();

// ─── KLICKS (EIN DELEGIERTER HANDLER) ───
document.addEventListener('click', function (e) {
  var t = e.target;
  if (!t || !t.closest) return;

  var b = t.closest('[data-theme-btn]');
  if (b) { var pref = b.getAttribute('data-theme-btn'); applyTheme(pref); writePrefs({ theme: pref }); return; }

  b = t.closest('[data-view-btn]');
  if (b) { var v = b.getAttribute('data-view-btn'); applyView(v); writePrefs({ view: v }); return; }

  b = t.closest('[data-embed-mode]');
  if (b) {
    applyEmbedMode(b.getAttribute('data-embed-mode'));
    writePrefs({ embed: state.embedMode });
    ensureEmbedFramesLoaded(true);
    toast(state.embedMode === 'proxy' ? 'Fenster laden jetzt über den Proxy.' : 'Fenster laden jetzt direkt.', 'ok');
    return;
  }

  b = t.closest('[data-embed-layout]');
  if (b) {
    var l = b.getAttribute('data-embed-layout');
    $$('[data-embed-layout]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    var g = $('#embed-grid');
    if (g) g.setAttribute('data-layout', l);
    return;
  }

  b = t.closest('[data-cfilter]');
  if (b) { setContainerFilter(b.getAttribute('data-cfilter')); return; }

  b = t.closest('[data-sim]');
  if (b) { setSimMode(b.getAttribute('data-sim')); return; }

  b = t.closest('[data-action]');
  if (b) {
    var act = b.getAttribute('data-action');
    if (act === 'fullscreen') toggleFullscreen();
    if (act === 'retry') { state.failNotified = false; fetchLive(true); }
    if (act === 'live') setSimMode('live');
    return;
  }

  if (t.closest('#reload-beszel')) {
    var frB = $('#iframe-beszel');
    if (frB) { state.activeBeszelSrc = computeEmbedURLs().beszel; frB.src = state.activeBeszelSrc; }
    return;
  }
  if (t.closest('#reload-kuma')) {
    var frK = $('#iframe-kuma');
    if (frK) { state.activeKumaSrc = computeEmbedURLs().kuma; frK.src = state.activeKumaSrc; }
  }
});

// Offene Einklappungen über Live-Updates hinweg merken.
document.addEventListener('toggle', function (e) {
  var d = e.target;
  if (!d || !d.getAttribute) return;
  var id = d.getAttribute('data-fold-id');
  if (!id) return;
  if (d.open) state.openFolds.add(id); else state.openFolds.delete(id);
}, true);
function openAttr(id) { return state.openFolds.has(id) ? ' open' : ''; }

// ─── MONITORING: EINGEBETTETE FENSTER ───
function computeEmbedURLs() {
  var useProxy = state.embedMode === 'proxy' && state.liveConnected && state.proxyAvailable;
  return {
    useProxy: useProxy,
    beszel: useProxy ? state.beszelFrameURL : state.beszelDirectURL,
    kuma: useProxy ? state.kumaFrameURL : state.kumaDirectURL
  };
}

function ensureEmbedFramesLoaded(forceReload) {
  var d = computeEmbedURLs();
  setText($('#hint-beszel'), d.useProxy
    ? 'Lädt über diesen Server (' + state.beszelFrameURL + '), damit der Browser das Fenster nicht blockiert.'
    : 'Lädt direkt von ' + state.beszelDirectURL + '. Bleibt das Fenster leer, stell unter Einstellungen auf Proxy um.');
  setText($('#hint-kuma'), d.useProxy
    ? 'Lädt über diesen Server (' + state.kumaFrameURL + '), damit der Browser das Fenster nicht blockiert.'
    : 'Lädt direkt von ' + state.kumaDirectURL + '. Bleibt das Fenster leer, stell unter Einstellungen auf Proxy um.');

  if (state.view !== 'monitoring' && !state.embedsMounted) return;
  state.embedsMounted = true;
  var frB = $('#iframe-beszel'), frK = $('#iframe-kuma');
  if (frB && (forceReload || state.activeBeszelSrc !== d.beszel)) { state.activeBeszelSrc = d.beszel; frB.src = d.beszel; }
  if (frK && (forceReload || state.activeKumaSrc !== d.kuma)) { state.activeKumaSrc = d.kuma; frK.src = d.kuma; }
}

// ─── SYMBOLE DER DIENSTE ───
// Schlüsselwörter (Teilstring, klein) -> Dateiname ohne -dark/-light.svg unter icons/.
// Quellen: Landingpage (site/icons) und homarr-labs/dashboard-icons. Keine selbst gezeichneten Symbole.
var SERVICE_ICON_RULES = [
  [['immich', 'fotos'], 'immich'],
  [['paperless', 'dokumente', 'document'], 'documents'],
  [['library', 'bibliothek'], 'library'],
  [['habits'], 'habits'],
  [['startseite', 'landingpage', 'landing page'], 'startseite'],
  [['authelia'], 'authelia'],
  [['home assistant', 'homeassistant', 'haos'], 'homeassistant'],
  [['portainer'], 'portainer'],
  [['proxmox'], 'proxmox'],
  [['nginx', 'proxy manager', 'npm'], 'npm'],
  [['forgejo', 'gitea'], 'forgejo'],
  [['wud', "what's up"], 'wud'],
  [['ntfy'], 'ntfy'],
  [['vaultwarden', 'bitwarden', 'passw'], 'vaultwarden'],
  [['uptime kuma', 'uptime-kuma', 'kuma'], 'uptime-kuma'],
  [['beszel'], 'beszel'],
  [['dozzle'], 'dozzle'],
  [['filebrowser'], 'filebrowser'],
  [['router', 'ubiquiti', 'unifi'], 'router'],
  [['server-dashboard', 'dashboard'], 'dashboard'],
  [['info-webseite', 'infowebseite', 'website', 'info.moritzhammer'], 'info']
];
function serviceIcon(svc) {
  var key = ((svc.id || '') + ' ' + (svc.name || '') + ' ' + (svc.category || '')).toLowerCase();
  for (var i = 0; i < SERVICE_ICON_RULES.length; i++) {
    var rule = SERVICE_ICON_RULES[i];
    for (var k = 0; k < rule[0].length; k++) {
      if (key.indexOf(rule[0][k]) !== -1) {
        return '<img class="svc-icon on-night" src="/icons/' + rule[1] + '-dark.svg" alt="" width="28" height="28" loading="lazy" />' +
               '<img class="svc-icon on-day" src="/icons/' + rule[1] + '-light.svg" alt="" width="28" height="28" loading="lazy" />';
      }
    }
  }
  // Ohne bekanntes Dienst-Icon: leerer Platzhalter, damit die Zeilen bündig bleiben.
  return '<span class="svc-icon-slot" aria-hidden="true"></span>';
}

function emptyState(title, text) {
  return '<li class="empty-state"><span class="empty-shapes" aria-hidden="true"><span class="s-circle"></span><span class="s-square"></span><span class="s-tri"></span></span>' +
    '<strong>' + esc(title) + '</strong>' + (text ? '<span class="hint">' + text + '</span>' : '') + '</li>';
}
function detailItems(lines) {
  return (lines || []).filter(Boolean).map(function (l) { return '<li>' + esc(tidy(l)) + '</li>'; }).join('');
}

var LEVEL_TEXT = { ok: 'Alles in Ordnung', warn: 'Bitte prüfen', crit: 'Eingriff nötig', sync: 'Verbinde …' };
var STATUS_TAG = { ok: 'Normal', warn: 'Erhöht', crit: 'Kritisch' };

// ─── VERLAUF: DIAGRAMME ───
function buildPoints(arr, w, h, maxVal, padY) {
  if (!arr || arr.length < 2) return '0,' + (h - padY) + ' ' + w + ',' + (h - padY);
  var n = arr.length;
  var cap = Math.max(maxVal, 0.001);
  return arr.map(function (v, i) {
    var x = Math.round((i / (n - 1)) * w);
    var ratio = Math.min(1, Math.max(0, v / cap));
    var y = Math.round((h - padY) - ratio * (h - padY * 2));
    return x + ',' + y;
  }).join(' ');
}
function formatMbps(mbps) {
  if (mbps < 1) return Math.round(mbps * 1000).toLocaleString('de-DE') + ' Kbit/s';
  if (mbps >= 100) return Math.round(mbps).toLocaleString('de-DE') + ' Mbit/s';
  return fmt1(mbps) + ' Mbit/s';
}

function renderLiveCharts(data) {
  var inf = data.infrastructure;
  if (!inf) return;
  var gauges = inf.gauges || [];
  var cpuG = gauges.filter(function (g) { return g.id === 'cpu'; })[0];
  var ramG = gauges.filter(function (g) { return g.id === 'ram'; })[0];
  if (data.hostname) setText($('#tele-host-meta'), 'Host ' + data.hostname + ', letzte 2 Minuten');
  if (cpuG) setText($('#chart-cpu-val'), fmt1(cpuG.value) + ' %');
  if (ramG) setText($('#chart-ram-val'), fmt1(ramG.value) + ' %');

  var cpuPts = buildPoints(inf.cpu_history || [0, 0], 360, 110, 100, 6);
  var ramPts = buildPoints(inf.ram_history || [0, 0], 360, 110, 100, 6);
  var el;
  if ((el = $('#chart-cpu-line'))) el.setAttribute('points', cpuPts);
  if ((el = $('#chart-cpu-area'))) el.setAttribute('points', '0,110 ' + cpuPts + ' 360,110');
  if ((el = $('#chart-ram-line'))) el.setAttribute('points', ramPts);
  if ((el = $('#chart-ram-area'))) el.setAttribute('points', '0,110 ' + ramPts + ' 360,110');

  var net = inf.network;
  if (net) {
    setText($('#chart-net-val'), deNum(net.inbound_str) + ' / ' + deNum(net.outbound_str));
    var all = (net.in_history || []).concat(net.out_history || []);
    var peak = all.reduce(function (m, x) { return Math.max(m, x); }, 0);
    var cap = Math.max(peak * 1.2, 0.01);
    setText($('#chart-net-peak'), 'Spitze ' + formatMbps(peak));
    if ((el = $('#chart-net-in'))) el.setAttribute('points', buildPoints(net.in_history || [0, 0], 360, 110, cap, 6));
    if ((el = $('#chart-net-out'))) el.setAttribute('points', buildPoints(net.out_history || [0, 0], 360, 110, cap, 6));
  }
}

var HEALTH = {
  healthy: ['Gesund', 'ok'], running: ['Läuft', 'ok'], unhealthy: ['Nicht gesund', 'crit'],
  stopped: ['Gestoppt', 'crit'], exited: ['Gestoppt', 'crit'], starting: ['Startet', 'warn']
};

function setContainerFilter(filter) {
  state.containerFilter = ['all', 'unhealthy', 'restarts'].indexOf(filter) !== -1 ? filter : 'all';
  $$('[data-cfilter]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-cfilter') === state.containerFilter));
  });
  if (state.lastPayload) renderContainerExplorer(state.lastPayload.containers);
}

function renderContainerExplorer(containers) {
  var list = $('#container-explorer-grid');
  if (!list) return;
  if (!Array.isArray(containers) || containers.length === 0) {
    setHTML(list, emptyState('Keine Container gefunden.', 'Der Server braucht Lesezugriff auf <code>/var/run/docker.sock</code>.'));
    return;
  }
  var filtered = containers.filter(function (c) {
    if (state.containerFilter === 'unhealthy') return c.health !== 'healthy' && c.health !== 'running';
    if (state.containerFilter === 'restarts') return c.restarts > 0;
    return true;
  });
  if (filtered.length === 0) {
    setHTML(list, emptyState(state.containerFilter === 'unhealthy' ? 'Alle Container sind gesund.' : 'Kein Container wurde neu gestartet.', ''));
    return;
  }
  setHTML(list, filtered.map(function (c) {
    var id = 'ce-' + c.name;
    var h = HEALTH[c.health] || [tidy(c.health || 'Unbekannt'), 'info'];
    var ports = (c.ports && c.ports.length) ? c.ports.join(', ') : 'Nur intern';
    return '<li class="row-item"><details class="xrow" data-fold-id="' + esc(id) + '"' + openAttr(id) + '>' +
      '<summary><span class="xrow-main"><span class="xrow-name">' + esc(c.name) + '</span>' +
      '<span class="xrow-sub">Stack ' + esc(c.stack || 'ohne') + ', ' + esc(c.restarts) + (c.restarts === 1 ? ' Neustart' : ' Neustarts') + '</span></span>' +
      '<span class="xrow-end"><span class="badge badge--' + h[1] + '">' + esc(h[0]) + '</span></span></summary>' +
      '<div class="xrow-body"><ul class="detail-list">' +
        '<li class="detail-row"><span>Image</span><code>' + esc(c.image) + '</code></li>' +
        '<li class="detail-row"><span>Status</span><span>' + esc(c.status_text) + '</span></li>' +
        '<li class="detail-row"><span>Ports</span><code>' + esc(ports) + '</code></li>' +
        (c.oom_killed ? '<li class="detail-row"><span>Speicher</span><strong>Wegen Speicherlimit beendet</strong></li>' : '') +
      '</ul></div></details></li>';
  }).join(''));
}

function renderSSLInspector(certs) {
  var list = $('#ssl-inspector-grid');
  if (!list) return;
  if (!Array.isArray(certs) || certs.length === 0) {
    setHTML(list, emptyState('Keine Domains eingetragen.', 'Trag sie in Portainer als <code>SSL_DOMAINS</code> ein.'));
    return;
  }
  setHTML(list, certs.map(function (c) {
    var id = 'ssl-' + c.domain;
    var lvl = !c.valid || c.days_left < 7 ? 'crit' : (c.days_left <= 21 ? 'warn' : 'ok');
    var badge = !c.valid ? 'Fehler' : (c.days_left + ' Tage');
    return '<li class="row-item"><details class="xrow" data-fold-id="' + esc(id) + '"' + openAttr(id) + '>' +
      '<summary><span class="xrow-main"><span class="xrow-name">' + esc(c.domain) + '</span>' +
      '<span class="xrow-sub">' + esc(c.valid ? ('Gültig bis ' + c.not_after) : (c.error || 'TLS-Fehler')) + '</span></span>' +
      '<span class="xrow-end"><span class="badge badge--' + lvl + '">' + esc(badge) + '</span></span></summary>' +
      '<div class="xrow-body"><ul class="detail-list">' +
        '<li class="detail-row"><span>Aussteller</span><span>' + esc(c.issuer || 'unbekannt') + '</span></li>' +
        '<li class="detail-row"><span>Ablauf</span><span>' + esc(c.not_after || 'unbekannt') + '</span></li>' +
        '<li><a class="text-link" href="https://' + esc(c.domain) + '" target="_blank" rel="noopener">Seite öffnen <span aria-hidden="true">↗</span></a></li>' +
      '</ul></div></details></li>';
  }).join(''));
}

// ─── UPDATES (WHAT'S UP DOCKER) ───
function renderWUD(wud) {
  if (!wud) return;
  var count = wud.available ? (wud.updates_available || 0) : 0;
  $$('[data-updates-count]').forEach(function (el) { el.hidden = count === 0; setText(el, count); });
  $$('[data-updates-dot]').forEach(function (el) { el.hidden = count === 0; });
  var tab = $('.nav-tab[data-nav="updates"]');
  if (tab) tab.setAttribute('aria-label', count ? 'Updates, ' + count + ' verfügbar' : 'Updates');

  var openWud = $('#open-wud');
  if (openWud) { if (wud.url) { openWud.href = wud.url; openWud.hidden = false; } else { openWud.hidden = true; } }

  var card = $('#cnt-wud');
  if (card) {
    card.setAttribute('data-status', !wud.available ? 'none' : (count > 0 ? 'warn' : 'ok'));
    setText($('.mini-kpi-num', card), wud.available ? count : '–');
    setText($('#cnt-wud-sub'), !wud.available ? 'Nicht verbunden' : (count > 0 ? 'von ' + wud.total_watched + ' Containern' : 'Alle aktuell'));
  }

  setText($('#wud-status-summary'), wud.available
    ? (count === 1 ? '1 Update' : count + ' Updates') + ' für ' + wud.total_watched + ' Container'
    : 'What\'s Up Docker nicht verbunden');

  var list = $('#wud-updates-grid');
  if (!list) return;
  if (!wud.available) {
    setHTML(list, '<li class="alert-box" role="alert"><strong>What\'s Up Docker ist nicht erreichbar.</strong>' +
      '<span>Ursache: ' + esc(tidy(wud.error || 'kein Port gefunden')) + '. Setz in Portainer <code>WUD_URL=http://192.168.178.90:&lt;Port&gt;</code>.</span></li>');
  } else if (!wud.updates || wud.updates.length === 0) {
    setHTML(list, emptyState('Alles aktuell.', 'Alle ' + esc(wud.total_watched) + ' überwachten Container laufen auf dem neuesten Image.'));
  } else {
    setHTML(list, wud.updates.map(function (u) {
      var diff = (u.semver_diff || '').toLowerCase();
      var diffBadge = diff === 'major' ? '<span class="badge badge--crit">Major</span>'
        : diff === 'minor' ? '<span class="badge badge--warn">Minor</span>'
        : diff === 'patch' ? '<span class="badge badge--info">Patch</span>'
        : '<span class="badge badge--update">Update</span>';
      return '<li class="upd-row' + (diff === 'major' ? ' is-major' : '') + '">' +
        '<div class="upd-top"><span class="upd-name">' + esc(u.container) + '</span>' +
        '<span class="upd-badges">' + (u.caution_db ? '<span class="badge badge--update" title="Datenbank-App: vor dem Update sichern">Vorher sichern</span>' : '') + diffBadge + '</span></div>' +
        '<span class="upd-image">' + esc(u.image) + '</span>' +
        '<div class="upd-versions"><span class="upd-old">' + esc(u.current_tag) + '</span><span aria-hidden="true">→</span><span class="sr-only">auf</span>' +
        '<span class="upd-new">' + esc(u.new_tag) + '</span>' +
        (u.release_link ? '<a class="text-link" href="' + esc(u.release_link) + '" target="_blank" rel="noopener">Versionshinweise <span aria-hidden="true">↗</span></a>' : '') +
        '</div></li>';
    }).join(''));
  }
}

// ─── DIENSTE: STARTER-LISTE ───
function renderServiceLinks(data) {
  var host = data.host_ip || '192.168.178.90';
  var embeds = data.embeds || {};
  var items = (data.critical_services || []).map(function (s) {
    return { name: s.name, category: s.category, url: s.target, online: s.online, latency: s.latency, id: s.id, monitored: true };
  });
  var extras = [
    { name: 'Beszel', category: 'Host-Metriken', url: embeds.beszel_url || ('http://' + host + ':8099') },
    { name: 'Dozzle', category: 'Container-Logs', url: embeds.dozzle_url || ('http://' + host + ':8888') },
    { name: 'Filebrowser', category: 'Dateien im Browser', url: 'http://' + host + ':8082' }
  ];
  if (embeds.wud_url) extras.push({ name: 'What\'s Up Docker', category: 'Image-Updates', url: embeds.wud_url, id: 'wud' });
  extras.forEach(function (x) {
    var dup = items.some(function (i) { return i.name.toLowerCase() === x.name.toLowerCase(); });
    if (!dup) items.push(x);
  });

  setText($('#svc-count'), items.length + ' Dienste');
  setHTML($('#service-links'), items.map(function (s) {
    var port = '';
    try { var u = new URL(s.url); port = u.port ? ':' + u.port : u.host; } catch (e) { port = s.url || ''; }
    var status = s.monitored
      ? '<span class="svc-state-line"><span class="status-dot" data-up="' + (s.online ? 'true' : 'false') + '" aria-hidden="true"></span>' + (s.online ? 'Online' : 'Offline') + '</span>'
      : '';
    return '<li><a class="link-row" href="' + esc(s.url) + '" target="_blank" rel="noopener" title="' + esc(s.name) + ' in neuem Tab öffnen">' +
      serviceIcon(s) +
      '<span class="link-text"><span class="link-name">' + esc(s.name) + '</span><span class="link-sub">' + esc(tidy(s.category)) + ', ' + esc(port) + '</span></span>' +
      '<span class="link-end">' + status + '<span class="link-arrow" aria-hidden="true">↗</span></span></a></li>';
  }).join(''));

  // Werkzeuge auf „Mehr“
  var tools = [
    { name: 'Beszel', url: embeds.beszel_url || ('http://' + host + ':8099') },
    { name: 'Uptime Kuma', url: embeds.kuma_url || ('http://' + host + ':3001/status/overview') },
    { name: 'Dozzle', url: embeds.dozzle_url || ('http://' + host + ':8888') }
  ];
  if (embeds.wud_url) tools.push({ name: 'What\'s Up Docker', url: embeds.wud_url, id: 'wud' });
  setHTML($('#more-tool-links'), tools.map(function (t) {
    return '<li><a class="more-row" href="' + esc(t.url) + '" target="_blank" rel="noopener">' +
      '<span class="more-ico" aria-hidden="true">' + serviceIcon(t) + '</span>' +
      '<span class="more-name">' + esc(t.name) + '</span><span class="more-count" aria-hidden="true">↗</span></a></li>';
  }).join(''));
}

function renderEmbeds(embeds, beszel, kuma) {
  if (embeds) {
    state.proxyAvailable = Boolean(embeds.proxy_enabled);
    if (embeds.beszel_url) {
      state.beszelDirectURL = embeds.beszel_url;
      setText($('#url-label-beszel'), embeds.beszel_url);
      var ob = $('#open-beszel'); if (ob) ob.href = embeds.beszel_url;
    }
    if (embeds.beszel_frame_url) state.beszelFrameURL = embeds.beszel_frame_url;
    if (embeds.kuma_url) {
      state.kumaDirectURL = embeds.kuma_url;
      setText($('#url-label-kuma'), embeds.kuma_url);
      var ok = $('#open-kuma'); if (ok) ok.href = embeds.kuma_url;
    }
    if (embeds.kuma_frame_url) state.kumaFrameURL = embeds.kuma_frame_url;
    var dB = $('#dot-beszel'), dK = $('#dot-kuma');
    if (dB) dB.setAttribute('data-up', String(Boolean(embeds.beszel_online)));
    if (dK) dK.setAttribute('data-up', String(Boolean(embeds.kuma_online)));
    var both = embeds.beszel_online && embeds.kuma_online;
    setText($('#more-monitoring-state'), both ? 'Erreichbar' : 'Gestört');
    ensureEmbedFramesLoaded(false);
  }

  var bBar = $('#beszel-hosts-bar');
  if (bBar) {
    if (beszel && beszel.available && Array.isArray(beszel.hosts) && beszel.hosts.length) {
      bBar.hidden = false;
      setHTML(bBar, beszel.hosts.map(function (h) {
        var down = h.status !== 'up';
        return '<li class="chip' + (down ? ' is-down' : '') + '"><span class="status-dot" data-up="' + String(!down) + '" aria-hidden="true"></span>' +
          esc(h.name) + ' <span class="meta-label">CPU ' + Math.round(h.cpu) + ' %, RAM ' + Math.round(h.mem) + ' %, Disk ' + Math.round(h.disk) + ' %' +
          (h.temp > 0 ? ', ' + Math.round(h.temp) + ' °C' : '') + '</span></li>';
      }).join(''));
    } else { bBar.hidden = true; }
  }
  var kBar = $('#kuma-monitors-bar');
  if (kBar) {
    if (kuma && kuma.available && Array.isArray(kuma.monitors) && kuma.monitors.length) {
      kBar.hidden = false;
      setHTML(kBar, kuma.monitors.map(function (m) {
        return '<li class="chip' + (!m.online ? ' is-down' : '') + '"><span class="status-dot" data-up="' + String(Boolean(m.online)) + '" aria-hidden="true"></span>' +
          esc(m.name) + ' <span class="meta-label">' + (m.online ? Math.round(m.latency_ms) + ' ms' : 'Offline') + '</span></li>';
      }).join(''));
    } else { kBar.hidden = true; }
  }
}

// ─── HAUPT-RENDERER ───
function renderPayload(data) {
  if (!data) return;
  var level = (data.verdict && data.verdict.level) || 'ok';

  // Gesamtzustand: Kopfzeile, Streifen
  var pill = $('#status-pill');
  if (pill) pill.setAttribute('data-level', level);
  setText($('#status-pill-text'), LEVEL_TEXT[level] || LEVEL_TEXT.ok);
  if (pill) pill.setAttribute('title', 'Gesamtzustand: ' + (LEVEL_TEXT[level] || ''));
  var verdict = $('#verdict');
  if (verdict) verdict.setAttribute('data-level', level);
  if (data.verdict) setText($('#verdict-text'), tidy(data.verdict.text));
  if (data.sources && data.sources.length) setText($('#verdict-sources'), 'Quellen: ' + data.sources.join(', ') + '.');

  var host = data.hostname || data.host_ip || 'Docker-Host';
  setText($('#ov-host'), host + (data.uptime_human ? ', läuft seit ' + data.uptime_human : ''));
  setText($('#footer-host'), 'Docker-Host ' + (data.host_ip || ''));

  // Kennzahlen
  (data.executive_summary || []).forEach(function (item) {
    var card = $('[data-exec-id="' + item.id + '"]');
    if (!card) return;
    card.setAttribute('data-status', item.status || 'ok');
    setText($('.kpi-value', card), tidy(item.value));
    setText($('.kpi-sub', card), tidy(item.sub));
    var lines = (item.details && item.details.length ? item.details : [item.sub]).slice(0, 8);
    if (item.source) lines = lines.concat(['Quelle: ' + item.source]);
    setHTML($('.detail-list', card), detailItems(lines));
  });

  // Dienste-Kacheln
  var matrix = $('#services-matrix');
  if (matrix && Array.isArray(data.critical_services)) {
    setHTML(matrix, data.critical_services.length ? data.critical_services.map(function (s) {
      return '<li class="svc-tile' + (s.online ? '' : ' is-offline') + '"' + (s.online ? '' : ' title="' + esc(tidy(s.latency)) + '"') + '>' + serviceIcon(s) +
        '<span class="svc-name">' + esc(s.name) + '</span>' +
        '<span class="svc-cat">' + esc(tidy(s.category)) + '</span>' +
        '<span class="svc-state"><span class="svc-state-line"><span class="status-dot" data-up="' + String(Boolean(s.online)) + '" aria-hidden="true"></span>' +
        (s.online ? 'Online' : 'Offline') + '</span>' + (s.online ? '<span class="meta-label">' + esc(deNum(tidy(s.latency))) + '</span>' : '') + '</span></li>';
    }).join('') : emptyState('Keine Dienste eingetragen.', 'Trag sie in Portainer als <code>CRITICAL_SERVICES</code> ein.'));
  }

  // Host
  var inf = data.infrastructure;
  if (inf) {
    (inf.gauges || []).forEach(function (g) {
      var card = $('[data-gauge-id="' + g.id + '"]');
      if (!card) return;
      var st = g.status || 'ok';
      card.setAttribute('data-status', st);
      setText($('.gauge-num', card), Math.round(g.value) + ' ' + (g.unit || '%'));
      setText($('.state-tag', card), STATUS_TAG[st] || tidy(g.state_tag));
      setText($('.gauge-detail', card), deNum(tidy(g.detail)));
      var fill = $('.bar-fill', card);
      if (fill) fill.style.width = Math.min(100, Math.max(0, g.value)) + '%';
      var lines = (g.extra && g.extra.length ? g.extra : []).map(deNum);
      if (g.threshold) lines.push(g.threshold);
      setHTML($('.detail-list', card), detailItems(lines));
    });
    var net = inf.network;
    if (net) {
      setText($('#net-iface-label'), net.interface || 'eth0');
      setText($('#net-in-val'), deNum(net.inbound_str));
      setText($('#net-out-val'), deNum(net.outbound_str));
      var maxRate = (net.in_history || []).concat(net.out_history || []).reduce(function (m, x) { return Math.max(m, x); }, 0.01);
      var sIn = $('#spark-in'), sOut = $('#spark-out');
      if (sIn) sIn.setAttribute('points', buildPoints((net.in_history || []).slice(-18), 240, 28, maxRate * 1.15, 3));
      if (sOut) sOut.setAttribute('points', buildPoints((net.out_history || []).slice(-18), 240, 28, maxRate * 1.15, 3));
      setHTML($('#net-details'),
        '<li class="detail-row"><span>Schnittstelle</span><code>' + esc(net.interface || 'eth0') + '</code></li>' +
        '<li class="detail-row"><span>Empfangen gesamt</span><span>' + fmt2(net.rx_total_gb) + ' GB</span></li>' +
        '<li class="detail-row"><span>Gesendet gesamt</span><span>' + fmt2(net.tx_total_gb) + ' GB</span></li>');
    }
  }

  // Container
  var ch = data.container_health;
  if (ch) {
    var setMini = function (id, num, status) {
      var el = $(id);
      if (!el) return;
      el.setAttribute('data-status', status);
      setText($('.mini-kpi-num', el), num);
    };
    setMini('#cnt-healthy', ch.available ? ch.healthy : '–', !ch.available ? 'none' : (ch.unhealthy > 0 ? 'warn' : 'ok'));
    setText($('#cnt-healthy-sub'), ch.available ? 'von ' + ch.total + ' Containern' : 'Docker-Socket fehlt');
    setMini('#cnt-unhealthy', ch.available ? ch.unhealthy : '–', !ch.available ? 'none' : (ch.unhealthy > 0 ? 'crit' : 'ok'));
    setMini('#cnt-restarts', ch.available ? ch.restarts : '–', !ch.available ? 'none' : (ch.restarts >= 5 ? 'crit' : (ch.restarts > 0 ? 'warn' : 'ok')));

    var rl = $('#restart-list');
    var wud = data.wud || {};
    var rows = [];
    if (!ch.available) {
      rows.push('<li class="row-item"><span class="row-main">Docker-Socket ist nicht eingebunden.<span class="row-sub">Ohne ihn gibt es keine Container-Daten.</span></span></li>');
    } else {
      (ch.top_restarts || []).slice(0, 3).forEach(function (r) {
        rows.push('<li class="row-item"><span class="row-main">' + esc(r.name) + '<span class="row-sub">' + esc(tidy(r.reason)) + '</span></span><span class="row-end">' + esc(r.count) + '×</span></li>');
      });
      if (!rows.length && wud.available && wud.updates && wud.updates.length) {
        wud.updates.slice(0, 3).forEach(function (u) {
          rows.push('<li class="row-item"><span class="row-main">' + esc(u.container) + '<span class="row-sub">Update ' + esc(u.current_tag) + ' auf ' + esc(u.new_tag) + '</span></span><span class="badge badge--update">Update</span></li>');
        });
      }
      if (!rows.length) rows.push('<li class="row-item"><span class="row-main">Nichts auffällig.<span class="row-sub">Keine Neustarts, keine offenen Updates.</span></span></li>');
    }
    setHTML(rl, rows.join(''));
  }

  // Meldungen
  var incList = $('#incidents-list');
  if (incList && Array.isArray(data.incidents)) {
    setHTML(incList, data.incidents.length ? data.incidents.slice(0, 5).map(function (inc) {
      var id = 'inc-' + (inc.title || '');
      var lvl = inc.level === 'crit' ? 'crit' : (inc.level === 'warn' ? 'warn' : 'info');
      var label = tidy(inc.badge || (lvl === 'crit' ? 'Kritisch' : lvl === 'warn' ? 'Warnung' : 'Info'));
      var cls = /update/i.test(label) ? 'update' : lvl;
      return '<li class="inc-item" data-level="' + lvl + '"><details data-fold-id="' + esc(id) + '"' + openAttr(id) + '>' +
        '<summary class="inc-row"><span class="badge badge--' + cls + '">' + esc(label) + '</span>' +
        '<span class="inc-text"><span class="inc-title">' + esc(tidy(inc.title)) + '</span><span class="inc-meta">' + esc(tidy(inc.meta)) + '</span></span>' +
        '<span class="inc-end">' + esc(tidy(inc.time)) + '</span></summary>' +
        '<p class="inc-detail">' + esc(deNum(tidy(inc.detail || inc.meta))) + '</p></details></li>';
    }).join('') : emptyState('Keine Meldungen.', 'Alles ruhig auf dem Server.'));
  }

  renderWUD(data.wud);
  renderServiceLinks(data);
  renderEmbeds(data.embeds, data.beszel, data.kuma);
  renderLiveCharts(data);
  renderContainerExplorer(data.containers);
  renderSSLInspector(data.ssl_certs);
  state.lastPayload = data;
}

// ─── DATENQUELLE: LIVE, BEISPIEL, TEST ───
function setConnState(kind) {
  var pill = $('#conn-pill');
  if (pill) pill.setAttribute('data-state', kind);
  var txt = kind === 'live' ? 'Live, Stand ' + timeNow()
    : kind === 'demo' ? 'Beispielwerte'
    : kind === 'test' ? 'Testdaten' : 'Verbinde …';
  setText($('#conn-pill-text'), txt);

  var banner = $('#data-banner');
  if (!banner) return;
  var btn = $('button', banner);
  if (kind === 'demo') {
    banner.hidden = false;
    banner.setAttribute('data-kind', 'demo');
    setText($('#data-banner-text'), 'Keine Verbindung zum Server. Du siehst Beispielwerte.');
    if (btn) { btn.setAttribute('data-action', 'retry'); setText(btn, 'Erneut versuchen'); btn.title = 'Erneut verbinden'; }
  } else if (kind === 'test') {
    banner.hidden = false;
    banner.setAttribute('data-kind', 'test');
    setText($('#data-banner-text'), 'Du siehst Testdaten, keine echten Werte.');
    if (btn) { btn.setAttribute('data-action', 'live'); setText(btn, 'Zurück zu Live'); btn.title = 'Live-Daten anzeigen'; }
  } else {
    banner.hidden = true;
  }
}

var demoData = {
  hostname: 'docker-host',
  host_ip: '192.168.178.90',
  uptime_human: '14d 6h',
  sources: ['Docker Engine', 'Host /proc', 'Uptime Kuma', 'Beszel', 'WUD'],
  verdict: { level: 'ok', text: 'Alles in Ordnung. Kein Eingriff nötig.' },
  executive_summary: [
    { id: 'services-online', value: '6 / 6', source: 'Uptime Kuma', status: 'ok', sub: '100 % verfügbar', details: ['Vaultwarden: 4 ms', 'Immich: 8 ms', 'Paperless-ngx: 6 ms', 'Nginx Proxy Manager: 3 ms', 'Uptime Kuma: 5 ms', 'Website: 2 ms'] },
    { id: 'hosts-online', value: '1 / 1', source: 'Beszel', status: 'ok', sub: 'Docker-Host, seit 14d 6h', details: ['Docker-Host: CPU 24 %, RAM 52 %, Disk 58 %'] },
    { id: 'containers-healthy', value: '14 / 14', source: 'Docker', status: 'ok', sub: '14 laufen, keiner gestört', details: ['Gesund oder laufend: 14', 'Nicht gesund: 0', 'Neustarts: 0', 'Updates: 2'] },
    { id: 'ssl-status', value: '68 Tage', source: 'Live TLS', status: 'ok', sub: 'Kürzeste Laufzeit: info.moritzhammer.org', details: ['info.moritzhammer.org: noch 68 Tage'] }
  ],
  critical_services: [
    { id: 'vaultwarden', name: 'Vaultwarden', category: 'Passwort-Manager', target: 'http://192.168.178.90:8081', online: true, latency: '4 ms' },
    { id: 'immich', name: 'Immich', category: 'Fotoverwaltung', target: 'http://192.168.178.90:2283', online: true, latency: '8 ms' },
    { id: 'paperless-ngx', name: 'Paperless-ngx', category: 'Dokumente', target: 'http://192.168.178.90:8000', online: true, latency: '6 ms' },
    { id: 'nginx-proxy-manager', name: 'Nginx Proxy Manager', category: 'Reverse Proxy und SSL', target: 'http://192.168.178.90:81', online: true, latency: '3 ms' },
    { id: 'uptime-kuma', name: 'Uptime Kuma', category: 'Monitoring', target: 'http://192.168.178.90:3001', online: true, latency: '5 ms' },
    { id: 'website', name: 'Website', category: 'info.moritzhammer.org', target: 'http://192.168.178.90:8080', online: true, latency: '2 ms' }
  ],
  infrastructure: {
    source: 'Live /proc',
    cpu_history: [18, 22, 20, 26, 24, 21, 28, 25, 23, 24, 22, 24],
    ram_history: [50, 51, 51, 52, 52, 52, 53, 52, 52, 52, 52, 52],
    gauges: [
      { id: 'cpu', value: 24, unit: '%', status: 'ok', detail: '8 vCPU, Load 0.84', threshold: 'Normal unter 70 %, erhöht ab 70 %, kritisch über 85 %', extra: ['Load 1, 5 und 15 Min.: 0.84, 0.92, 0.88'] },
      { id: 'ram', value: 52, unit: '%', status: 'ok', detail: '16.6 / 32.0 GB belegt', threshold: 'Normal unter 75 %, erhöht ab 75 %, kritisch über 90 %', extra: ['Verfügbar: 15.4 GB', 'Buffers und Cache: 5.2 GB'] },
      { id: 'disk', value: 58, unit: '%', status: 'ok', detail: '580 GB / 1.0 TB', threshold: 'Normal unter 80 %, erhöht ab 80 %, kritisch über 90 %', extra: ['Frei: 420 GB auf /'] }
    ],
    network: { interface: 'ens18', inbound_str: '18.4 Mbit/s', outbound_str: '6.2 Mbit/s', rx_total_gb: 142.8, tx_total_gb: 64.1, in_history: [10, 14, 18, 15, 22, 19, 17, 18], out_history: [4, 5, 6, 5, 8, 7, 6, 6] }
  },
  container_health: { available: true, source: 'Docker Engine', healthy: 14, unhealthy: 0, total: 14, restarts: 0, top_restarts: [] },
  containers: [
    { name: 'vaultwarden', stack: 'vaultwarden', image: 'vaultwarden/server:latest', status_text: 'Up 14 days (healthy)', health: 'healthy', restarts: 0, ports: [':8081→80/tcp'] },
    { name: 'immich_server', stack: 'immich', image: 'ghcr.io/immich-app/immich-server:release', status_text: 'Up 14 days (healthy)', health: 'healthy', restarts: 0, ports: [':2283→2283/tcp'] },
    { name: 'paperless_webserver', stack: 'paperless', image: 'ghcr.io/paperless-ngx/paperless-ngx:latest', status_text: 'Up 14 days (healthy)', health: 'healthy', restarts: 0, ports: [':8000→8000/tcp'] },
    { name: 'nginx_manager', stack: 'nginx_manager', image: 'jc21/nginx-proxy-manager:latest', status_text: 'Up 14 days', health: 'running', restarts: 0, ports: [':81→81/tcp', ':443→443/tcp'] },
    { name: 'uptime-kuma', stack: 'kuma_monitoring', image: 'louislam/uptime-kuma:1', status_text: 'Up 14 days (healthy)', health: 'healthy', restarts: 0, ports: [':3001→3001/tcp'] },
    { name: 'beszel', stack: 'beszel', image: 'henrygd/beszel:latest', status_text: 'Up 14 days', health: 'running', restarts: 0, ports: [':8099→8090/tcp'] }
  ],
  ssl_certs: [{ domain: 'info.moritzhammer.org', days_left: 68, valid: true, issuer: 'Let\'s Encrypt', not_after: '27/01/2027' }],
  wud: {
    available: true, total_watched: 14, updates_available: 2,
    updates: [
      { container: 'immich_server', image: 'ghcr.io/immich-app/immich-server', current_tag: 'v1.124.0', new_tag: 'v1.125.2', semver_diff: 'minor', caution_db: true },
      { container: 'filebrowser', image: 'filebrowser/filebrowser', current_tag: 'v2.31.1', new_tag: 'v2.31.2', semver_diff: 'patch', caution_db: false }
    ]
  },
  embeds: { beszel_url: 'http://192.168.178.90:8099', beszel_online: true, kuma_url: 'http://192.168.178.90:3001/status/overview', kuma_online: true },
  incidents: [
    { level: 'warn', badge: 'Update', title: '2 Container-Updates verfügbar', meta: 'Betroffen: immich_server, filebrowser', detail: 'Vor dem Immich-Update einen Proxmox-Snapshot anlegen.', time: 'WUD' },
    { level: 'info', badge: 'Info', title: 'Zertifikate gültig, noch 68 Tage', meta: 'Live TLS, info.moritzhammer.org', detail: 'Zertifikat gültig bis 27/01/2027.', time: 'OK' },
    { level: 'info', badge: 'Info', title: 'Docker läuft stabil, 14 von 14 Containern gesund', meta: 'Docker-Host, 0 Neustarts', detail: 'Alle Stacks laufen ohne Fehler.', time: 'Live' }
  ]
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }
var testScenarios = { warn: clone(demoData), crit: clone(demoData) };
(function () {
  var w = testScenarios.warn;
  w.verdict = { level: 'warn', text: 'Bitte prüfen: Auslastung und Zertifikat auffällig.' };
  w.executive_summary[3] = { id: 'ssl-status', value: '14 Tage', source: 'Live TLS', status: 'warn', sub: 'info.moritzhammer.org läuft bald ab', details: ['info.moritzhammer.org: noch 14 Tage'] };
  w.infrastructure.gauges[0] = { id: 'cpu', value: 78, unit: '%', status: 'warn', detail: '8 vCPU, Load 5.40', threshold: 'Normal unter 70 %, erhöht ab 70 %, kritisch über 85 %', extra: ['Immich indiziert gerade Fotos'] };
  w.infrastructure.gauges[1] = { id: 'ram', value: 83, unit: '%', status: 'warn', detail: '26.5 / 32.0 GB belegt', threshold: 'Normal unter 75 %, erhöht ab 75 %, kritisch über 90 %', extra: ['Verfügbar: 5.5 GB'] };
  w.incidents.unshift({ level: 'warn', badge: 'Warnung', title: 'CPU-Last erhöht (78 %)', meta: 'Docker-Host, Load 5.40', detail: 'Immich indiziert gerade Fotos.', time: 'Aktiv' });

  var c = testScenarios.crit;
  c.verdict = { level: 'crit', text: 'Eingriff nötig: Immich und Paperless-ngx sind offline.' };
  c.executive_summary[0] = { id: 'services-online', value: '4 / 6', source: 'Uptime Kuma', status: 'crit', sub: '2 Dienste offline', details: ['Immich: HTTP 502', 'Paperless-ngx: Zeitüberschreitung'] };
  c.executive_summary[2] = { id: 'containers-healthy', value: '12 / 14', source: 'Docker', status: 'crit', sub: '2 Container nicht gesund', details: ['Nicht gesund: immich_server, paperless_webserver'] };
  c.critical_services[1].online = false; c.critical_services[1].latency = 'HTTP 502';
  c.critical_services[2].online = false; c.critical_services[2].latency = 'Zeitüberschreitung';
  c.infrastructure.gauges[0] = { id: 'cpu', value: 92, unit: '%', status: 'crit', detail: '8 vCPU, Load 9.85', threshold: 'Normal unter 70 %, erhöht ab 70 %, kritisch über 85 %', extra: ['Kritische Auslastung'] };
  c.container_health = { available: true, source: 'Docker Engine', healthy: 12, unhealthy: 2, total: 14, restarts: 5, top_restarts: [{ name: 'immich_server', count: 3, reason: 'Healthcheck fehlgeschlagen' }, { name: 'paperless_webserver', count: 2, reason: 'OOMKilled: Speicherlimit überschritten' }] };
  c.containers[1].health = 'unhealthy'; c.containers[1].restarts = 3;
  c.containers[2].health = 'unhealthy'; c.containers[2].restarts = 2; c.containers[2].oom_killed = true;
  c.incidents = [
    { level: 'crit', badge: 'Kritisch', title: 'Immich offline (HTTP 502)', meta: 'http://192.168.178.90:2283', detail: 'Container immich_server ist nicht gesund. Logs in Dozzle prüfen.', time: 'Aktiv' },
    { level: 'crit', badge: 'Kritisch', title: 'Paperless-ngx offline (Zeitüberschreitung)', meta: 'http://192.168.178.90:8000', detail: 'Container paperless_webserver wurde wegen Speicherlimit beendet.', time: 'Aktiv' },
    { level: 'crit', badge: 'Kritisch', title: 'CPU-Last kritisch (92 %)', meta: 'Docker-Host, Load 9.85', detail: 'Prozesse in Beszel prüfen.', time: 'Aktiv' }
  ];
})();

function setSimMode(mode) {
  state.simMode = testScenarios[mode] ? mode : 'live';
  $$('[data-sim]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-sim') === state.simMode)); });
  if (state.simMode === 'live') {
    fetchLive(true);
  } else {
    setConnState('test');
    renderPayload(testScenarios[state.simMode]);
  }
}

function fetchLive(userTriggered) {
  if (state.simMode !== 'live') return Promise.resolve();
  return fetch('/api/status', { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (data) {
    if (state.simMode !== 'live') return;
    var wasDown = state.everConnected && !state.liveConnected;
    state.liveConnected = true;
    state.everConnected = true;
    state.failNotified = false;
    if (data.poll_interval_sec && data.poll_interval_sec >= 3) state.pollEverySec = Math.min(state.pollEverySec, data.poll_interval_sec);
    setConnState('live');
    renderPayload(data);
    if (wasDown) toast('Wieder verbunden.', 'ok');
  }).catch(function (err) {
    if (state.simMode !== 'live') return;
    state.liveConnected = false;
    setConnState('demo');
    if (!state.lastPayload || !state.everConnected) renderPayload(demoData);
    if (!state.failNotified) {
      state.failNotified = true;
      toast('Server nicht erreichbar (' + (err && err.message ? err.message : 'Netzwerk') + ').', 'error');
    }
  });
}

// ─── START ───
(function init() {
  var p = readPrefs();
  applyTheme(p.theme);
  applyView(p.view);
  applyEmbedMode(p.embed);
  updatePrefSummary();
  syncFullscreenButtons();
  route(true);
  fetchLive(false);
  setInterval(function () { if (!document.hidden) fetchLive(false); }, state.pollEverySec * 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) fetchLive(false); });
})();
