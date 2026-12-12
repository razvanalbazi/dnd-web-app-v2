# D&D Web-App 2.0

Lokaler Spieltisch für physische Würfel und Miniaturen. Das DM Studio, der Player Companion und das Battlefield Display teilen einen Fastify-Server. Das DM Studio ist durch eine persönliche Sitzung geschützt. Im Content Studio lassen sich Kampagnen und Charaktere erstellen und bearbeiten. Ein Einladungslink gilt einmalig für eine Stunde. Nach dem Beitritt aktualisiert der DM die Teilnehmerliste und weist eine Figur zu. Im Player Companion lädt „Charakter aktualisieren“ die eigenen Werte. Die Spielersitzung gilt einen Tag und kann vom DM widerrufen werden. Die implementierten Abschnitte und offenen Geräteprüfungen stehen in docs/ROADMAP.md.

## Persönliches DM Studio auf dem Mac

Node.js 24 verwenden und im sauberen Checkout einmal `npm ci` ausführen. Den vollständig geprüften Commit vorbereiten und das Studio starten:

```sh
npm run studio:prepare -- <vollständige geprüfte Commit-SHA>
npm run studio
```

Das Studio läuft im Vordergrund unter **http://127.0.0.1:43218/dm**. Strg+C beendet es. Spielstände, Schlüssel und Sitzungen liegen standardmäßig in `~/Library/Application Support/Spieltisch DM Studio`, außerhalb des Checkouts. `STUDIO_DATA_DIR` erlaubt die explizite Wahl eines anderen absoluten, geschützten Verzeichnisses. Ein anderer Ordner startet eine eigene Instanz. Beim Update erst den geprüften Commit mit `studio:prepare` bauen, danach das laufende Studio manuell beenden und mit `npm run studio` starten. Vor dem ersten Start eines anderen Builds mit vorhandenem Spielstand legt das Studio einen konsistenten lokalen DB-Checkpoint in `checkpoints/` an. Diese privaten Checkpoints können aktive Zugänge enthalten und bleiben auf dem Mac. Ein unterbrochener Prozess kann `studio-running` hinterlassen. Die dort gespeicherte PID prüfen und die Datei erst nach Bestätigung eines beendeten Prozesses entfernen.

Beim Erststart den lokalen Schlüssel aus `dm-key` verwenden, etwa mit `pbcopy < "$HOME/Library/Application Support/Spieltisch DM Studio/dm-key"`. Im angemeldeten Studio unter **DM-Zugang und gespeicherte Geräte** eine PIN ab sechs Ziffern (auch mit führenden Nullen) oder ein Passwort ab 14 Zeichen setzen. Bei der Einrichtung wird der alte Erststartschlüssel rotiert. Der Server akzeptiert danach nur den persönlichen Zugang. Ältere Builds können den Spielstand mit dem neuen Schema nicht starten. Änderungen erfordern den aktuellen Zugang und widerrufen andere DM-Sitzungen. Falsche Eingaben begrenzt der Server pro Verbindungsadresse und pro Instanz in SQLite. Wird die PIN vergessen, das Studio beenden und lokal ausführen:

```sh
npm run studio:recover -- "$HOME/Library/Application Support/Spieltisch DM Studio" --reset-dm-access
```

Der Wiederzugang rotiert den Erststartschlüssel und widerruft alle DM-Sitzungen. Danach mit dem neuen Schlüssel anmelden und einen neuen persönlichen Zugang setzen. Der Spielstand bleibt erhalten.

**Angemeldet bleiben** ist standardmäßig aus. Ohne Auswahl endet die Sitzung mit dem Browser, serverseitig spätestens nach acht Stunden. Auf einem vertrauenswürdigen Gerät kann sie für bis zu 30 Tage gespeichert und im gleichen Browserprofil nach Neustarts wiederverwendet werden. Explizites Abmelden oder der Widerruf unter **Gespeicherte Geräte** beendet sie serverseitig. Das Studio gibt dem DM-Cookie einen eigenen Namen pro Datenverzeichnis. Cookies sind an den Host und das Browserprofil gebunden. Unterschiedliche Ports allein trennen Cookies nicht. Für manuelle Tests ein anderes Browserprofil verwenden, insbesondere für Spieler und Beamer.

`npm start` bleibt die Entwicklungsinstanz auf Port 43171 mit `.data/` als Standard. `npm test` verwendet eine temporäre DB. Persönliche Datenordner niemals an die Testumgebung übergeben.

## Die Fähre am Nebelwehr spielen

Im DM Studio unter „Kampagnen“ vier oder fünf Demofiguren wählen und „Demo-Kampagne anlegen“ öffnen. Jede Anlage erzeugt eine eigene Kampagne. Der private Spielleitfaden führt von der Ankunft bis zur Überfahrt. Die Spielleitung erstellt pro Person eine Einladung, weist nach dem Beitritt je eine Figur zu und öffnet bei Bedarf den Beamer über die Projektion. Figurenwerte, Gruppenbeute und Händler sind vorbereitet. Initiative, Angriffe und Schaden würfelt die Gruppe am Tisch. Szenen, Handout und Quest gibt die Spielleitung während der Partie einzeln frei.

