# D&D Web-App 2.0

Lokaler Spieltisch für physische Würfel und Miniaturen. Das DM Studio, der Player Companion und das Battlefield Display teilen einen Fastify-Server. Der erste Lieferabschnitt ermöglicht eine geschützte DM-Sitzung. Im Content Studio lassen sich Kampagnen und Charaktere erstellen und bearbeiten. Ein Einladungslink gilt einmalig für eine Stunde. Nach dem Beitritt aktualisiert der DM die Teilnehmerliste und weist eine Figur zu. Im Player Companion lädt „Charakter aktualisieren“ die eigenen Werte. Die Spielersitzung gilt einen Tag und kann vom DM widerrufen werden. Die weiteren Spielfunktionen stehen in docs/ROADMAP.md.

## Auf dem Mac starten

Node.js 24 verwenden. Im Repository einmal `npm ci` ausführen, danach `npm start`. Der Befehl baut das React-Frontend und startet den Server unter http://127.0.0.1:43171. Die Startseite führt zu allen drei Ansichten. Strg+C beendet den Server.

Beim ersten Start erzeugt der Server in `.data/` seine SQLite-Datenbank und einen privaten DM-Schlüssel. Auf dem Mac kopiert `pbcopy < .data/dm-key` den Schlüssel für die Anmeldung im DM Studio. Die Sitzung läuft nach acht Stunden ab. Abmelden widerruft sie sofort. Die Vorschau ist an die Loopback-Adresse gebunden.

## Prüfung

- `npm run typecheck` prüft Server, Frontend und Tests.
- `npm run build` erzeugt das Frontend unter dist/.
- `npm test` startet einen separaten Server auf Port 43172 mit eigener temporärer Datenbank. Playwright verwendet installiertes Google Chrome und prüft alle Rollen, Anmeldung, Neuladen und Abmeldung.

Mit PORT und DATA_DIR lassen sich Port und Datenverzeichnis für eine separate lokale Instanz ändern.
