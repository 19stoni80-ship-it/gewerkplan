# Gewerkplan

Termin-App für Handwerks- und Transportbetriebe. Läuft im Browser und lässt sich am Handy wie eine App installieren. Jede Firma hat ihre eigene Instanz mit eigenen Benutzern und eigenen Daten.

## Funktionen
- Tages-, Wochen- und Monatsansicht, Filter nach Person und Terminart, reservierte und mehrtägige Termine
- Terminarten: Übersiedlung, Transport, Halteverbot aufstellen, Räumungen, Besichtigung, Angebot schreiben, Lager. Das sind nur Vorschläge: Ein Admin löscht sie einzeln oder alle auf einmal und legt eigene an.
- Mehrere Firmen eines Inhabers in einer App: je Firma eigenes Logo, eigener Briefkopf und eigene Nummern für Angebote und Rechnungen; Kalender, Mitarbeiter und Kunden sind gemeinsam. Jeder Termin gehört zu einer Firma, der Kalender lässt sich danach filtern.
- Fotos, Videos und PDFs je Termin, Übergabeprotokoll mit Unterschrift, Arbeitszeiten, Abwesenheiten
- Nur für Admins: Kundenkartei, Kalkulation, Angebote und Rechnungen als PDF mit Zahlungs-QR-Code, Auswertung
- Benachrichtigungen aufs Handy (Web Push)
- Partnerfirmen: belegte Tage gegenseitig anzeigen, auch mit Outlook und Google Kalender

## Firma einrichten
1. Beim ersten Start gibt es keinen Benutzer. Der Einrichtungscode steht im Protokoll: `docker logs gewerkplan-api`. Wer ihn eingibt, wird erster Admin.
2. ⚙︎ → „Meine Firmen“: Name, Anschrift, UID, Bankverbindung, Logo und Farbe. Daraus entstehen Kopfzeile, Anmeldeseite und Briefkopf. Eine zweite Firma legst du an derselben Stelle an.
3. ⚙︎ → „Mitarbeiter verwalten“: Mitarbeiter anlegen und Startpasswörter vergeben.
4. ⚙︎ → „Kalkulation“ und „Rechnungen“: Standardsätze und nächste Rechnungsnummer eintragen.

Im Programm selbst steht nichts über eine bestimmte Firma.

## Aufbau
| Pfad | Zweck |
|---|---|
| `site/` | Die App (ohne Bibliotheken) |
| `server/` | Datenserver (Node.js, ohne Zusatzpakete) |
| `Caddyfile`, `Dockerfile`, `compose.yml` | Container `<instanz>` (App) und `<instanz>-api` (Daten) im Docker-Netz `web`, ohne Port nach außen |
| `deploy.ps1` | Bringt eine Instanz auf den Server |
| `deploy/caddy-add.sh` | Trägt die Adresse einmalig beim äußeren Caddy ein |
| `test/` | `node test/api.test.js` prüft den Server mit Testdaten |

Die Daten liegen im Volume `<instanz>-daten`, auch der Schlüssel für Benachrichtigungen. Serveradresse, Schlüssel und Firmendaten gehören nie ins Repository.

## Partner-Verknüpfung
Jeder Partner bekommt einen eigenen geheimen Link `/api/partner-feed/<token>.ics` (iCal), der sich sperren und erneuern lässt. Darin stehen nur Tag, ganzer oder halber Tag und die Art der Arbeit, nie Kunde, Adresse, Uhrzeit oder Mitarbeiter. Nicht enthalten sind reservierte Termine und „Angebot schreiben“.

- Ganzer Tag: `DTSTART;VALUE=DATE`. Halber Tag: feste Platzhalter 08–12 bzw. 13–17 Uhr (Europe/Vienna).
- `X-GEWERKPLAN-PART`: `FULL`, `AM` oder `PM`. `X-GEWERKPLAN-KIND`: Art der Arbeit, fehlt bei „nur belegt“.
- Vormittag heißt: endet bis 13 Uhr. Nachmittag heißt: beginnt ab 12 Uhr. Alles andere ist ein ganzer Tag.
- Der Server holt die Links der Partner alle 15 Minuten, nur über https und nur von öffentlichen Adressen.

Code: `server/partner.js`, Verwaltung unter `/api/partners`, Anzeige über `/api/partner-days` (beides nur Admins).

## Lokal starten
```
DATA_DIR=/tmp/gewerkplan STATIC_DIR=site SETUP_CODE=TEST node server/server.js
```
Dann http://localhost:3000 öffnen.