## Prüfung

- `npm run typecheck` prüft Server, Frontend und Tests.
- `npm run build` erzeugt das Frontend unter dist/.
- `npm test` startet einen separaten Server auf Port 43172 mit eigener temporärer Datenbank. Playwright verwendet installiertes Google Chrome. Weitere isolierte Testserver prüfen Neustart und Restore auf Port 43173 sowie TLS auf Port 43175. Die TLS-Prüfung nutzt OpenSSL und ein kurzlebiges Testzertifikat.

Mit PORT und DATA_DIR lassen sich Port und Datenverzeichnis für eine separate lokale Instanz ändern.

## Sicherung und Wiederherstellung

Bei laufendem Studio erstellt `npm run backup -- "$HOME/Library/Application Support/Spieltisch DM Studio" ~/spieltisch-sicherung.sqlite` eine konsistente, portable Sicherung. `npm run restore -- ~/spieltisch-sicherung.sqlite ~/spieltisch-wiederhergestellt` prüft sie und stellt sie in einem neuen Verzeichnis her. Beide Ziele müssen neu sein. Portable Sicherung und Restore entfernen DM-Verifier, Sitzungen und Einladungen aller Rollen. Charakterzuordnungen bleiben erhalten. Im neuen Datenordner erzeugt der erste Start einen neuen Erststartschlüssel. Für eine getrennte Vorschau `STUDIO_DATA_DIR` absolut setzen und einen separaten `STUDIO_PORT` wählen. Dann den geprüften Build für genau diesen Pfad vorbereiten und starten. Wiederhergestellte Teilnehmer und den Beamer neu verbinden. Die Datenbank bleibt wegen der Kampagneninhalte privat.

## Spielabend im privaten WLAN

Die iPad-Geräteabnahme ist offen. Für ein separates Gerät braucht der Mac eine private IPv4-Adresse und ein auf allen Geräten bereits vertrauenswürdiges TLS-Zertifikat mit dieser Adresse im Subject Alternative Name. Zum Beispiel startet `TABLE_HOST=192.168.1.20 TABLE_TLS_CERT=/pfad/zertifikat.pem TABLE_TLS_KEY=/pfad/schluessel.pem npm start` den Tisch unter `https://192.168.1.20:43171`. IP und Pfade durch die eigenen Werte ersetzen. Der Server setzt im TLS-Betrieb sichere Sitzungscookies. Der normale Befehl npm run studio erzwingt Loopback unabhängig von geerbten LAN-Einstellungen.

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

Im DM-Katalog können bereits importierte Gegenstände aus Bauplan V3 oder V4 ein privates Bild erhalten. Das ZIP enthält `manifest.json` und 1 bis 32 PNG- oder WebP-Dateien unter `images/`. Das Manifest nutzt `format: "spieltisch-item-artwork"`, `version: 1` und eine Liste `entries` mit `id`, `itemId` (Quell-ID des Gegenstands), `file`, `bytes` und `sha256`. Referenzen, Dateien und IDs müssen eindeutig sein. Das Paket ist auf 6 MiB hochgeladene beziehungsweise entpackte Daten und insgesamt 8.388.608 Bildpixel begrenzt. Je PNG gelten dieselben Formatgrenzen wie bei Porträts. Statisches WebP wird vollständig unter denselben Dimensions- und Pixellimits in einem zeitlich begrenzten Prozess vollständig dekodiert und im ursprünglichen Format ausgeliefert. Animation und EXIF-/XMP-Daten sind ausgeschlossen. Nach separater DM-Bestätigung sind die Bilder im Katalog sichtbar. Identische Pakete lassen sich wiederholen. Fehlende Referenzen oder abweichende Bilder verhindern die gesamte Übernahme. Derselbe Bildschlüssel kann mit dem bisherigen SHA-256 in `replaceSha256` ausdrücklich und wiederholsicher ersetzt werden. Die Übernahme veröffentlicht keine Bilder. Eine Spielerfreigabe erfolgt getrennt; die Projektion erhält keine Gegenstandsbilder.

Klassenprofile unterstützen die Ergänzung einer bestehenden Kampagne über ein separates ZIP. `manifest.json` verwendet `format: "spieltisch-class-library"` und `version: 1` und deklariert Größe und SHA-256 von `classes.json`. Diese Datei enthält `version: 1` sowie `classes` und `specializations` im vorhandenen V4-Regelschema. Echte Startausrüstungsverweise werden gegen eindeutige Quell-IDs im Zielkatalog geprüft. Externe Quellenangaben bleiben DM-privat. Nach Bestätigung ergänzen neue Klassen und Pfade die Bibliothek. Vorhandene Figuren und Profilzuweisungen bleiben erhalten. Konflikte verhindern die gesamte Übernahme.

