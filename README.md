# D&D Web-App 2.0

Lokaler Spieltisch für physische Würfel und Miniaturen. Das DM Studio, der Player Companion und das Battlefield Display teilen einen Fastify-Server. Das DM Studio ist durch eine persönliche Sitzung geschützt. Im Content Studio lassen sich Kampagnen und Charaktere erstellen und bearbeiten. Ein Einladungslink gilt einmalig für eine Stunde. Nach dem Beitritt aktualisiert der DM die Teilnehmerliste und weist eine Figur zu. Im Player Companion lädt „Charakter aktualisieren“ die eigenen Werte. Die Spielersitzung gilt einen Tag und kann vom DM widerrufen werden. Die implementierten Abschnitte und offenen Geräteprüfungen stehen in docs/ROADMAP.md.

## Auf dem Mac starten

Node.js 24 verwenden. Im Repository einmal `npm ci` ausführen, danach `npm start`. Der Befehl baut das React-Frontend und startet den Server unter http://127.0.0.1:43171. Die Startseite führt zu allen drei Ansichten. Strg+C beendet den Server.

Beim ersten Start erzeugt der Server in `.data/` seine SQLite-Datenbank und einen privaten DM-Schlüssel. Auf dem Mac kopiert `pbcopy < .data/dm-key` den Schlüssel für die Anmeldung im DM Studio. Die Sitzung läuft nach acht Stunden ab. Abmelden widerruft sie sofort. Die Vorschau ist an die Loopback-Adresse gebunden.

## Die Fähre am Nebelwehr spielen

Im DM Studio unter „Kampagnen“ vier oder fünf Demofiguren wählen und „Demo-Kampagne anlegen“ öffnen. Jede Anlage erzeugt eine eigene Kampagne. Der private Spielleitfaden führt von der Ankunft bis zur Überfahrt. Die Spielleitung erstellt pro Person eine Einladung, weist nach dem Beitritt je eine Figur zu und öffnet bei Bedarf den Beamer über die Projektion. Figurenwerte, Gruppenbeute und Händler sind vorbereitet. Initiative, Angriffe und Schaden würfelt die Gruppe am Tisch. Szenen, Handout und Quest gibt die Spielleitung während der Partie einzeln frei.

## Prüfung

- `npm run typecheck` prüft Server, Frontend und Tests.
- `npm run build` erzeugt das Frontend unter dist/.
- `npm test` startet einen separaten Server auf Port 43172 mit eigener temporärer Datenbank. Playwright verwendet installiertes Google Chrome. Weitere isolierte Testserver prüfen Neustart und Restore auf Port 43173 sowie TLS auf Port 43175. Die TLS-Prüfung nutzt OpenSSL und ein kurzlebiges Testzertifikat.

Mit PORT und DATA_DIR lassen sich Port und Datenverzeichnis für eine separate lokale Instanz ändern.

## Sicherung und Wiederherstellung

Bei laufendem Server erstellt `npm run backup -- .data ~/spieltisch-sicherung.sqlite` einen konsistenten SQLite-Snapshot. `npm run restore -- ~/spieltisch-sicherung.sqlite ~/spieltisch-wiederhergestellt` prüft ihn und stellt ihn in einem neuen Verzeichnis her. Beide Ziele müssen neu sein. Anschließend startet `DATA_DIR=~/spieltisch-wiederhergestellt PORT=43174 npm start` eine separate Instanz. Beim ersten Start entsteht dort ein neuer DM-Schlüssel. DM-Sitzungen müssen sich erneut anmelden. Alle alten Sitzungsschlüssel und Einladungen verfallen. Charakterzuordnungen bleiben erhalten. Im DM Studio für wiederhergestellte Teilnehmer einen neuen Zugang erstellen und den Beamer erneut verbinden. Die Sicherung enthält private Kampagnen- und Zugangsdaten und gehört in einen geschützten Ordner.

## Spielabend im privaten WLAN

