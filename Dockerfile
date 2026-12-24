# Gewerkplan – App-Dateien über Caddy, /api/* geht an den Datenserver (API_HOST aus compose.yml)
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY site/ /usr/share/caddy/
