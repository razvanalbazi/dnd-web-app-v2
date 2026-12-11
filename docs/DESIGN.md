# Design · D&D Web-App 2.0

## Richtung
Atmosphärischer digitaler Spieltisch, kein generisches Admin-Dashboard. Deutsche UI, klare Typografie, hohe Lesbarkeit, einheitliche Abstände, Zustände und zugängliche Kontraste, Touch und Tastatur. Dunkles, zurückhaltendes Grunddesign mit warmen Akzenten als Ausgangspunkt; Kampagnenmedien dürfen eigene Identität haben. Kein übermäßiger Schmuck, kleine Texte oder dauernde technische IDs im Hauptablauf. Status für offline, ausstehend, bestätigt und Fehler eindeutig darstellen.

## Referenzen mit begrenztem Zweck
- Alchemy RPG (https://alchemyrpg.com/): Hauptreferenz für Szene, Seitenleisten, Journal und private Vorschau. Große Szene im Spielmodus; Verwaltungsmodus kann andere Dichte haben.
- Isometra (https://isometra.app/demo): Charaktererstellung, Sheets, mobile Bedienung und Spielleitung.
- Loot Stash (https://trylootstash.com/): Inventar, Itemdetails, Gruppenbeute, Händler.
- Encounter+ (https://encounter.plus/): Initiative, Kampfsteuerung, externe Anzeige.
- Arkenforge (https://arkenforge.com/): physischer Spieltisch und Projektion.
- Owlbear Rodeo (https://www.owlbear.rodeo/): Kartenimport, Raster, manuelles Aufdecken; keine digitalen Tokens übernehmen.
- Foundry VTT (https://foundryvtt.com/): Effekte und Trennung von Vorlagen/Instanzen.
- D&D Beyond SRD (https://www.dndbeyond.com/srd): zulässige Regelbasis und Charakterinformationen.
Bestehende Referenzanalysen und HTML-Captures aus dem Altprojekt nutzen, falls verfügbar und rechtmäßig; keine privaten Kontodaten oder geschützte Assets übernehmen. Keine erneute allgemeine Wettbewerbsanalyse. Bei konkreter Designfrage gezielt vergleichen.

## Rollen
DM: MacBook/iPad, Vorbereiten/Leiten/Chronik. Während Spiel: Szene dominant, kompakte Gruppe, Initiative und Aktionen, direkter Zielwechsel, Beamer-Freigabe/Schwarzbild. Spieler: mobile-first, eigene LP/Werte, Aktionsansicht und Inventar, physische Würfe per einfacher numerischer Eingabe. Beamer: ausschließlich freigegebener Inhalt, minimale Overlays, keine DM-Navigation. Separate Vollbildansicht. Rasterkalibrierung anhand realer Miniaturenbasis oder Lineal; keine fest angenommene Basisgröße.

## Itemdarstellung
Digitale Kacheln mit Bild, Name, Typ, Seltenheit; klick-/touchbare Detailansicht mit Werten, Effekten, Voraussetzungen, Preis. Keine Yu-Gi-Oh!-Darstellung als Standard. Bestehende Eldrath-Kataloge als spätere Daten-/Designreferenz, nicht vorzeitig in generische App kopieren.

## Designprüfung
Echter React-Build, gleiches Viewport/Rolle/Szenenzustand im Vorher-Nachher-Vergleich. MacBook, iPad-Querformat und Smartphone prüfen, bei Bedarf Hochformat. Screenshots ohne private Daten. Frontend Design Skill/Chrome DevTools MCP optional, Playwright-Tests dauerhaft speichern. Keine isolierte Attrappe als fertige Funktion ausgeben.