Für ein separates Gerät braucht der Mac eine private IPv4-Adresse und ein auf allen Geräten bereits vertrauenswürdiges TLS-Zertifikat mit dieser Adresse im Subject Alternative Name. Zum Beispiel startet `TABLE_HOST=192.168.1.20 TABLE_TLS_CERT=/pfad/zertifikat.pem TABLE_TLS_KEY=/pfad/schluessel.pem npm start` den Tisch unter `https://192.168.1.20:43171`. IP und Pfade durch die eigenen Werte ersetzen. Der Server setzt im TLS-Betrieb sichere Sitzungscookies. Ohne diese Optionen startet die Vorschau ausschließlich auf dem Mac.

Im DM Studio eine Kampagne öffnen, Charaktere anlegen und jedem Spieler einen eigenen Einladungslink geben. Unter Projektion den Beamerlink öffnen, Vollbild wählen und die Rasterweite anhand eines Lineals am Tisch einstellen. Titel zuerst als privaten Entwurf speichern und erst dann freigeben. Unter Begegnung zwei Helden wählen, physische Initiative eintragen und den Gegner anlegen. Angriff, Schaden und Zugwechsel werden einzeln bestätigt. Die Charakterwerte der Spieler aktualisieren sich während des Spielabends automatisch.

## Charakterbogen

Im DM Studio eine Kampagne öffnen und beim Anlegen oder Bearbeiten der Figur die freie Klasse und die Stufe wählen. Unter „Charakterbogen“ lassen sich sechs Attribute und eigene Fähigkeiten mit Beschreibung, Einsätzen und Erholung bearbeiten. „Ab kurzer Rast“ füllt die Einsätze bei beiden Rastarten auf, „Bei langer Rast“ ausschließlich bei langer Rast. Manuelle Ressourcen führt die Spielleitung selbst. Der zugewiesene Spieler sieht Werte, Modifikatoren und verbleibende Einsätze. Diese Einstellungen beschreiben den generischen Bogen; Regeltexte und Klassenvorlagen sind eigene Kampagneninhalte.

## Flexible Begegnungen und Spielerzüge

Die Spielleitung wählt ein bis zwölf verschiedene eigene Figuren und ein bis zwölf Gegner. Die Initiative stammt vom Tisch. Bei einer Korrektur im laufenden Kampf bleibt der aktuelle Teilnehmer am Zug. Bereits handelnde Teilnehmer werden innerhalb derselben Runde übersprungen. LP-Balken beziehen sich auf die beim Begegnungsbeginn gespeicherten LP. Die Porträtauswahl gilt für die jeweilige Begegnung.

„Spieleraktionen freigeben“ erlaubt einer zugewiesenen, handlungsfähigen Figur in ihrem Zug einen Angriff auf einen lebenden Gegner. Ein physischer W20 und der Stärkemodifikator des Charakterbogens werden serverseitig gegen die Rüstungsklasse ausgewertet. Eine gewählte Fähigkeit kostet einen verfügbaren Einsatz. Der im DM-Bogen hinterlegte Angriffsbonus (0 bis 10, standardmäßig 0) wird bei dieser Auswertung zum Stärkemodifikator addiert. Bei einem Treffer wird der physisch gewürfelte Schaden separat eingegeben. Der DM kann die Freigabe entziehen, einen offenen Treffer übernehmen, LP korrigieren und den Zug wechseln. Zustandsmarker und Kampfprotokoll sind DM-privat.

## Gegenstände und Inventar

Im DM Studio eine Kampagne öffnen und zu „Gegenstände“ wechseln. Eine eigene Vorlage mit Namen und Beschreibung anlegen, Figur und Menge wählen und die Vergabe bestätigen. Weitere Vergaben derselben Vorlage erhöhen den Bestand. Im Player Companion zeigt „Inventar“ die eigenen Gegenstände, Mengen und aufklappbaren Beschreibungen. Der DM kann Gegenstände als ausgerüstet markieren oder ablegen. In der Gruppenbeute erfasst er Gegenstände und Gold und verteilt sie aus dem vorhandenen Bestand an einzelne Figuren. Im Player Companion erscheinen das eigene Gold und die ausgerüsteten Gegenstände. Das Backup enthält Bestände, Ausrüstung und Buchungen.

