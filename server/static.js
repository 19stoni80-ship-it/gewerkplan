// Nur zum Testen ohne Caddy: STATIC_DIR liefert die App-Dateien aus
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
module.exports = (res, pathname) => {
  if (!process.env.STATIC_DIR) return false;
  const root = path.resolve(process.env.STATIC_DIR), f = path.join(root, path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return false;
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(f));
  return true;
};
