# Gewerkplan – Datenserver (gemeinsame Anmeldung, je Firma ein Prozess: Mitarbeiter, Termine, Fotos)
FROM node:22-alpine
WORKDIR /app
COPY *.js ./
RUN mkdir -p /data && chown node:node /data
USER node
ENV DATA_DIR=/data PORT=3000 NODE_ENV=production
CMD ["node", "hub.js"]