Bei einer neuen Ausrüstungsvorlage kann der DM Hand oder Körper als Slot festlegen. Die Hand liefert einen Angriffsbonus, der Körper einen Bonus auf die Rüstungsklasse. Die Spielleitung legt Mindeststufe und bei Bedarf ein Mindestattribut fest. Zum Wechsel zuerst den belegten Slot freigeben und dann den neuen Gegenstand anlegen. Sinkt ein Wert unter die Voraussetzung, entfällt der Bonus.

## Szenen, Karten und Handouts

Unter „Projektion“ den Szenentyp wählen. Atmosphäre und taktische Karte behalten je einen eigenen Titel. „Entwurf speichern“ hält die Änderung im Studio. „Szene freigeben“ wechselt das Beamerbild.

Eine lokale PNG-Karte darf bis zu 8 MiB, höchstens 2048 Pixel pro Seite und insgesamt 2.097.152 Pixel haben. Der Import übernimmt die Bildpixel in die Kampagnendatenbank. Eine neu freigegebene Karte startet vollständig verdeckt. Unter „Karte importieren und aufdecken“ gibt der DM einzelne der 16 Kartenbereiche frei. Der Beamer erhält ein gerendertes Bild der freigegebenen Bereiche.

Unter „Handout“ Titel und Text anlegen. „Für zugewiesene Spieler freigeben“ zeigt die gespeicherte Fassung im Player Companion derselben Kampagne. Weitere Bearbeitungen bleiben bis zur nächsten Freigabe privat. „Handout-Freigabe widerrufen“ entfernt die Fassung aus der Spieleransicht.

Auf dem Battlefield Display lässt sich unter „Kartenansicht“ die freigegebene Karte von 50 bis 200 Prozent skalieren, in 90-Grad-Schritten drehen und zurücksetzen. Die Rasterweite am Tisch bleibt dabei gleich. Die Bedienung gilt nur für dieses Anzeigefenster. Beim Wechsel zu Schwarzbild, Handout oder Atmosphäre und beim Neuladen beginnt die Kartenansicht wieder bei 100 Prozent und 0 Grad.

„Handout auf Beamer zeigen“ projiziert den gespeicherten Text unabhängig von der Spielerfreigabe. „Schwarzbild“ schaltet die Projektion dunkel. „Szene freigeben“ kehrt zur ausgewählten Karte oder Atmosphäre zurück.

## Händler

Die Spielleitung wählt eine Gegenstandsvorlage der Kampagne und legt für das Angebot Stückpreis und Bestand fest. Zugewiesene Spieler können im Player Companion jeweils ein Stück mit dem Gold ihrer Figur kaufen. Der bestätigte Kauf verringert Gold und Händlerbestand und legt den Gegenstand ins Inventar. Die Spielleitung kann ein Angebot schließen.

Für den Verkauf legt die Spielleitung fest, welchen Gegenstand der Händler zu welchem Stückpreis und in welcher Höchstmenge ankauft. Mit einem bestätigten Verkauf gibt die Figur ein Stück aus ihrem Inventar ab und erhält den angebotenen Goldbetrag.

Für ein Schmiederezept wählt die Spielleitung eine Materialvorlage, die benötigte Stückzahl, die Goldgebühr und eine andere Vorlage als Ergebnis. Ein Schmiedeauftrag verbraucht die angegebenen Materialien und die Gebühr und liefert der Figur ein Stück des Ergebnisses. Eine ausgerüstete Kopie muss vor ihrem Verbrauch abgelegt werden. Die Spielleitung kann Ankaufsangebote und Rezepte schließen.

## Kampagnenvorlagen im Content Studio

Im DM Studio unter „Content Studio“ die Gegenstände für einen neuen Bauplan auswählen und bei Bedarf ein Schmiederezept hinzufügen. Die heruntergeladene JSON-Datei enthält die Formatversion, die gewählten Katalogkennungen, Materialmengen und Goldgebühren.

