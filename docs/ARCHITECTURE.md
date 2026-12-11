# Architektur · D&D Web-App 2.0

## Leitplanken
Modularer Monolith: TypeScript, React/Vite, Fastify/Node.js (unterstützte kompatible Version, auf Mac vorhandenes Node 24 prüfen), SQLite, REST für Änderungen und SSE für Live-Ereignisse. Eine Anwendung mit getrennten Routen/Ansichten für DM, Spieler und Beamer. React Router, typisierte Schemas/Zod, Radix UI oder TanStack Query nur bei konkretem Nutzen; keine redundanten Bibliotheken. CSS/SVG für erste Kartenanzeige, Canvas erst bei Bedarf. Web Audio später. PWA optional nach sicherem Kontext und echter Geräteprüfung. Kein Microservice, keine obligatorische Cloud.

## Verzeichnisvorschlag
`web/`, `server/`, `shared/`, `tests/`, `docs/`, ggf. `campaigns/`; an sinnvolle bestehende Konventionen anpassen. Neue Daten/Medien außerhalb versionierter Quellcodedateien, keine echten Geheimnisse in Git; Beispielkonfiguration ohne Secrets. Lockfile, Migrationen und Testfixtures versionieren. Neue Arbeitskopien mit eigenen Datenbanken/Ports und reproduzierbaren Start-/Testbefehlen.

## Modell und Regeln
Kampagne + Regelprofil/Version, Mitgliedschaft/Rolle, Charaktervorlage/Charakterinstanz, Gegenstandsvorlage/Inventarinstanz, Gegnervorlage/Begegnungsteilnehmer, Begegnung/Zugzustand, Sitzung/Spielstand, Szenenentwurf/veröffentlichter Displayzustand, Medien, Aktion/Audit. Kampagnen- und Rollenfilter auf allen Lese-/Schreibzugriffen. Werte aus Grundwerten und Effekten ableiten, nicht blind überschreiben; erste Implementierung klein halten. Physische Würfe validiert erfassen; Angriff, Schaden, Heilung und Zugwechsel getrennt behandeln. DM-Korrektur nachvollziehbar protokollieren.

## Persistenz, Sync und Sicherheit
Server ist autoritativ; SQLite-Transaktionen, stabile IDs, migrationsfähige Schemas, Wiederverbindungs-Snapshot/Revision. Mutationen bei Bedarf mit eindeutiger Request-ID und Transaktionsschutz idempotent. Bestätigung erst nach Commit; keine vorgetäuschten erfolgreichen Aktionen bei Verbindungsverlust. Rollenbereinigte DTOs/Ereignisse, Tests gegen Fremdzugriff auch über direkte API/Medien-URLs. DM-Zugang schützen, begrenzte Einladungen und sichere widerrufbare Sitzungen; kein Identitätsnachweis nur per Spielername. Sichere Cookies/CSRF-Schutz bzw. passende Auth-Strategie, Geheimnisse nicht loggen. Keine öffentliche Portfreigabe. LAN-Zugriff und HTTPS auf iPhone/iPad real prüfen; PWA-Service-Worker benötigt sicheren Kontext. Kein vollständiger Offline-Editiermodus in V0.1. Konsistente SQLite-Sicherungen (Backup-API oder gleichwertig) mit Restore-Test; keine Live-DB blind kopieren.

## Betrieb und Prüfungen
Ein dokumentierter Startbefehl und reproduzierbare Befehle für Typprüfung, Build, Unit-/Integrationstests und Playwright; vorhandenen Test-Runner nutzen oder passend wählen. Testserver mit isolierter DB. Playwright-Kontexte für DM, Spieler und Beamer; Rollen, Sync, Neustart, Kampagnentrennung, Fehlerwege. GitHub Actions nach Bedarf innerhalb Kontingent. Private Vorschau mit Commit und URL; reale Mac/iPad/iPhone/Beamer-Checks getrennt dokumentieren. Beamer-Vollbild, Schwarzbild und Kalibrierung ohne digitale Tokens. Stabile Daten schützen; keine Vorschau auf alten DB-Dateien.