Ein importiertes V3-/V4-Gegenstandsprofil darf ohne Bild und mit fehlender Aufwertungsangabe vorliegen. `upgradeAllowed` unterscheidet wahr, falsch, unbekannt (fehlend oder `null`) und nicht anwendbar (`"not-applicable"`). In den Preisnummern bleibt `null` ein fehlender Wert und `0` ein belegter Wert von null Gold. Das optionale Preisfeld `tradeMode` unterscheidet `"tradable"`, `"unknown"` und `"not-tradable"`. Fehlen sowohl ein belegter Handelswert als auch die Aufwertungsangabe, wird der Handel ohne explizite Angabe als ungeklärt gespeichert. Bei ungeklärtem oder ausgeschlossenem Handel sind Händler- und Schmiedevorgänge gesperrt. Der DM kann den Gegenstand weiterhin direkt als Belohnung vergeben.

Ein Gegenstandsbild erreicht den Player Companion erst nach ausdrücklicher Freigabe der Bildrevision im DM-Katalog. Der Abruf setzt eine gültige Spielersitzung, die zugewiesene Figur und aktuellen Besitz voraus. Widerruf, ausbleibender Besitz und Bildersetzung sperren den vorherigen Bildabruf unmittelbar. Die Projektion erhält keine Gegenstandsbilder.

Der Porträtstapel erlaubt mehrere Klassenporträts je ZIP. Das Manifest verwendet `"spieltisch-portrait-library"`, `version: 1` sowie `entries` mit `id`, `classId`, `file`, `bytes` und `sha256`. Erlaubt sind Dateien mit den Endungen `.png`, `.webp` (statisch) und `.jpeg` (Baseline-JPEG ohne EXIF/XMP). Klassenverweise müssen im Ziel vorhanden sein. Die Übernahme macht Bilder im DM Studio verfügbar. Spieler sehen ein Porträt erst nach dessen ausdrücklicher Bindung an ihre Figur.

Für die lokale Überführung eines vorbereiteten Katalogs gibt es `python3 scripts/transfer-catalogue.py <absolute-quellkopie> <absolute-zieldatenbank>`. Ohne weitere Optionen läuft eine lesende Vorprüfung. Mit `--apply-with-backup <absolute-neue-sicherungsdatei>` ergänzt der Transfer bei gestopptem Studio die neue Kampagne einschließlich Katalog, Klassen und Medien transaktional. Quelle und Ziel benötigen dasselbe unterstützte Schema. Die Sicherung enthält die vollständige persönliche Datenbank und gehört in ein separates privates Verzeichnis außerhalb der Quell- und Zielordner. Bestehende Kampagnen, Zugangsdaten, Gerätesitzungen und Spielstände bleiben erhalten. Testfiguren, Freigaben, Zugangsdaten und Projektionseinstellungen aus der Quellkopie werden nicht übernommen.

Das DM-Verzeichnis kann private NSC-Referenzen als ZIP ergänzen. Das Manifest verwendet `"spieltisch-npc-library"` und `version: 1` und deklariert Größe und SHA-256 von `npcs.json`. Die Datei enthält `version: 1` und `npcs` mit bis zu 96 eindeutigen Profilen. Dialoge, Rollen, Ortsangaben und DM-Notizen bleiben beim DM. Bild-, Kampf- und Questquellen sind lesbare Referenzen und lösen beim Import keine Veröffentlichung oder automatische Verknüpfung aus. Identische Pakete ändern keine lokalen DM-Bearbeitungen.

Private Gegnervorlagen können als ZIP mit Manifestformat `"spieltisch-enemy-library"` und `version: 1` importiert werden. Das Manifest enthält Größe und SHA-256 von `enemies.json`. Die Datei enthält `version: 1` und `enemies` mit bis zu 96 eindeutigen Profilen. Varianten pro Gruppengröße bleiben einzeln auswählbar. Bekannte LP und ausdrücklich als Rüstungsklasse erfasste Werte werden beim Vorbereiten übernommen. Fehlende Werte müssen vor dem Kampfstart eingegeben werden. Die Initiative wird am Tisch gewürfelt; besondere Quellmechaniken bleiben als private Regeltexte bei der Spielleitung.

Gegnerporträts werden als separates ZIP mit Manifestformat `"spieltisch-enemy-portrait"`, `version: 1` und `entries` importiert. Jeder Eintrag enthält `id`, `enemyId`, `file`, `bytes` und `sha256`. Erlaubt sind PNG und statisches WebP. Die Bilder erscheinen ausschließlich bei der DM-Gegnerauswahl; der Import erzeugt keine Spieler- oder Beamerfreigaben.

Der Begegnungsstapel nutzt ein Manifest mit Format `"spieltisch-encounter-library"`, `version: 1` sowie Größe und SHA-256 von `encounters.json`. Die Datei enthält `version: 1` und `encounters`. Die Vorprüfung verifiziert Gegner-Quell-IDs und passende Gruppengrößenvarianten in der Zielkampagne. Die DM-Vorbereitung stellt die passende Besetzung zusammen; Initiative bleibt physisch. Kampfobjekte bleiben getrennt von der Initiative. Ihre belegten Start-LP und Zählmodi werden übernommen, und die Spielleitung kann LP mit einem protokollierten Grund korrigieren. Quellenangaben zu Karten lösen keine Szenenfreigabe aus.
