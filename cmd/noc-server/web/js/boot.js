// Läuft synchron im <head>, bevor die Seite gezeichnet wird (Prinzip ui-boot.js der Bibliothek).
// Setzt Modus (System, Tag, Nacht) und Ansicht (Standard, Kiosk) als Attribute auf <html>,
// damit kein heller Blitz entsteht. main.js wendet dieselben Regeln an (readPrefs).
(function () {
  var root = document.documentElement;
  var prefs = { v: 2, theme: 'system', view: 'standard' };
  try {
    var raw = JSON.parse(localStorage.getItem('noc_ui_prefs') || 'null');
    if (raw && raw.v === 2) {
      if (raw.theme === 'day' || raw.theme === 'night') prefs.theme = raw.theme;
      if (raw.view === 'kiosk') prefs.view = 'kiosk';
    }
  } catch (e) {}
  var dark = false;
  try { dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
  var resolved = prefs.theme === 'system' ? (dark ? 'night' : 'day') : prefs.theme;
  root.setAttribute('data-theme-pref', prefs.theme);
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-view', prefs.view);
})();
