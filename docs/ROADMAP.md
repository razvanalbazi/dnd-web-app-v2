# Roadmap · einzige technische Aufgabenliste

Abgehakte Punkte sind implementiert und geprüft. Lead Codex aktualisiert Status nach tatsächlicher Ausführung und verlinkt Commits/Tests. Keine frei geschätzten Prozente.

## V0.1 – erster spielbarer Ablauf
Kleine vertikale Schnitte, nach jedem Schnitt starten und prüfen. Nicht alles als einen großen Task delegieren.
- [x] A (9c1449f, npm run typecheck, npm run build, npm test): Neues, isoliertes Repository scaffolden; gemeinsam startbarer React/Fastify-Build, SQLite-Migration, drei Routen, Smoke-Test, dokumentierte Befehle. Geschützten DM-Zugang anlegen, keine Default-Passwörter.
- [x] B (a5172ad, Tests in tests/campaigns.spec.ts und tests/restart.spec.ts): DM kann Kampagne und einfache eigene Charaktere erstellen/öffnen/speichern. Zweite Kampagne getrennt; Neustart-Persistenz. Spieler tritt per Einladung bei, DM weist Charakter zu, eigene Werte sichtbar. Zugriff auf fremde Kampagne/Figur verweigert.
- [x] C (da8c45d, tests/display.spec.ts): DM veröffentlicht eigene Beispielkarte; separate autorisierte Beameransicht empfängt Freigabe, nicht private Vorschau. Raster kalibrieren, Schwarzbild. Keine digitalen Tokens. Karte nur rechtmäßig verwenden.
- [x] D (8f42c1b, tests/battle.spec.ts): DM erstellt Begegnung mit zwei Helden und mindestens einem Gegner; Initiative aus physischen Würfen eingeben, Ziel wählen, Angriffswurf und physischen Schaden erfassen, regelbasierte Auswertung, LP ändern, Zug getrennt wechseln. Spieleransicht aktualisiert. Aktionsprotokoll und DM-Korrektur. Keine geheimen Gegnerdaten übertragen.
- [ ] E: Integrierter Ablauf, Tests für Kampagnentrennung, Zugriff, Reconnect, Persistenz, keine doppelte Mutation; DM + mehrere Spieler + Display per Playwright. Konsistentes Backup/Restore. Geräteprüfungen Mac/iPad/iPhone/Beamer separat; LAN und sichere Sitzung prüfen. Private Vorschau und Review. Praktische Tests dürfen unabhängige Entwicklung nicht blockieren, aber fehlende Nachweise bleiben offen.

Technischer Stand E (7dfed5d): Typprüfung, Build und sieben Playwright-Tests auf dem Mac bestanden. tests/table.spec.ts prüft fünf getrennte Spieler-Browserkontexte gleichzeitig mit DM und Beamer. tests/restart.spec.ts startet die wiederhergestellte Datenbank, weist alte Zugänge ab und prüft den Wiederbeitritt. tests/tls.spec.ts prüft sichere Cookies mit einem lokalen Testzertifikat. Die TLS-Prüfung lief auf Loopback. Physische iPhone-/iPad-/Beamerprüfung, Rastermaß am Tisch und Zertifikatsvertrauen im echten WLAN sind offen.

V0.1-Abnahme: Der DM kann mit zwei selbst erstellten Charakteren und einem Gegner einen kurzen Kampf mit realen Würfeln leiten, Spieler können beitreten und eigene Werte sehen, Beamer zeigt freigegebene Karte, nach Neustart kann Sitzung fortgesetzt werden. Zielgröße 4–5 Spieler früh testen. Ein vollständiger D&D-Regelsatz gehört noch nicht zu V0.1.

## Danach
- V0.2: DM-erfasste freie Klasse und Stufe 1–20 sind im eigenen Player Companion verfügbar. Bestehende Charaktere starten auf Stufe 1. Geprüft durch tests/campaigns.spec.ts und tests/profile-migration.spec.ts. Der DM bearbeitet sechs Attribute und eigene Fähigkeiten mit begrenzten Einsätzen. Kurze und lange Rast erneuern die je Fähigkeit konfigurierten Einsätze. Der Spieler sieht den eigenen Bogen. tests/sheet.spec.ts prüft Anzeige, Verbrauch, Rast und Versionskonflikte.
- V0.3: Erster Schnitt: private Zustandsmarker an Begegnungsteilnehmern setzen, nachladen und protokolliert entfernen (tests/battle.spec.ts). Flexible Teilnehmerlisten und Initiative, zugewiesene Spielerzüge mit serverseitiger W20-Auswertung, Ressourcenverbrauch, Schadenseingabe und DM-Freigabe (tests/party-turn.spec.ts). iPad-Querformat und Hauptaktionen: tests/navigation.spec.ts. DM-konfigurierbare Angriffsboni pro Fähigkeit werden nur beim Ressourceneinsatz gewertet (tests/sheet.spec.ts und tests/party-turn.spec.ts). Weitere Regelprofile, Zauber, Effekte und Bossmechaniken sind offen.
- V0.4: Erster Schnitt: kampagneneigene Gegenstandsvorlagen, wiederholbare Vergabe an eine Figur und eigenes Inventar im Player Companion (tests/inventory.spec.ts, tests/restart.spec.ts). Der DM verwaltet Ausrüstung, Gruppenbeute und Gold. Die Verteilung bucht Bestand und Empfänger gemeinsam; die Spieler sehen die eigene Ausrüstung und das eigene Gold (tests/treasury.spec.ts, tests/restart.spec.ts).
- V0.5: Rasterkalibrierung aus der gemessenen Breite von fünf projizierten Feldern mit privater Vorschau und bestätigter Übernahme (tests/display.spec.ts). Der praktische Maßtest am Tisch bleibt offen. Atmosphärische Szene und taktische Karte haben getrennte private Entwürfe. Erst die Freigabe ersetzt das Beamerbild. Bestehende Szenen bleiben taktische Karten (tests/scenes.spec.ts). Eigene lokale PNG-Karten sind als private DM-Entwürfe importierbar. Freigegebene Karten starten verdeckt. Der Server rendert für den Beamer nur die ausdrücklich aufgedeckten Felder eines 4×4-Rasters (tests/map-import.spec.ts). Handouts sind offen.
- V0.6: Händler, Kauf/Verkauf, Schmiede und atomare Transaktionen.
- V0.7: Content Studio und validierter Kampagnenimport/-export, Vorlagen.
- V0.8: NPCs, Quests, Chronik und Kompendium.
- V0.9: Generische Beispielkampagne, Stabilität, Last/Mehrspieler, Backup und Wiederherstellung, praktische Geräteprüfung.
- V1.0: Generische Plattform, durchgängiger Spielabend; PO bewertet Produktqualität.
- V1.1: Eldrath als eigenes Kampagnenpaket mit eigenen Regelprofilen, vollständiger Story und Balancing; aktuelle autorisierte Inhalte prüfen.
- V1.2+: Animationen, Ambient/Audio-Mixer, Komfortfunktionen. Keine digitale Figurenerfassung oder digitalen Würfel.

## Tools nach Bedarf
Git Worktrees, Codex native Subagents, Playwright, vorhandener Test-Runner (alternativ Vitest), GitHub Actions optional, Frontend Design Skill, Chrome DevTools MCP, Context7 optional. Erst vorhandene Tools prüfen, dann offizielle Quellen, kompatible Versionen und Rechte. Keine Installationsphase als Blocker für A/B. Messgrößen: ausgelieferte Nutzerabläufe, Auftrags-zu-Vorschau-Zeit, Wartezeiten, Regressionen.
