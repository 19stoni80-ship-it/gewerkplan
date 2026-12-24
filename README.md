# Gewerkplan

Termin-App für Handwerks- und Transportbetriebe. Läuft im Browser und lässt sich am Handy wie eine App installieren. Jede Firma hat ihre eigene Instanz mit eigenen Benutzern und eigenen Daten.

## Funktionen
- Tages-, Wochen- und Monatsansicht, Filter nach Person und Terminart, reservierte und mehrtägige Termine
- Terminarten: Übersiedlung, Transport, Halteverbot aufstellen, Räumungen, Besichtigung, Angebot schreiben, Lager. Weitere legt ein Admin unter ⚙︎ an, nicht benötigte löscht er.
- Fotos, Videos und PDFs je Termin, Übergabeprotokoll mit Unterschrift, Arbeitszeiten, Abwesenheiten
- Nur für Admins: Kundenkartei, Kalkulation, Angebote und Rechnungen als PDF mit Zahlungs-QR-Code, Auswertung
- Benachrichtigungen aufs Handy (Web Push)

## Firma einrichten
1. Beim ersten Start gibt es keinen Benutzer. Der Einrichtungscode steht im Protokoll: `docker logs gewerkplan-api`. Wer ihn eingibt, wird erster Admin.
2. ⚙︎ → „Firmendaten“: Name, Anschrift, UID, Bankverbindung, Logo und Farbe. Daraus entstehen Kopfzeile, Anmeldeseite und Briefkopf.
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

## Lokal starten
```
DATA_DIR=/tmp/gewerkplan STATIC_DIR=site SETUP_CODE=TEST node server/server.js
```
Dann http://localhost:3000 öffnen.