Version 1 bleibt für die vier Kataloggegenstände verfügbar. Version 2 erlaubt eigene Gegenstände mit einem stabilen Schlüssel, Namen, Seltenheit und Basiswert in Gold. Rezepte verweisen über die Schlüssel auf Material und Erzeugnis. Der Basiswert gehört zur Vorlage. Den tatsächlichen Kauf- oder Verkaufspreis bestimmt die Spielleitung beim Anlegen eines Angebots.

Eine V2-Datei darf bis zu 256 KiB, 512 Gegenstände und 1.024 Rezepte enthalten. Namen und Schlüssel sind Teil der exportierten Datei. Hier ausschließlich Inhalte eintragen, die mit der Vorlage weitergegeben werden sollen.

Zum Import eine lokale Vorlagendatei auswählen, die Vorschau prüfen und einen Namen für die **neue** Kampagne eingeben. Die neue Kampagne erhält eigene Gegenstandsvorlagen und Rezepte. Der Name wird nur lokal gespeichert. Beim erneuten Export einer so angelegten Kampagne wird ihr ursprünglicher Bauplan verwendet.

Die Vorlage dient als wiederverwendbarer Startpunkt. Für die Wiederherstellung eines laufenden Spielstands mit Figuren, Inventaren, Käufen und privaten Entwürfen ist die SQLite-Sicherung im Abschnitt zu Backup und Wiederherstellung vorgesehen.

### ZIP-Paket prüfen

Im Content Studio unter „ZIP-Paket vorprüfen“ ein ZIP bis 1 MiB auswählen. Unterstützt werden genau zwei reguläre JSON-Dateien im Archivstamm. `blueprint.json` enthält einen Kampagnenbauplan in V1, V2, V3 oder V4. `manifest.json` enthält `format: "spieltisch-campaign"`, `version: 1` und `files: {"blueprint.json": {"bytes": …, "sha256": "…"}}`. `bytes` und der kleingeschriebene SHA-256-Hexwert beziehen sich auf die unveränderten UTF-8-Bytes von `blueprint.json`. Das ZIP kann beispielsweise lokal mit `zip -X paket.zip manifest.json blueprint.json` erstellt werden. Verschlüsselung, Archivkommentare, Zusatzfelder, Medien und ausführbare Dateien werden abgewiesen.

Die Vorprüfung zeigt die geprüften Mengen. Bei einem Bauplan ab V2 einen Kampagnennamen eingeben und „ZIP-Übernahme bestätigen“ wählen. Das Vorprüfticket ist zehn Minuten lang an dieselbe DM-Sitzung und exakt diese ZIP-Datei gebunden. Der Server prüft die Archivbytes erneut und legt Gegenstände mit stabilen Quell-IDs und geschlossene Rezepte gemeinsam an. Im DM-Händlerbereich lassen sich Rezepte einzeln freigeben. Nach Antwortverlust zeigt „Übernahme erneut prüfen“ die gespeicherte Quittung auch nach Reload und erneuter Anmeldung. Die Quittung gehört zum exakten ZIP und bestätigten Kampagnennamen. Fehlt sie, kann dasselbe ZIP mit demselben Kampagnennamen erneut bestätigt werden. Ein weiterer ZIP-Import erfordert einen anderen Bauplan und Kampagnennamen. V1-Baupläne können wie bisher per JSON importiert werden. Die ZIP-Vorprüfung speichert nichts, und Gegenstände stehen nach der Übernahme zunächst nur der Spielleitung zur Vergabe bereit.

