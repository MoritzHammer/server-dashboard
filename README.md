# Server-Dashboard (Pure Go Single-Binary)

Live-Zustand des Homelab-Servers (`192.168.178.90`) in der Designsprache der Bibliothek (`MoritzHammer/library`, `DESIGN.md`): warmes Papier, Haarlinien, drei Bauhaus-Farben sparsam, Display-Schrift nur für Überschriften.

## Aufbau

- **Übersicht:** Gesamturteil („Muss ich eingreifen?“), Kennzahlen, Dienste, Host-Auslastung, Container und die fünf wichtigsten Meldungen. Details lassen sich aufklappen und bleiben bei Live-Updates offen.
- **Dienste:** alle Dienste mit Symbol, Port und Status, ein Tipp öffnet den Dienst.
- **Updates:** What's Up Docker mit Major/Minor/Patch und Hinweis „Vorher sichern“ bei Datenbank-Apps.
- **Verlauf:** CPU, Arbeitsspeicher und Netzwerk der letzten 2 Minuten, Container mit Filter, Zertifikate.
- **Monitoring:** Beszel und Uptime Kuma eingebettet (Proxy oder direkt).
- **Einstellungen:** Modus System/Tag/Nacht (Standard: System), Ansicht Standard/Kiosk (Kiosk hält den Bildschirm wach), Einbettung, Testdaten.
- **Handy zuerst:** untere Leiste mit fünf Zielen (Übersicht, Dienste, Updates, Verlauf, Mehr), Glas nur auf schwebenden Flächen, alle Bedienelemente mindestens 44 px. Adressen wie `#/updates` oder `#/verlauf?sec=container` lassen sich als Lesezeichen speichern.

## Warum Pure Go Single-Binary statt Hugo?

- **~15 MB Docker-Image**, **~10 MB RAM im Dauerbetrieb**, **0 % Idle-CPU** und **0 Disk-I/O** , HTML, CSS, JavaScript und lokal gehostete `.woff2`-Schriften werden per `//go:embed` direkt in das statische Go-Binary kompiliert (keine externen Abhängigkeiten, kein Node.js, kein Nginx, keine Volume-Mount-Fehler).
- **Eingebauter Same-Origin Reverse Proxy** für **Beszel** (`:8099`) und **Uptime Kuma** (`:3001/status/overview`): entfernt automatisch `X-Frame-Options` & `Content-Security-Policy`, sodass beide Live-Fenster sofort ohne Browser-Blockade und ohne Änderung an deinen anderen Containern funktionieren.

---

## Deployment in Portainer (Port `3000`)

1. **Stacks → Add stack → Repository** (oder beim bestehenden Stack **Pull and redeploy**):
   - **Repository URL:** `https://github.com/MoritzHammer/server-dashboard`
   - **Repository reference:** `refs/heads/main`
   - **Compose path:** `docker-compose.yml`
2. Optionale Umgebungsvariablen:

| Variable | Standard | Beschreibung |
| --- | --- | --- |
| `PORT` | `3000` | Host-Port in Portainer |
| `UPTIME_KUMA_URL` | `http://192.168.178.90:3001` | Basis-URL deiner Uptime-Kuma-Instanz |
| `UPTIME_KUMA_STATUS_SLUG` | `overview` | Öffentliche Statusseite (versorgt automatisch Zeile 1 & Kuma-Statusleiste ohne API-Key) |
| `UPTIME_KUMA_EMBED_URL` | `http://192.168.178.90:3001/status/overview` | Ziel-URL für das Kuma-Live-Fenster |
| `BESZEL_URL` | `http://192.168.178.90:8099` | Basis-URL deines Beszel Hubs |
| `BESZEL_EMBED_URL` | `http://192.168.178.90:8099` | Ziel-URL für das Beszel-Live-Fenster |
| `BESZEL_EMAIL` & `BESZEL_PASSWORD` | *(optional)* | Read-Only-Account für zusätzliche Multi-Host-KPIs in Zeile 1 |
| `ENABLE_EMBED_PROXY` | `true` | Integrierter Same-Origin-Proxy (entfernt `X-Frame-Options` automatisch; auf `false` setzen, falls das Dashboard öffentlich ins Internet gestellt wird) |
| `WUD_URL` | *(auto via Docker Socket)* | Manuelle WUD-URL, z. B. `http://192.168.178.90:3005` |
| `SSL_DOMAINS` | `info.moritzhammer.org` | Komma-separierte Domains für Live-TLS-Prüfung (oder `none`) |
