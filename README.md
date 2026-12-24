# Gewerkplan

Termin-App für Handwerks- und Transportbetriebe. Läuft im Browser und lässt sich am Handy wie eine App installieren. Mehrere Firmen nutzen dieselbe Adresse, jede mit eigenen Benutzern und einem eigenen, getrennten Datenbereich.

## Funktionen
- Tages-, Wochen- und Monatsansicht, Filter nach Person und Terminart, reservierte und mehrtägige Termine
- Terminarten: Übersiedlung, Transport, Halteverbot aufstellen, Räumungen, Besichtigung, Angebot schreiben, Lager. Das sind nur Vorschläge: Ein Admin löscht sie einzeln oder alle auf einmal und legt eigene an.
- Mehrere Firmen eines Inhabers in einer App: je Firma eigenes Logo, eigener Briefkopf und eigene Nummern für Angebote und Rechnungen; Kalender, Mitarbeiter und Kunden sind gemeinsam. Jeder Termin gehört zu einer Firma, der Kalender lässt sich danach filtern.
- Fotos, Videos und PDFs je Termin, Übergabeprotokoll mit Unterschrift, Arbeitszeiten, Abwesenheiten
- Nur für Admins: Kundenkartei, Kalkulation, Angebote und Rechnungen als PDF mit Zahlungs-QR-Code, Auswertung
- Benachrichtigungen aufs Handy (Web Push)
- Partnerfirmen: belegte Tage gegenseitig anzeigen, auch mit Outlook und Google Kalender

## Betreiber: Firmen verwalten
`https://<adresse>/betreiber.html` legt Firmen an, sperrt, entsperrt und löscht sie. Die Seite zeigt keine Termine, Kunden oder Rechnungen.
- **Erstes Einrichten:** Gab es schon Daten, bestätigt ein Admin der ersten Firma mit seinem Zugang und legt ein eigenes Passwort für die Verwaltung fest. Bei einem leeren Server steht der Code im Protokoll: `docker logs gewerkplan-api`.
- **Neue Firma:** Name eintragen, Einladungslink verschicken. Er gilt einmal.
- **Admin ausgesperrt:** „Neuer Admin-Zugang“ erzeugt einen Link, der 7 Tage und einmal gilt.
- **Löschen** geht nur bei gesperrten Firmen und ist endgültig. Sicherungen des Volumes enthalten die Daten weiter, bis sie selbst gelöscht werden.

## Firma einrichten
1. Einladungslink öffnen und den ersten Admin anlegen. Mitarbeiter wählen beim ersten Mal die Firma mit der Firmenkennung oder dem Anmeldelink (⚙︎ → „Konto“).
2. ⚙︎ → „Meine Firmen“: Name, Anschrift, UID, Bankverbindung, Logo und Farbe. Daraus entstehen Kopfzeile, Anmeldeseite und Briefkopf. Eine zweite Firma legst du an derselben Stelle an.
3. ⚙︎ → „Mitarbeiter verwalten“: Mitarbeiter anlegen und Startpasswörter vergeben.
4. ⚙︎ → „Kalkulation“ und „Rechnungen“: Standardsätze und nächste Rechnungsnummer eintragen.

Im Programm selbst steht nichts über eine bestimmte Firma.

## Aufbau
| Pfad | Zweck |
|---|---|
| `site/` | Die App (ohne Bibliotheken) |
| `server/hub.js` | Nimmt alle Anfragen an, leitet sie an den Prozess der richtigen Firma weiter, Verwaltung für den Betreiber |
| `server/server.js` | Datenserver einer Firma (Node.js, ohne Zusatzpakete). Läuft auch eigenständig für genau eine Firma |
| `Caddyfile`, `Dockerfile`, `compose.yml` | Container `<instanz>` (App) und `<instanz>-api` (Daten) im Docker-Netz `web`, ohne Port nach außen |
| `deploy.ps1` | Bringt eine Instanz auf den Server |
| `deploy/caddy-add.sh` | Trägt die Adresse einmalig beim äußeren Caddy ein |
| `test/` | Tests mit Wegwerfdaten: `node test/<name>.test.js` |

## Trennung der Firmen
- Je Firma ein eigener Prozess mit eigenem Ordner `/data/firmen/<id>` (Datenbank, Fotos, Rechnungen, Schlüssel für Benachrichtigungen). `/data/hub.json` enthält nur Name, Kennung und Status der Firmen.
- Das Cookie `gewerkplan_firma` wählt den Prozess, eine Sitzung gilt nur in ihrer Firma. Die App nennt zusätzlich die Firma, für die sie offen ist (`X-Gewerkplan-Firma`); passt sie nicht zum Cookie, gibt es keine Daten.
- Firmen erreichen einander nur über die Verknüpfung. Den Absender trägt der Hub ein.
- Beim ersten Start mit `hub.js` ziehen bestehende Daten nach `/data/firmen/<id>` um. Zurück geht es nur mit der Sicherung von davor.

Die Daten liegen im Volume `<instanz>-daten`. Serveradresse, Schlüssel und Firmendaten gehören nie ins Repository.

## Partner-Verknüpfung
Firmen auf demselben Server verknüpfen sich über die Firmenkennung: Eine fragt an, die andere nimmt an. Ein Link ist dafür nicht nötig, zu sehen ist dasselbe wie unten.

Für alle anderen gilt: Jeder Partner bekommt einen eigenen geheimen Link `/api/partner-feed/<firma>/<token>.ics` (iCal), der sich sperren und erneuern lässt. Darin stehen nur Tag, ganzer oder halber Tag und die Art der Arbeit, nie Kunde, Adresse, Uhrzeit oder Mitarbeiter. Nicht enthalten sind reservierte Termine und „Angebot schreiben“.

- Ganzer Tag: `DTSTART;VALUE=DATE`. Halber Tag: feste Platzhalter 08–12 bzw. 13–17 Uhr (Europe/Vienna).
- `X-GEWERKPLAN-PART`: `FULL`, `AM` oder `PM`. `X-GEWERKPLAN-KIND`: Art der Arbeit, fehlt bei „nur belegt“.
- Vormittag heißt: endet bis 13 Uhr. Nachmittag heißt: beginnt ab 12 Uhr. Alles andere ist ein ganzer Tag.
- Der Server holt die Links der Partner alle 15 Minuten, nur über https und nur von öffentlichen Adressen.

Code: `server/partner.js`, Verwaltung unter `/api/partners`, Anzeige über `/api/partner-days` (beides nur Admins).

## Lokal starten
```
DATA_DIR=/tmp/gewerkplan STATIC_DIR=site SETUP_CODE=TEST node server/hub.js
```
Dann http://localhost:3000/betreiber.html öffnen, mit dem Code TEST einrichten und eine Firma anlegen.