V3 ergänzt Gegenstandsprofile und wird über ZIP importiert. Je Gegenstand bleiben die originalen IDs, Seltenheits- und Typbezeichnungen, Kategorie, Slot, Werte, Voraussetzungen, Effekttexte und Regelhinweise erhalten. Das Profil unterscheidet Grundwert, Verkaufswert bei Rang 0, Kaufwert laut Vorlage und ein belegtes Händlerangebot. Ein unbelegter Betrag ist `null`. Die Beträge sind Referenzdaten und erzeugen keine Händlerbuchungen. Das DM Studio zeigt Herkunft und Preisstatus. Nach persönlicher Vergabe zeigt der Spielerbogen die eigenen Werte, Regeltexte und allgemeinen Referenzpreise. Interne Fundstellen und das erfasste Händlerangebot bleiben in der DM-Ansicht. V3-Effekte werden am Tisch manuell ausgewertet. V4 ergänzt Klassen und Spezialisierungen im ZIP. Die importierte Bibliothek zeigt die Quell-IDs, den Kontext der Ausgangswerte, dokumentierte Startausrüstung und die vollständigen Quellseiten. Die Spezialisierung verweist auf ihre Klasse und die zugehörigen Regelseiten. Spielerregeln sind eigenständige Texte mit ausdrücklicher Freigabe und Stufenschwelle. Lokale Ausrüstungslinks müssen im selben Bauplan auflösbar sein. Externe Einträge bleiben private Quellenangaben ohne Buchung. Die DM kann die Klassenvorlage einer Figur zuweisen. Der Spielerbogen zeigt dann die gewählte Spezialisierung und ihre freigegebenen Regeln für bereits erreichte Stufen. Ausgangswerte, Figurenausrüstung und die Spielmechanik werden dabei nicht verändert.

## Kampagnenbuch im DM Studio

Im NSC-Verzeichnis verwaltet die Spielleitung Name, Rolle und private Notizen je Kampagne. Unter Quests bleiben Entwürfe im DM Studio. Eine veröffentlichte Fassung erscheint bei zugewiesenen Spielern der Kampagne. Spätere Änderungen an Text oder Status werden mit einer erneuten Freigabe sichtbar.

Die Chronik hält Einträge der Spielleitung mit Serverzeit fest. Das Kompendium durchsucht Gegenstände, Klassenprofile, NSCs und Quests der gewählten Kampagne. Mit „Nachschlagen“ öffnet der DM die Details aus der jeweiligen Quelle.


### Gegenstandsstapel in eine bestehende Kampagne übernehmen

In der Gegenstandsbibliothek das ZIP-Paket unter „Gegenstandsstapel“ vorprüfen und bestätigen. Das Paket verwendet das herkömmliche Bauplan-ZIP mit einem V3-Bauplan ohne Rezepte. Die Vorschau zeigt neue und unveränderte Vorlagen sowie Konflikte. Unveränderte Quell-IDs werden wiedererkannt. Enthält der Stapel eine bereits belegte Quell-ID mit abweichenden Werten, bleibt die gesamte Bibliothek unverändert. Die Übernahme fügt Katalogvorlagen hinzu. Die Spielleitung vergibt Gegenstände und öffnet Angebote weiterhin ausdrücklich. Bilddateien sind in diesem Stapelformat nicht enthalten.

### Porträtpaket in eine bestehende Kampagne übernehmen

In der gewünschten Kampagne unter „Charaktere“ das Porträtpaket prüfen und anschließend den Import bestätigen. Das Medien-ZIP enthält genau die beiden Dateien **manifest.json** und **portrait.png** im Archivstamm. Das Manifest verwendet **spieltisch-campaign**, Version 2, mit Dateigröße und SHA-256 für **portrait.png**. Unter **media** steht **version: 1** und unter **entries** genau ein Eintrag mit **id**, **kind: portrait**, **file: portrait.png** und **classId**. Die Klassen-Quell-ID muss bereits in der gewählten Kampagne importiert sein.

Unterstützt wird ein nicht-interlaced RGB- oder RGBA-PNG mit 8 Bit pro Kanal bis 5 MiB, maximal 2048 Pixel je Achse und höchstens 2.097.152 Pixel insgesamt. Das Medien-ZIP hat eine Obergrenze von 6 MiB. Als PNG-Zusatzdaten sind derzeit nur pHYs-Auflösungsangaben zulässig. sRGB, gAMA und andere Zusatzblöcke werden abgewiesen. Der Server prüft die PNG-Struktur und den Bilddatenstrom und liefert das Bild ohne pHYs-Angaben aus. Ein identischer Import verwendet dieselbe Medien-ID. Nach dem Import kann die Spielleitung das Porträt einer bestimmten Figur zuweisen oder wieder entfernen.
