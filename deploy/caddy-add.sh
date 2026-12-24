#!/usr/bin/env bash
# Fügt der Caddy-Konfiguration einen Block für eine Gewerkplan-Instanz hinzu (nur einmal),
# prüft die Konfiguration und lädt Caddy neu. Bei Fehlern wird die Sicherung zurückgespielt.
# Aufruf: caddy-add.sh <domain> <instanz>
set -e
DOMAIN="${1:?Domain fehlt}"
INSTANCE="${2:?Name der Instanz fehlt}"
F=/opt/caddy/conf/Caddyfile
if grep -qF "${DOMAIN} {" "$F"; then
  echo "Caddy-Eintrag für ${DOMAIN} ist schon vorhanden."
  exit 0
fi
BAK="$F.bak-$(date +%Y%m%d-%H%M%S)"
cp "$F" "$BAK"
printf '\n%s {\n\tencode gzip\n\treverse_proxy %s:80\n}\n' "$DOMAIN" "$INSTANCE" >> "$F"
if docker exec caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
  docker exec caddy caddy reload --config /etc/caddy/Caddyfile
  echo "Caddy neu geladen (Sicherung: $BAK)."
else
  cp "$BAK" "$F"
  echo "FEHLER: neue Caddy-Konfiguration ungültig – Sicherung wiederhergestellt, nichts geändert." >&2
  exit 1
fi
