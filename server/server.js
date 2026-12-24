// Gewerkplan – kleiner Datenserver: Anmeldung, Mitarbeiter, Termine, Fotos, PDFs.
// Keine Abhängigkeiten, nur Node.js. Daten liegen in DATA_DIR (db.json + photos/ + files/).
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const stream = require('node:stream');
const partner = require('./partner.js');
const serveStatic = require('./static.js');

const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || '/data';
const FIRM_ID = process.env.FIRM_ID || ''; // gesetzt, wenn hub.js mehrere Firmen auf einer Adresse betreibt; sonst eigenständig
const DB_FILE = path.join(DATA, 'db.json');
const PHOTO_DIR = path.join(DATA, 'photos');
const VIDEO_DIR = path.join(DATA, 'videos');
const FILE_DIR = path.join(DATA, 'files');
const INVOICE_DIR = path.join(DATA, 'invoices');
const PROTO_DIR = path.join(DATA, 'protocols'); // Unterschriften der Übergabeprotokolle
const SESSION_DAYS = 60;
fs.mkdirSync(PHOTO_DIR, { recursive: true });
fs.mkdirSync(FILE_DIR, { recursive: true });
fs.mkdirSync(VIDEO_DIR, { recursive: true });
fs.mkdirSync(INVOICE_DIR, { recursive: true });
fs.mkdirSync(PROTO_DIR, { recursive: true });

/* ---------- Speicher ---------- */
let db = { users: [], sessions: {}, events: {}, photos: {}, files: {}, calcs: {}, calcRates: {}, partners: {}, offers: {}, partnerRequests: {}, videos: {}, retention: { live: false }, invoices: {}, types: { seq: 0, items: {} }, absences: {}, customers: {}, times: {}, protocols: {}, push: { subs: {}, prefs: {}, sent: {} } };
if (fs.existsSync(DB_FILE)) {
  // kaputte Datei (z. B. Stromausfall): letzte gute Fassung nehmen, statt nicht mehr zu starten
  let data;
  try { data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (err) { console.error('db.json ist beschädigt, nehme db.json.bak:', err.message); data = JSON.parse(fs.readFileSync(DB_FILE + '.bak', 'utf8')); fs.renameSync(DB_FILE, DB_FILE + '.kaputt-' + Date.now()); } // weggeräumt, damit das nächste Speichern die gute .bak nicht überschreibt
  db = { ...db, ...data };
}
/* ---------- Firmen: eine Instanz kann mehrere Firmen desselben Inhabers führen ----------
   Je Firma eigene Firmendaten, eigenes Logo und eigene Nummern für Angebote und Rechnungen. Kalender, Mitarbeiter und Kunden sind gemeinsam. */
if (!db.firms?.items || !Object.keys(db.firms.items).length) { // ältere Daten: die bisherige Firma wird die erste
  db.firms = { seq: 1, items: { f1: { id: 'f1', company: db.company || {}, logo: db.logo || null, invoiceCfg: db.invoiceCfg || {}, offerSeq: db.offerSeq || {}, created: Date.now() } } };
  for (const k of ['company', 'logo', 'invoiceCfg', 'offerSeq']) delete db[k];
}
const MAX_FIRMS = 5;
const firmList = () => Object.values(db.firms.items).sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
const hasFirm = id => typeof id === 'string' && Object.hasOwn(db.firms.items, id);
const firmOf = x => hasFirm(x?.firm) ? db.firms.items[x.firm] : firmList()[0]; // ohne Angabe: erste Firma
const logoFile = id => path.join(DATA, id === 'f1' ? 'logo' : 'logo-' + id);
let saveTimer = null;
// Schreiben: erst ganz in eine neue Datei (auf die Platte gezwungen), die vorige bleibt als .bak, dann umbenennen
function writeDb() {
  const tmp = DB_FILE + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(db)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (fs.existsSync(DB_FILE)) fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
  fs.renameSync(tmp, DB_FILE);
}
function save() {
  clearTimeout(saveTimer);
  // Platte voll o. Ä.: nicht abstürzen, Daten bleiben im Speicher, nächster Versuch in 30 s
  saveTimer = setTimeout(() => { try { writeDb(); } catch (err) { console.error('Speichern fehlgeschlagen:', err.message); saveTimer = setTimeout(save, 30e3); } }, 50);
}
// Sofort schreiben (z. B. nach Vergabe einer Rechnungsnummer); schlägt es fehl, bekommt die App einen Fehler
function saveNow() {
  clearTimeout(saveTimer);
  try { writeDb(); } catch (err) { console.error('Speichern fehlgeschlagen:', err.message); save(); throw Object.assign(new Error('Speichern am Server fehlgeschlagen. Bitte später nochmal versuchen.'), { status: 507 }); }
}
const newId = () => crypto.randomUUID();
const now = () => Date.now();

/* ---------- Ersteinrichtung: Code nur im Server-Log ---------- */
let setupCode = null;
if (!db.users.length) {
  setupCode = process.env.SETUP_CODE || crypto.randomBytes(4).toString('hex').toUpperCase();
  if (!FIRM_ID) console.log(`Ersteinrichtung: noch kein Benutzer. Einrichtungscode: ${setupCode}`);
}

/* ---------- Passwörter und Sitzungen ---------- */
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') };
}
function checkPw(user, pw) {
  const h = crypto.scryptSync(pw, user.salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(user.hash, 'hex'));
}
const pwOk = pw => typeof pw === 'string' && pw.length >= 8 && pw.length <= 200;
const atDate = iso => iso.split('-').reverse().join('.');
const nameKey = n => String(n || '').trim().toLowerCase();
const publicUser = (u, full) => full
  ? { id: u.id, name: u.name, role: u.role, active: u.active, mustChange: !!u.mustChange }
  : { id: u.id, name: u.name, active: u.active };

function cookies(req) {
  const dec = v => { try { return decodeURIComponent(v); } catch { return ''; } }; // kaputtes Cookie: wie nicht angemeldet
  return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, dec(v.join('='))]));
}
function sessionUser(req) {
  const tok = cookies(req).gewerkplan_sid;
  const s = tok && db.sessions[tok];
  if (!s || s.expires < now()) return null;
  const u = db.users.find(x => x.id === s.userId);
  return u && u.active ? u : null;
}
function startSession(res, user) {
  const tok = crypto.randomBytes(32).toString('hex');
  db.sessions[tok] = { userId: user.id, expires: now() + SESSION_DAYS * 864e5 };
  for (const [k, s] of Object.entries(db.sessions)) if (s.expires < now()) delete db.sessions[k];
  save();
  res.setHeader('Set-Cookie', `gewerkplan_sid=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}
function endSessionsOf(userId, except) {
  for (const [k, s] of Object.entries(db.sessions)) if (s.userId === userId && k !== except) delete db.sessions[k];
}

// Bremse gegen Passwort-Raten: max. 10 Fehlversuche je IP in 15 Minuten
const fails = new Map();
function tooMany(ip) {
  const f = fails.get(ip);
  return f && f.count >= 10 && now() - f.first < 15 * 60e3;
}
function failed(ip) {
  const f = fails.get(ip);
  if (!f || now() - f.first > 15 * 60e3) fails.set(ip, { count: 1, first: now() }); else f.count++;
}

/* ---------- HTTP-Helfer ---------- */
function send(res, code, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(code, { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(isBuf ? body : JSON.stringify(body ?? {}));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    // zu groß: Rest verwerfen statt die Verbindung zu kappen, damit die App „zu groß“ anzeigen kann
    let over = false;
    req.on('data', c => { if (over) return; size += c.length; if (size > limit) { over = true; chunks.length = 0; reject(Object.assign(new Error('zu groß'), { status: 413 })); } else chunks.push(c); });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}
async function readJson(req, limit = 64 * 1024) {
  const b = await readBody(req, limit);
  let v; try { v = b.length ? JSON.parse(b.toString('utf8')) : {}; } catch { throw Object.assign(new Error('ungültige Daten'), { status: 400 }); }
  if (!v || typeof v !== 'object') throw Object.assign(new Error('ungültige Daten'), { status: 400 }); // null, Zahl oder Text statt Objekt
  return v;
}
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

// Termin prüfen: nur einfache Werte, begrenzte Größe
function cleanEvent(id, ev, user, old) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) fail(400, 'ungültiger Termin');
  const out = {};
  for (const [k, v] of Object.entries(ev)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 2000);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (Array.isArray(v) && v.every(x => typeof x === 'string')) out[k] = v.slice(0, 50).map(x => x.slice(0, 100));
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date || '') || !/^\d{2}:\d{2}$/.test(out.start || '') || !/^\d{2}:\d{2}$/.test(out.end || '')) fail(400, 'Datum oder Zeit fehlt');
  out.id = id;
  out.files = filesOf(id).length;
  out.videos = videosOf(id).length;
  if (old?.noOrder) out.noOrder = old.noOrder; else delete out.noOrder; // setzt nur der Server
  out.firm = hasFirm(out.firm) ? out.firm : firmOf(old).id;
  out.created = old?.created || out.created || now();
  out.createdBy = old?.createdBy || user.name;
  out.updated = now();
  out.updatedBy = user.name;
  return out;
}

/* ---------- Routen ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!p.startsWith('/api/')) {
    if (m === 'GET' && serveStatic(res, url.pathname)) return;
    return send(res, 404, { error: 'nicht gefunden' });
  }
  // Namen, die in JavaScript-Objekten eine Sonderbedeutung haben, nie als id zulassen
  if (p.split('/').some(s => s === '__proto__' || s === 'prototype' || s in Object.prototype)) return send(res, 404, { error: 'nicht gefunden' });
  // Schutz gegen fremde Seiten: Schreibzugriffe nur mit eigenem Header
  if (m !== 'GET' && req.headers['x-gewerkplan'] !== '1') return send(res, 403, { error: 'verboten' });

  let r;
  if (p === '/api/firm' && m === 'GET') return send(res, 200, { single: true }); // eigenständig, ohne Firmenkennung
  if (p === '/api/status' && m === 'GET') return send(res, 200, { setupNeeded: !db.users.length });

  // Name, Farbe und Logo der Firma: ohne Anmeldung, weil die Anmeldeseite sie zeigt
  if (p === '/api/brand' && m === 'GET') return send(res, 200, brand());
  if ((r = p.match(/^\/api\/logo\/(f\d{1,6})$/)) && m === 'GET') {
    const f = hasFirm(r[1]) && db.firms.items[r[1]];
    if (!f?.logo || !fs.existsSync(logoFile(f.id))) fail(404, 'Kein Logo');
    return send(res, 200, fs.readFileSync(logoFile(f.id)), { 'Content-Type': f.logo.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
  }

  // Kalender-Link für einen Partner: der geheime Teil im Link ist der Zugang
  let fr;
  if ((fr = p.match(/^\/api\/partner-feed\/([0-9a-f]{48})\.ics$/)) && m === 'GET') {
    const pt = Object.values(db.partners).find(x => x.token === fr[1] && !x.peer);
    return send(res, 200, Buffer.from(partnerFeed(pt)), { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="belegt.ics"', 'X-Robots-Tag': 'noindex' });
  }

  if (p === '/api/setup' && m === 'POST') {
    const rescue = db.users.length && db.rescue?.expires > now() ? db.rescue.code : ''; // neuer Admin-Zugang vom Betreiber
    if (db.users.length && !rescue) fail(409, 'Dieser Link gilt nicht mehr. Bitte normal anmelden.');
    if (tooMany(ip)) fail(429, 'Zu viele Versuche, bitte später nochmal');
    const b = await readJson(req);
    if (String(b.code || '').trim().toUpperCase() !== (rescue || setupCode)) { failed(ip); fail(403, 'Einrichtungscode stimmt nicht'); }
    if (!nameKey(b.name)) fail(400, 'Name fehlt');
    if (!pwOk(b.password)) fail(400, 'Passwort: mindestens 8 Zeichen');
    let u = db.users.find(x => nameKey(x.name) === nameKey(b.name));
    if (u) { Object.assign(u, { role: 'admin', active: true, mustChange: false }, hashPw(b.password)); endSessionsOf(u.id); pushDropUser(u.id); }
    else { u = { id: newId(), name: String(b.name).trim().slice(0, 60), role: 'admin', active: true, created: now(), ...hashPw(b.password) }; db.users.push(u); }
    setupCode = null; delete db.rescue;
    startSession(res, u);
    return send(res, 200, { user: publicUser(u, true) });
  }

  if (p === '/api/login' && m === 'POST') {
    if (tooMany(ip)) fail(429, 'Zu viele Versuche, bitte in 15 Minuten nochmal');
    const b = await readJson(req);
    const u = db.users.find(x => nameKey(x.name) === nameKey(b.name));
    if (!u || !u.active || typeof b.password !== 'string' || !checkPw(u, b.password)) { failed(ip); fail(401, 'Name oder Passwort falsch'); }
    fails.delete(ip);
    startSession(res, u);
    return send(res, 200, { user: publicUser(u, true) });
  }

  if (p === '/api/logout' && m === 'POST') {
    const tok = cookies(req).gewerkplan_sid;
    if (tok) { delete db.sessions[tok]; save(); }
    res.setHeader('Set-Cookie', 'gewerkplan_sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    return send(res, 200, {});
  }

  // Ab hier nur angemeldet
  const me = sessionUser(req);
  if (!me) return send(res, 401, { error: 'Bitte anmelden' });
  const isAdmin = me.role === 'admin';

  if (p === '/api/me' && m === 'GET') return send(res, 200, { user: publicUser(me, true) });

  if (p === '/api/me/password' && m === 'POST') {
    const b = await readJson(req);
    if (!me.mustChange && (typeof b.old !== 'string' || !checkPw(me, b.old))) fail(403, 'Altes Passwort stimmt nicht');
    if (!pwOk(b.password)) fail(400, 'Passwort: mindestens 8 Zeichen');
    Object.assign(me, hashPw(b.password), { mustChange: false });
    endSessionsOf(me.id, cookies(req).gewerkplan_sid); save();
    return send(res, 200, { user: publicUser(me, true) });
  }

  /* Mitarbeiter */
  if (p === '/api/users' && m === 'GET') return send(res, 200, { users: db.users.map(u => publicUser(u, isAdmin)) });
  if (p === '/api/users' && m === 'POST') {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const b = await readJson(req);
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) fail(400, 'Name fehlt');
    if (db.users.some(u => nameKey(u.name) === nameKey(name))) fail(409, 'Diesen Namen gibt es schon');
    if (!pwOk(b.password)) fail(400, 'Startpasswort: mindestens 8 Zeichen');
    const u = { id: newId(), name, role: b.role === 'admin' ? 'admin' : 'user', active: true, mustChange: true, created: now(), ...hashPw(b.password) };
    db.users.push(u); save();
    return send(res, 200, { user: publicUser(u, true) });
  }
  if ((r = p.match(/^\/api\/users\/([\w-]+)$/)) && m === 'PATCH') {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const u = db.users.find(x => x.id === r[1]); if (!u) fail(404, 'Unbekannt');
    const b = await readJson(req);
    if (u.id === me.id && (b.active === false || (b.role && b.role !== 'admin'))) fail(400, 'Du kannst dich nicht selbst sperren oder zurückstufen');
    if (typeof b.active === 'boolean') { u.active = b.active; if (!b.active) { endSessionsOf(u.id); pushDropUser(u.id); } }
    if (b.role === 'admin' || b.role === 'user') u.role = b.role;
    if (b.password !== undefined) {
      if (!pwOk(b.password)) fail(400, 'Startpasswort: mindestens 8 Zeichen');
      Object.assign(u, hashPw(b.password), { mustChange: true }); endSessionsOf(u.id); pushDropUser(u.id);
    }
    save();
    return send(res, 200, { user: publicUser(u, true) });
  }

  if ((r = p.match(/^\/api\/users\/([\w-]+)$/)) && m === 'DELETE') {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const u = db.users.find(x => x.id === r[1]); if (!u) fail(404, 'Unbekannt');
    if (u.id === me.id) fail(400, 'Du kannst dich nicht selbst löschen');
    db.users = db.users.filter(x => x.id !== u.id);
    // Abwesenheiten (auch Krankenstand) der gelöschten Person mitlöschen
    for (const [k, a] of Object.entries(db.absences || {})) if (a.person === u.name) delete db.absences[k];
    endSessionsOf(u.id); pushDropUser(u.id); save();
    // Termine behalten den Namen als Text, damit nichts verloren geht
    return send(res, 200, {});
  }

  /* Termine */
  // Admins sehen alle Termine, alle anderen nur die, bei denen sie eingeteilt sind
  if (p === '/api/events' && m === 'GET') return send(res, 200, { events: Object.values(db.events).filter(ev => canSee(ev, me)) });
  /* Arbeitszeiten je Termin und Mitarbeiter. Jeder trägt seine eigenen ein, Admins alle.
     Datum und Art werden mitgespeichert, damit die Stundenliste auch nach dem Löschen eines Termins stimmt. */
  /* Übergabeprotokoll mit Unterschrift des Kunden. Einmal unterschrieben bleibt es, wie es ist;
     nur Admins können es löschen, damit es neu gemacht werden kann. */
  // Liste aller Protokolle für Admins, auch von gelöschten Terminen (ohne Unterschrift, die holt man einzeln)
  /* Auswertung (nur Admins): Umsatz je Monat nach Rechnungsdatum, Aufträge je Terminart, offene Rechnungen.
     Gezählt werden nur ausgestellte Belege; eine Stornorechnung hat negative Beträge und hebt die Rechnung auf. */
  if (p === '/api/stats' && m === 'GET') {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const only = hasFirm(url.searchParams.get('firm')) ? url.searchParams.get('firm') : '', mine = x => !only || firmOf(x).id === only;
    const today = viennaDay(), thisYear = +today.slice(0, 4);
    const y = /^\d{4}$/.test(url.searchParams.get('year') || '') ? +url.searchParams.get('year') : thisYear;
    const issued = Object.values(db.invoices || {}).filter(x => x && mine(x) && x.status !== 'entwurf' && /^\d{4}-\d{2}-\d{2}$/.test(x.date || ''));
    const months = Array.from({ length: 12 }, () => ({ netC: 0, grossC: 0, count: 0 }));
    for (const x of issued) if (+x.date.slice(0, 4) === y) { const mo = months[+x.date.slice(5, 7) - 1]; mo.netC += x.netC || 0; mo.grossC += x.grossC || 0; mo.count++; }
    const addDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
    const open = issued.filter(x => x.kind === 'rechnung' && !x.paidAt && !x.cancelledBy).map(x => {
      const due = addDays(x.date, Number(x.payDays) || 0);
      return { id: x.id, no: x.no, date: x.date, due, overdue: due < today, grossC: x.grossC || 0, firm: firmOf(x).id, customer: x.customer || x.eventTitle || '' };
    }).sort((a, b) => a.due.localeCompare(b.due));
    // Aufträge: mehrtägige Termine zählen einmal (wie bei Rechnungen: series oder eigene id), gezählt im Jahr des ersten Tags
    const groups = new Map();
    for (const ev of Object.values(db.events)) {
      if (!ev || typeof ev.date !== 'string' || !mine(ev)) continue;
      const key = ev.series || ev.id; (groups.get(key) || groups.set(key, []).get(key)).push(ev);
    }
    const orders = [...groups].map(([key, evs]) => {
      evs.sort((a, b) => a.date.localeCompare(b.date));
      const head = evs.find(e => e.id === key) || evs[0];
      return { date: evs[0].date, type: head.type, reserved: evs.every(e => e.status === 'reserviert') };
    });
    const types = {};
    for (const o of orders) {
      if (+o.date.slice(0, 4) !== y) continue;
      const t = types[o.type] || (types[o.type] = { type: o.type, name: TYPE_LABEL(o.type) + (typesCfg().items[o.type]?.deleted ? ' (gelöscht)' : ''), count: 0, reserved: 0, past: 0 });
      if (o.reserved) t.reserved++; else { t.count++; if (o.date < today) t.past++; }
    }
    const years = [...new Set([thisYear, ...issued.map(x => +x.date.slice(0, 4)), ...orders.map(o => +o.date.slice(0, 4))])].filter(n => n > 2000 && n < 2100).sort((a, b) => b - a);
    return send(res, 200, { year: y, today, years, months, open, types: Object.values(types).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      invoiceCount: issued.filter(x => +x.date.slice(0, 4) === y).length });
  }
  if (p === '/api/protocols' && m === 'GET') {
    if (!isAdmin) fail(403, 'Nur Admins');
    const list = Object.entries(db.protocols || {}).map(([id, pr]) => ({ id, date: pr.event?.date || '', type: pr.event?.type || '', customer: pr.event?.customer || '',
      customerName: pr.customerName, signedAt: pr.signedAt, noDamage: !!pr.noDamage, complete: !!pr.complete, deleted: !db.events[id] }));
    list.sort((a, b) => (b.date + b.signedAt).localeCompare(a.date + a.signedAt));
    return send(res, 200, { protocols: list });
  }
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/protocol$/))) {
    if (!db.protocols || typeof db.protocols !== 'object') db.protocols = {};
    const eid = r[1], ev = db.events[eid];
    const file = path.join(PROTO_DIR, eid + '.jpg');
    // Termin gelöscht: das Protokoll bleibt erhalten und für Admins abrufbar
    if (!ev && m === 'GET' && isAdmin && db.protocols[eid]) {
      let signature = ''; try { signature = 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64'); } catch {}
      return send(res, 200, { protocol: { ...db.protocols[eid], signature } });
    }
    if (!ev || !canSee(ev, me)) fail(404, 'Termin nicht gefunden');
    if (m === 'GET') {
      const pr = db.protocols[ev.id];
      if (!pr) return send(res, 200, { protocol: null });
      let signature = '';
      try { signature = 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64'); } catch {}
      return send(res, 200, { protocol: { ...pr, signature } });
    }
    if (m === 'POST') {
      if (db.protocols[ev.id]) fail(409, 'Für diesen Termin gibt es schon ein unterschriebenes Protokoll.');
      const b = await readJson(req, 600 * 1024);
      if (db.protocols[ev.id]) fail(409, 'Für diesen Termin gibt es schon ein unterschriebenes Protokoll.'); // zwei Handys gleichzeitig
      const str = (v, max) => v == null ? '' : typeof v === 'string' ? v.trim().slice(0, max) : fail(400, 'Ungültige Angaben');
      const customerName = str(b.customerName, 120);
      if (!customerName) fail(400, 'Bitte den Namen der Person eintragen, die unterschreibt.');
      const sig = typeof b.signature === 'string' && b.signature.startsWith('data:image/jpeg;base64,') ? Buffer.from(b.signature.slice(23), 'base64') : null;
      if (!sig || sig.length < 500 || sig.length > 400 * 1024 || sig[0] !== 0xff || sig[1] !== 0xd8) fail(400, 'Bitte unterschreiben lassen.');
      const pr = {
        complete: b.complete === true, noDamage: b.noDamage === true, damages: str(b.damages, 2000), remarks: str(b.remarks, 2000), customerName,
        signedAt: now(), by: me.name, team: Array.isArray(ev.people) ? ev.people.slice(0, 20) : [],
        event: { type: ev.type, date: ev.date, start: ev.start, end: ev.end, customer: ev.customer || '', address: ev.address || '', fromAddress: ev.fromAddress || '', toAddress: ev.toAddress || '' },
        company: pick(companyNow(ev), ['name', 'street', 'city', 'phone', 'email', 'web', 'color', 'firm']),
      };
      // Arbeitszeit von–bis und Anzahl Mitarbeiter, vom Team eingetragen und vom Kunden mit unterschrieben
      const hm = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '';
      pr.workFrom = hm(b.workFrom); pr.workTo = hm(b.workTo);
      pr.workers = Number.isInteger(b.workers) && b.workers >= 1 && b.workers <= 99 ? b.workers : 0;
      if (!pr.workFrom || !pr.workTo) fail(400, 'Bitte die Arbeitszeit (von, bis) eintragen.');
      if (pr.workTo <= pr.workFrom) fail(400, 'Das Ende der Arbeitszeit muss nach dem Beginn liegen.');
      if (!pr.workers) fail(400, 'Bitte die Anzahl der Mitarbeiter vor Ort eintragen.');
      if (pr.noDamage) pr.damages = ''; // kein Widerspruch im Protokoll
      if (!pr.noDamage && !pr.damages) fail(400, 'Bitte die Schäden beschreiben oder „Keine Schäden“ ankreuzen.');
      if (!pr.complete && !pr.remarks) fail(400, 'Bitte in den Anmerkungen eintragen, welche Arbeiten noch offen sind.');
      fs.writeFileSync(file + '.tmp', sig); fs.renameSync(file + '.tmp', file);
      db.protocols[ev.id] = pr; saveNow();
      return send(res, 201, { protocol: { ...pr, signature: b.signature } });
    }
    if (m === 'DELETE') {
      if (!isAdmin) fail(403, 'Nur Admins können ein Protokoll löschen.');
      delete db.protocols[ev.id]; fs.rmSync(file, { force: true }); save();
      return send(res, 200, {});
    }
  }
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/times$/))) {
    if (!db.times || typeof db.times !== 'object') db.times = {};
    const eid = r[1], ev = db.events[eid];
    // gelöschter Termin: Admins können vorhandene Zeiten noch ändern oder löschen
    if (ev ? !canSee(ev, me) : !(isAdmin && db.times[eid])) fail(404, 'Termin nicht gefunden');
    if (m === 'GET') return send(res, 200, { times: db.times[eid] || {} });
    if (m === 'PUT') {
      const b = await readJson(req);
      const person = typeof b.person === 'string' ? b.person : '';
      if (['__proto__', 'constructor', 'prototype'].includes(person)) fail(400, 'Diese Person ist bei dem Termin nicht eingeteilt.');
      const team = ev ? (Array.isArray(ev.people) && ev.people.length ? ev.people : [ev.person]) : [];
      const had = db.times[eid] && Object.hasOwn(db.times[eid], person) ? db.times[eid][person] : undefined;
      if (!team.includes(person) && !(isAdmin && had)) fail(400, 'Diese Person ist bei dem Termin nicht eingeteilt.');
      if (!isAdmin && nameKey(person) !== nameKey(me.name)) fail(403, 'Du kannst nur deine eigenen Zeiten eintragen.');
      if (b.onlyNew === true && had) fail(409, 'Es ist schon ein Beginn eingetragen. Bitte die Seite neu laden.');
      const hm = v => v === '' || v == null ? '' : typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fail(400, 'Bitte die Uhrzeit als hh:mm eintragen.');
      const start = hm(b.start), end = hm(b.end);
      const pause = b.pause == null || b.pause === '' ? 0 : Number.isInteger(b.pause) && b.pause >= 0 && b.pause <= 600 ? b.pause : fail(400, 'Pause bitte in ganzen Minuten (0 bis 600).');
      const all = db.times[eid] ||= {};
      if (!start && !end) { delete all[person]; if (!Object.keys(all).length) delete db.times[eid]; save(); return send(res, 200, { times: db.times[eid] || {} }); }
      if (!start) fail(400, 'Bitte den Beginn eintragen.');
      if (end) {
        const mins = t => +t.slice(0, 2) * 60 + +t.slice(3);
        if (mins(end) <= mins(start)) fail(400, 'Das Ende muss nach dem Beginn liegen.');
        if (pause >= mins(end) - mins(start)) fail(400, 'Die Pause ist länger als die Arbeitszeit.');
      }
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
      const snap = ev ? { date: ev.date, type: ev.type, customer: ev.customer || '' } : { date: had.date, type: had.type, customer: had.customer };
      all[person] = { start, end, pause, note, ...snap, by: me.name, updated: now() };
      save();
      return send(res, 200, { times: all });
    }
  }
  if (p === '/api/times' && m === 'GET') {
    const month = url.searchParams.get('month') || '';
    if (!/^\d{4}-\d{2}$/.test(month)) fail(400, 'Monat fehlt');
    const out = [];
    for (const [eventId, per] of Object.entries(db.times || {})) for (const [person, t] of Object.entries(per)) {
      if (!t.date?.startsWith(month)) continue;
      if (!isAdmin && nameKey(person) !== nameKey(me.name)) continue;
      out.push({ eventId, person, ...t, deleted: !db.events[eventId] });
    }
    return send(res, 200, { times: out.sort((a, b) => a.person.localeCompare(b.person) || a.date.localeCompare(b.date) || a.start.localeCompare(b.start)) });
  }
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})$/))) {
    const id = r[1];
    if (db.events[id] && !canSee(db.events[id], me)) fail(404, 'Termin nicht gefunden');
    if (m === 'PUT') {
      const ev = cleanEvent(id, await readJson(req), me, db.events[id]);
      // Reserviert/Fix dürfen nur Admins setzen bzw. bestätigen
      if (!isAdmin) ev.status = db.events[id]?.status || '';
      if (!isAdmin) {
        // Mitarbeiter: Verweise (Besichtigung, erster Tag) nur auf Termine, die sie selbst sehen, sonst kämen sie über den Verweis an fremde Fotos
        for (const k of ['fromVisit', 'series']) {
          const v = ev[k], old = db.events[id]?.[k];
          if (v && v !== old && v !== id && !(Object.hasOwn(db.events, v) && canSee(db.events[v], me))) { if (old) ev[k] = old; else delete ev[k]; }
        }
        // neue id, an der noch Protokoll, Zeiten oder Rechnungen eines gelöschten Termins hängen
        if (!db.events[id] && (db.protocols?.[id] || db.times?.[id] || Object.values(db.invoices).some(x => x.eventId === id))) fail(409, 'Diese Termin-Nummer ist schon vergeben. Bitte neu laden.');
      }
      if (!canSee(ev, me)) fail(403, 'Du kannst nur Termine speichern, bei denen du selbst eingeteilt bist.');
      const before = db.events[id] ? { ...db.events[id] } : null;
      setEventFirm(ev, db.events[id], isAdmin);
      linkCustomer(ev, db.events[id]);
      for (const t of Object.values(db.times?.[id] || {})) Object.assign(t, { date: ev.date, type: ev.type, customer: ev.customer || '' });
      db.events[id] = ev; save();
      pushEventChange(before, ev, me);
      return send(res, 200, { event: ev });
    }
    if (m === 'DELETE') {
      if (!isAdmin) fail(403, 'Termine löschen dürfen nur Admins.');
      const ev0 = db.events[id];
      delete db.events[id];
      if (ev0) pushEventChange(ev0, null, me);
      for (const ph of Object.values(db.photos)) if (ph.eventId === id) removePhoto(ph.id);
      for (const f of Object.values(db.files)) if (f.eventId === id) removeFile(f.id);
      for (const v of Object.values(db.videos)) if (v.eventId === id) removeVideo(v.id);
      delete db.calcs[id]; delete db.offers[id];
      // Reservierter Folgetermin gelöscht und kein anderer da: Fotos und Videos der Besichtigung löschen
      const visit = db.events[ev0?.fromVisit];
      if (db.retention.live && isOrder(ev0?.type) && visit && visit.type === 'besichtigung' && !followUps(visit.id).length) {
        const n = deleteMediaOf(visit.id); console.log(`Folgetermin gelöscht: ${n.photos} Fotos und ${n.videos} Videos der Besichtigung gelöscht`);
      }
      save();
      return send(res, 200, {});
    }
  }
  if (p === '/api/import' && m === 'POST') {
    const b = await readJson(req, 5 * 1024 * 1024);
    let added = 0;
    for (const ev of Array.isArray(b.events) ? b.events : []) {
      const id = String(ev?.id || '');
      if (!/^[\w-]{1,80}$/.test(id) || db.events[id]) continue;
      try { const c = cleanEvent(id, ev, me, null); if (!isAdmin) { c.status = ''; delete c.fromVisit; delete c.series; } if (canSee(c, me)) { linkCustomer(c, null); db.events[id] = c; added++; } } catch {}
    }
    save();
    return send(res, 200, { added });
  }

  /* Fotos */
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/photos$/))) {
    const eventId = r[1];
    if (!canUseData(eventId, me)) fail(404, 'Termin nicht gefunden');
    if (m === 'GET') return send(res, 200, { photos: Object.values(db.photos).filter(x => x.eventId === eventId).sort((a, b) => a.created - b.created).map(x => db.retention.live ? { ...x, deleteAt: deleteAt(x, 'photo') } : x) });
    if (m === 'POST') {
      const buf = await readBody(req, 8 * 1024 * 1024);
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) fail(400, 'Nur JPEG-Fotos');
      const id = newId();
      fs.writeFileSync(path.join(PHOTO_DIR, id + '.jpg'), buf);
      db.photos[id] = { id, eventId, created: now(), by: me.name, byId: me.id, size: buf.length };
      if (db.events[eventId]) db.events[eventId].photos = Object.values(db.photos).filter(x => x.eventId === eventId).length;
      save();
      return send(res, 200, { photo: db.photos[id] });
    }
  }
  if ((r = p.match(/^\/api\/photos\/([\w-]+)$/))) {
    const ph = db.photos[r[1]]; if (!ph || !canUseData(ph.eventId, me)) fail(404, 'Foto nicht gefunden');
    if (m === 'GET') return send(res, 200, fs.readFileSync(path.join(PHOTO_DIR, ph.id + '.jpg')), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' });
    if (m === 'DELETE') {
      removePhoto(ph.id);
      if (db.events[ph.eventId]) db.events[ph.eventId].photos = Object.values(db.photos).filter(x => x.eventId === ph.eventId).length;
      save(); return send(res, 200, {});
    }
  }

  /* Automatisches Löschen von Fotos und Videos (Speicherplatz und Datenschutz) */
  if (p === '/api/retention') {
    if (!isAdmin) fail(403, 'Nur für Admins');
    if (m === 'PUT') { const b = await readJson(req); db.retention.live = !!b.live; db.retention.switchedBy = me.name; db.retention.switched = now(); save(); if (db.retention.live) retentionRun(); }
    const plan = retentionPlan();
    return send(res, 200, { live: !!db.retention.live, lastRun: db.retention.lastRun || null, due: { photos: plan.photos.length, videos: plan.videos.length } });
  }
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/no-order$/)) && m === 'POST') {
    // Besichtigung ohne Auftrag: Fotos und Videos sofort löschen (nach Rückfrage in der App)
    if (!isAdmin) fail(403, 'Nur für Admins');
    const ev = db.events[r[1]]; if (!ev || ev.type !== 'besichtigung') fail(404, 'Besichtigung nicht gefunden');
    if (followUps(ev.id).length) fail(409, 'Zu dieser Besichtigung gibt es schon einen Folgetermin');
    const n = deleteMediaOf(ev.id); ev.noOrder = now(); save();
    console.log(`Kein Auftrag: ${n.photos} Fotos und ${n.videos} Videos einer Besichtigung gelöscht`);
    return send(res, 200, { deleted: n });
  }

  /* Videos: werden in Stücken hochgeladen (geht auch über langsame Verbindungen und Proxys) */
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/videos$/))) {
    const eventId = r[1];
    if (!canUseData(eventId, me)) fail(404, 'Termin nicht gefunden');
    if (m === 'GET') return send(res, 200, { videos: videosOf(eventId).map(x => db.retention.live ? { ...x, deleteAt: deleteAt(x, 'video') } : x) });
    if (m === 'POST') { // Hochladen beginnen
      cleanupVideoUploads();
      const b = await readJson(req);
      const size = Math.floor(Number(b.size) || 0);
      if (size < 100) fail(400, 'Leeres Video');
      if (size > VIDEO_MAX) fail(413, `Das Video ist zu groß (höchstens ${Math.round(VIDEO_MAX / 1048576)} MB)`);
      try { const st = fs.statfsSync(VIDEO_DIR); if (st.bavail * st.bsize < size + 2 * 1024 ** 3) fail(507, 'Am Server ist nicht genug Platz frei'); } catch (e) { if (e.status) throw e; }
      const ext = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp' }[b.type] || 'mp4';
      const id = newId();
      fs.writeFileSync(path.join(VIDEO_DIR, id + '.part'), Buffer.alloc(0));
      db.videos[id] = { id, eventId, created: now(), by: me.name, byId: me.id, size, ext, received: 0, done: false };
      save();
      return send(res, 200, { video: db.videos[id], chunk: VIDEO_CHUNK });
    }
  }
  if ((r = p.match(/^\/api\/videos\/([\w-]+)(\/chunk|\/finish|\/status)?$/))) {
    const v = db.videos[r[1]]; if (!v || !canUseData(v.eventId, me)) fail(404, 'Video nicht gefunden');
    const part = path.join(VIDEO_DIR, v.id + '.part');
    if (r[2]) { // nur der eigene, noch offene Upload
      if (v.done || v.byId !== me.id) fail(409, 'Upload ist schon abgeschlossen');
      if (r[2] === '/status' && m === 'GET') return send(res, 200, { received: v.received });
      if (r[2] === '/chunk' && m === 'PUT') {
        const offset = Number(url.searchParams.get('offset'));
        if (offset !== v.received) return send(res, 409, { error: 'Falsche Stelle', received: v.received });
        const buf = await readBody(req, VIDEO_CHUNK + 1024);
        // Während des Empfangs kann ein wiederholter Versuch schon angekommen sein: dann nicht doppelt anhängen
        if (!db.videos[v.id] || v.done || offset !== v.received) return send(res, 409, { error: 'Falsche Stelle', received: v.received });
        if (v.received + buf.length > v.size) fail(400, 'Mehr Daten als angekündigt');
        fs.appendFileSync(part, buf);
        v.received += buf.length; v.touched = now(); save();
        return send(res, 200, { received: v.received });
      }
      if (r[2] === '/finish' && m === 'POST') {
        if (v.received !== v.size) fail(400, 'Das Video ist noch nicht vollständig');
        const fd = fs.openSync(part, 'r'); const head = Buffer.alloc(12); fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
        const box = head.subarray(4, 8).toString('latin1');
        const ok = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(box) || head.readUInt32BE(0) === 0x1a45dfa3;
        if (!ok) { removeVideo(v.id); save(); fail(400, 'Das ist kein Video'); }
        fs.renameSync(part, path.join(VIDEO_DIR, v.id + '.' + v.ext));
        v.done = true; delete v.received; delete v.touched;
        countVideos(v.eventId); save();
        return send(res, 200, { video: v });
      }
    }
    if (!r[2] && m === 'GET') {
      if (!v.done) fail(404, 'Video nicht gefunden');
      const file = path.join(VIDEO_DIR, v.id + '.' + v.ext), total = fs.statSync(file).size;
      // MOV vom iPhone als MP4 melden, dann spielt es auch Chrome ab
      const type = v.ext === 'webm' ? 'video/webm' : v.ext === '3gp' ? 'video/3gpp' : 'video/mp4';
      const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range && (range[1] || range[2])) { // Teilstücke für das Abspielen (Safari braucht das)
        let start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
        let end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
        if (start >= total || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
        res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 });
        return stream.pipeline(fs.createReadStream(file, { start, end }), res, () => {});
      }
      res.writeHead(200, { ...head, 'Content-Length': total });
      return stream.pipeline(fs.createReadStream(file), res, () => {});
    }
    if (!r[2] && m === 'DELETE') {
      if (!v.done && v.byId !== me.id && me.role !== 'admin') fail(403, 'Nicht erlaubt');
      removeVideo(v.id); countVideos(v.eventId); save(); return send(res, 200, {});
    }
  }

  /* Kalkulation: nur Admins, Mitarbeiter bekommen sie nie zu sehen */
  if (p === '/api/calc-rates' || /^\/api\/events\/[\w-]{1,80}\/calc$/.test(p)) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    if (p === '/api/calc-rates') {
      if (m === 'GET') return send(res, 200, { rates: db.calcRates });
      if (m === 'PUT') { db.calcRates = cleanCalc(await readJson(req)); save(); return send(res, 200, { rates: db.calcRates }); }
    } else {
      const eventId = p.split('/')[3];
      if (m === 'GET') return send(res, 200, { calc: db.calcs[eventId] || null });
      if (m === 'PUT') { db.calcs[eventId] = { ...cleanCalc(await readJson(req)), updated: now(), updatedBy: me.name }; save(); return send(res, 200, { calc: db.calcs[eventId] }); }
      if (m === 'DELETE') { delete db.calcs[eventId]; save(); return send(res, 200, {}); }
    }
  }

  /* Partnerfirmen: nur Admins */
  if (p === '/api/partner-days' || p === '/api/partners' || p.startsWith('/api/partners/') || p.startsWith('/api/partner-requests/')) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const list = () => Object.values(db.partners).sort((a, b) => a.created - b.created);
    if (p === '/api/partner-days' && m === 'GET') return send(res, 200, { requests: Object.keys(db.partnerRequests).length, partners: list().filter(hasFeed).map(({ id, name, color }) => ({ id, name, color })),
      days: list().flatMap(x => hasFeed(x) ? (x.days || []).map(d => ({ ...d, partner: x.id })) : []) });
    // Zugangsschlüssel verknüpfter Firmen bleiben am Server
    const view = ({ days, peer, ...x }) => ({ ...x, ...(peer ? { token: '', peer: { state: peer.state, code: peer.code || '' } } : { link: `/api/partner-feed/${FIRM_ID ? FIRM_ID + '/' : ''}${x.token}.ics` }), count: (days || []).filter(d => d.date >= viennaDay()).length });
    if (p === '/api/partners' && m === 'GET') return send(res, 200, { partners: list().map(view), requests: Object.values(db.partnerRequests).sort((a, b) => a.created - b.created).map(({ from, name, code, created }) => ({ from, name, code, created })) });
    const rq = p.match(/^\/api\/partner-requests\/(t[0-9a-f]{12})$/);
    if (rq) {
      const q = Object.hasOwn(db.partnerRequests, rq[1]) ? db.partnerRequests[rq[1]] : null; if (!q) fail(404, 'Diese Anfrage gibt es nicht mehr.');
      if (m === 'DELETE') { delete db.partnerRequests[q.from]; saveNow(); hub.ask('link-end', { to: q.from, data: { token: q.token } }).catch(() => {}); return send(res, 200, {}); }
      if (m !== 'POST') fail(404, 'nicht gefunden');
      const b = await readJson(req);
      // eigene offene Anfrage an dieselbe Firma oder eine beendete Verknüpfung wird durch die neue ersetzt
      const old = list().filter(x => x.peer && (x.peer.id === q.from || x.peer.code === q.code)), c = partnerPatch({ ...b, feedUrl: '' }, null, old);
      const x = { id: newId(), token: crypto.randomBytes(24).toString('hex'), level: 'type', showTitle: false, created: now(), days: [], ...c, peer: { id: q.from, code: q.code, token: q.token, state: 'active' } };
      await hub.ask('link-accept', { to: q.from, data: { token: q.token, peerToken: x.token } });
      for (const o of old) delete db.partners[o.id];
      db.partners[x.id] = x; delete db.partnerRequests[q.from]; saveNow();
      await partnerRefresh(x);
      return send(res, 200, { partner: view(x) });
    }
    if (p === '/api/partners' && m === 'POST') {
      const b = await readJson(req);
      if (list().length >= 50) fail(400, 'Mehr als 50 Partner sind nicht möglich.');
      const x = { id: newId(), token: crypto.randomBytes(24).toString('hex'), level: 'type', feedUrl: '', showTitle: false, created: now(), days: [], ...partnerPatch(b, null) };
      const code = FIRM_ID ? String(b.peerCode || '').trim().toLowerCase().slice(0, 60) : '';
      if (code) {
        if (list().some(o => o.peer?.code === code && o.peer.state !== 'ended')) fail(409, 'Mit dieser Firma gibt es schon eine Verknüpfung oder offene Anfrage.');
        Object.assign(x, { feedUrl: '', showTitle: false, peer: { id: '', code, token: '', state: 'sent' } });
        await hub.ask('link-request', { to: code, data: { token: x.token } });
      }
      db.partners[x.id] = x; saveNow();
      if (x.feedUrl) await partnerRefresh(x);
      return send(res, 200, { partner: view(x) });
    }
    const pr = p.match(/^\/api\/partners\/([\w-]{1,80})(\/refresh|\/new-link)?$/), x = pr && Object.hasOwn(db.partners, pr[1]) ? db.partners[pr[1]] : null;
    if (!x) fail(404, 'Partner nicht gefunden');
    if (!pr[2] && m === 'PATCH') {
      const c = partnerPatch(await readJson(req), x);
      if (x.peer) { delete c.feedUrl; delete c.showTitle; }
      const refetch = ('feedUrl' in c && c.feedUrl !== x.feedUrl) || ('showTitle' in c && c.showTitle !== x.showTitle);
      Object.assign(x, c);
      if (refetch) { x.days = []; x.error = ''; x.fetched = null; }
      saveNow();
      if (refetch && x.feedUrl) await partnerRefresh(x);
      return send(res, 200, { partner: view(x) });
    }
    if (!pr[2] && m === 'DELETE') {
      delete db.partners[x.id]; saveNow();
      if (x.peer?.state === 'active') hub.ask('link-end', { to: x.peer.id, data: { token: x.peer.token } }).catch(() => {});
      if (x.peer?.state === 'sent') hub.ask('link-cancel', { to: x.peer.code, data: { token: x.token } }).catch(() => {});
      return send(res, 200, {});
    }
    if (pr[2] === '/refresh' && m === 'POST') { if (hasFeed(x)) await partnerRefresh(x); return send(res, 200, { partner: view(x) }); }
    if (pr[2] === '/new-link' && m === 'POST' && !x.peer) { x.token = crypto.randomBytes(24).toString('hex'); x.seen = null; saveNow(); return send(res, 200, { partner: view(x) }); }
  }

  /* Angebote und Firmendaten: nur Admins */
  if (p === '/api/firms' || p.startsWith('/api/firms/')) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const view = f => ({ id: f.id, logo: f.logo ? f.logo.v : null, company: f.company });
    const clean = (b, old) => {
      const c = cleanTexts(b, COMPANY_KEYS);
      c.name = String(c.name || '').trim(); c.short = String(c.short || '').trim().slice(0, 4);
      if (!c.name) fail(400, 'Bitte den Firmennamen eintragen.');
      if (c.color && !/^#[0-9a-f]{6}$/i.test(c.color)) fail(400, 'Bitte eine Farbe wählen.');
      if (firmList().some(f => f !== old && nameKey(f.company.name) === nameKey(c.name))) fail(409, 'Diese Firma gibt es schon.');
      return c;
    };
    if (p === '/api/firms' && m === 'GET') return send(res, 200, { firms: firmList().map(view) });
    if (p === '/api/firms' && m === 'POST') {
      const c = clean(await readJson(req), null);
      if (firmList().length >= MAX_FIRMS) fail(400, `Mehr als ${MAX_FIRMS} Firmen sind nicht möglich.`);
      const id = 'f' + (++db.firms.seq);
      db.firms.items[id] = { id, company: c, logo: null, invoiceCfg: {}, offerSeq: {}, created: now() }; saveNow();
      return send(res, 201, { firm: view(db.firms.items[id]) });
    }
    r = p.match(/^\/api\/firms\/(f\d{1,6})(\/logo)?$/);
    const f = r && hasFirm(r[1]) ? db.firms.items[r[1]] : null; if (!f) fail(404, 'Firma nicht gefunden');
    if (!r[2] && m === 'PUT') { f.company = clean(await readJson(req), f); saveNow(); return send(res, 200, { firm: view(f) }); }
    if (!r[2] && m === 'DELETE') {
      if (firmList().length < 2) fail(400, 'Eine Firma muss bleiben.');
      const n = Object.values(db.events).filter(e => firmOf(e) === f).length, docs = Object.values(db.invoices).some(x => firmOf(x) === f);
      if (docs) fail(409, 'Zu dieser Firma gibt es Rechnungen. Sie kann deshalb nicht gelöscht werden.');
      if (n) fail(409, `Zu dieser Firma ${n === 1 ? 'gibt es noch einen Termin' : `gibt es noch ${n} Termine`}. Bitte zuerst der anderen Firma zuordnen oder löschen.`);
      if (Object.values(db.partners).some(x => x.firm === f.id)) fail(409, 'Diese Firma ist noch bei einem Partner eingetragen. Bitte dort zuerst ändern.');
      // Rechnungen und Termine ohne Angabe gehören zur ersten Firma: Zuordnung festschreiben, bevor sich die erste ändert
      const first = firmList()[0]; for (const x of [...Object.values(db.events), ...Object.values(db.invoices)]) if (!hasFirm(x.firm)) x.firm = first.id;
      delete db.firms.items[f.id]; fs.rmSync(logoFile(f.id), { force: true }); saveNow();
      return send(res, 200, {});
    }
    if (r[2] && m === 'DELETE') { f.logo = null; fs.rmSync(logoFile(f.id), { force: true }); save(); return send(res, 200, { firm: view(f) }); }
    if (r[2] && m === 'PUT') {
      const b = await readBody(req, 2 * 1024 * 1024), type = imageType(b);
      if (!type) fail(400, 'Das Logo muss ein PNG- oder JPG-Bild sein.');
      fs.writeFileSync(logoFile(f.id) + '.tmp', b); fs.renameSync(logoFile(f.id) + '.tmp', logoFile(f.id));
      f.logo = { type, v: now() }; save();
      return send(res, 200, { firm: view(f) });
    }
    fail(404, 'nicht gefunden');
  }
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/offer$/))) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    const eventId = r[1];
    if (m === 'GET') return send(res, 200, { offer: db.offers[eventId] || null });
    if (m === 'PUT') {
      // Ein Angebot der Besichtigung bzw. des ersten Tags wird nur dort geändert
      const ev = db.events[eventId];
      if (ev && !db.offers[eventId] && [ev.fromVisit, ev.series !== eventId ? ev.series : null].some(pid => pid && db.offers[pid])) fail(409, 'Das Angebot wurde in der Besichtigung erstellt und kann nur dort geändert werden');
      const old = db.offers[eventId];
      const b = await readJson(req);
      const o = { ...cleanTexts(b, OFFER_KEYS), ...cleanCalc(pick(b, ['net', 'calcNet', 'validDays', 'showItems', 'pauschal'])) };
      if (!String(o.customer || '').trim()) fail(400, 'Bitte den Namen des Kunden eintragen.');
      if (!addrOk(o.addressLines)) fail(400, ADDR_MSG);
      o.items = Array.isArray(b.items) ? b.items.slice(0, 40).map(x => ({ text: String(x?.text || '').slice(0, 300), price: Number.isFinite(Number(x?.price)) ? Math.round(Number(x.price) * 100) / 100 : 0 })) : [];
      if (old?.no) o.no = old.no;
      else { // fortlaufende Nummer pro Jahr, z. B. 2026-0007
        const y = +viennaDay().slice(0, 4); // Jahreswechsel nach Wiener Zeit, nicht nach der Server-Uhr
        const seq = firmOf(ev).offerSeq;
        seq[y] = (seq[y] || 0) + 1;
        o.no = `${y}-${String(seq[y]).padStart(4, '0')}`;
      }
      o.created = old?.created || now(); o.updated = now(); o.by = me.name;
      db.offers[eventId] = o; save();
      return send(res, 200, { offer: o });
    }
    if (m === 'DELETE') { delete db.offers[eventId]; save(); return send(res, 200, {}); }
  }

  /* Rechnungen: nur Admins. Entwurf → Ausstellen (Nummer, eingefroren) → bezahlt / Storno.
     Ausgestellte Rechnungen werden nie geändert oder gelöscht, auch nicht mit dem Termin. */
  /* Terminarten: alle lesen, nur Admins ändern. Eingebaute Arten werden nur überlagert (Name, Farbe, Reihenfolge,
     gelöscht, Felder), eigene Arten bekommen eine feste id, die nie wieder vergeben wird. Löschen ist nur ein Kennzeichen. */
  /* Benachrichtigungen aufs Handy (Web Push). Abo je Gerät, nur nach Tippen auf „erlauben“. */
  if (p.startsWith('/api/push/')) {
    const P = pushStore();
    if (p === '/api/push/key' && m === 'GET') return send(res, 200, { key: vapid().publicB64 });
    if (p === '/api/push/subscribe' && m === 'POST') {
      const b = await readJson(req);
      const sub = cleanSub(b.subscription);
      for (const [k, x] of Object.entries(P.subs)) if (x.endpoint === sub.endpoint) delete P.subs[k];
      if (Object.values(P.subs).filter(x => x.user === me.id).length >= 10) fail(400, 'Höchstens 10 Geräte je Benutzer.');
      P.subs[newId()] = { user: me.id, ...sub, created: now() };
      save();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/unsubscribe' && m === 'POST') {
      const b = await readJson(req);
      for (const [k, x] of Object.entries(P.subs)) if (x.user === me.id && x.endpoint === b.endpoint) delete P.subs[k];
      save(); return send(res, 200, {});
    }
    if (p === '/api/push/status' && m === 'POST') {
      const b = await readJson(req);
      // Gerät jetzt von einer anderen Person angemeldet: Nachrichten der vorigen Person nicht mehr an dieses Gerät
      let drop = false;
      for (const [k, x] of Object.entries(P.subs)) if (x.endpoint === b.endpoint && x.user !== me.id) { delete P.subs[k]; drop = true; }
      if (drop) save();
      return send(res, 200, { active: Object.values(P.subs).some(x => x.user === me.id && x.endpoint === b.endpoint), prefs: pushPrefs(me.id) });
    }
    if (p === '/api/push/prefs' && m === 'PUT') {
      const b = await readJson(req);
      P.prefs[me.id] = {
        remindDay: b.remindDay === true, remindDayTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(b.remindDayTime || '') ? b.remindDayTime : '18:00',
        remindBefore: b.remindBefore === true, remindMinutes: Number.isInteger(b.remindMinutes) ? Math.min(600, Math.max(5, b.remindMinutes)) : 60,
        onlyMine: b.onlyMine !== false,
      };
      save(); return send(res, 200, { prefs: P.prefs[me.id] });
    }
    if (p === '/api/push/test' && m === 'POST') {
      const b = await readJson(req);
      const sub = Object.values(P.subs).find(x => x.user === me.id && x.endpoint === b.endpoint);
      if (!sub) fail(404, 'Dieses Gerät ist nicht angemeldet.');
      const r2 = await pushSend(sub, { title: 'Testnachricht', body: 'Benachrichtigungen funktionieren auf diesem Gerät.', url: './' });
      if (!r2.ok) fail(502, 'Der Push-Dienst hat die Nachricht nicht angenommen (' + r2.status + ').');
      return send(res, 200, { ok: true });
    }
  }
  /* Abwesenheiten (Urlaub, Krankenstand): alle sehen, wer wann fehlt; die Art (z. B. krank) sehen nur Admins und die Person selbst.
     Mitarbeiter tragen nur sich selbst ein, Admins alle. */
  if (p === '/api/absences' || p.startsWith('/api/absences/')) {
    if (!db.absences || typeof db.absences !== 'object') db.absences = {};
    const mine = a => a.person === me.name;
    const view = a => isAdmin || mine(a) ? a : { id: a.id, person: a.person, from: a.from, to: a.to, kind: 'abwesend' };
    if (p === '/api/absences' && m === 'GET') return send(res, 200, { absences: Object.values(db.absences).map(view) });
    if (p === '/api/absences' && m === 'POST') {
      const b = await readJson(req);
      const person = isAdmin ? String(b.person || '').trim() : me.name;
      if (!db.users.some(u => u.name === person)) fail(400, 'Bitte einen Mitarbeiter wählen.');
      // nur echte Kalendertage als Text (kein Array, kein 31. Februar)
      const day = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
      if (!day(b.from) || !day(b.to)) fail(400, 'Bitte Von und Bis eintragen.');
      if (b.to < b.from) fail(400, '„Bis“ darf nicht vor „Von“ liegen.');
      if ((Date.parse(b.to) - Date.parse(b.from)) / 864e5 > 366) fail(400, 'Höchstens ein Jahr auf einmal.');
      const kind = ['urlaub', 'krank', 'sonstiges'].includes(b.kind) ? b.kind : fail(400, 'Bitte die Art wählen.');
      if (b.note != null && typeof b.note !== 'string') fail(400, 'Bemerkung ungültig');
      // gleiche Person, gleiche Art, überlappender Zeitraum: doppelt. Urlaub, der in Krankenstand übergeht, bleibt erlaubt.
      const dup = Object.values(db.absences).find(x => x.person === person && x.kind === kind && x.from <= b.to && x.to >= b.from);
      if (dup) fail(409, `Für ${person} ist in diesem Zeitraum schon ${({ urlaub: 'Urlaub', krank: 'Krankenstand', sonstiges: 'eine Abwesenheit' })[kind]} eingetragen (${atDate(dup.from)} bis ${atDate(dup.to)}).`);
      const a = { id: newId(), person, from: b.from, to: b.to, kind, note: (b.note || '').trim().slice(0, 200), by: me.name, created: now() };
      db.absences[a.id] = a; save();
      return send(res, 201, { absence: a });
    }
    const id = decodeURIComponent(p.slice('/api/absences/'.length));
    if (m === 'DELETE' && Object.hasOwn(db.absences, id)) {
      if (!isAdmin && !mine(db.absences[id])) fail(403, 'Du kannst nur deine eigenen Abwesenheiten löschen.');
      delete db.absences[id]; save();
      return send(res, 200, {});
    }
    fail(404, 'Nicht gefunden');
  }
  /* Kundenkartei: nur Admins */
  if (p === '/api/customers' || p.startsWith('/api/customers/')) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    if (p === '/api/customers' && m === 'GET') {
      const stats = {};
      for (const ev of Object.values(db.events)) if (ev.customerId) {
        const st = stats[ev.customerId] ||= { events: 0, last: '' };
        st.events++; if (ev.date > st.last) st.last = ev.date;
      }
      // Rechnungen über alle je verknüpften Termine, auch wenn der Termin inzwischen gelöscht ist
      const byEvent = {};
      for (const c of Object.values(db.customers)) for (const eid of c.eventIds || []) byEvent[eid] = c.id;
      for (const ev of Object.values(db.events)) if (ev.customerId) byEvent[ev.id] = ev.customerId;
      const invs = {};
      for (const inv of Object.values(db.invoices)) {
        const cid = byEvent[inv.eventId]; if (!cid || !inv.no) continue;
        (invs[cid] ||= []).push({ id: inv.id, no: inv.no, grossC: inv.grossC, status: inv.status, paidAt: inv.paidAt || null, cancelled: !!inv.cancelledBy, kind: inv.kind });
      }
      return send(res, 200, { customers: Object.values(db.customers).map(c => ({ ...c, ...(stats[c.id] || { events: 0, last: '' }), invoices: invs[c.id] || [] })) });
    }
    const id = decodeURIComponent(p.slice('/api/customers/'.length));
    if (!Object.hasOwn(db.customers, id)) fail(404, 'Kunde nicht gefunden');
    const c = db.customers[id];
    if (m === 'PUT') {
      const b = await readJson(req);
      for (const k of ['name', 'phone', 'email', 'note']) if (b[k] != null && typeof b[k] !== 'string') fail(400, 'Ungültige Angaben');
      if (b.addresses != null && !(Array.isArray(b.addresses) && b.addresses.every(a => typeof a === 'string'))) fail(400, 'Ungültige Adressen');
      const name = (b.name ?? c.name).replace(/\s+/g, ' ').trim();
      if (!name) fail(400, 'Bitte einen Namen eintragen.');
      // früheren Namen merken, damit alte und neue Termine mit dem alten Namen bei dieser Karte bleiben
      if (normName(name) !== normName(c.name)) c.aliases = [...new Set([...(c.aliases || []), c.name])].slice(-10);
      c.name = name.slice(0, 200);
      for (const k of ['phone', 'email', 'note']) if (k in b) c[k] = (b[k] || '').trim().slice(0, k === 'note' ? 1000 : 120);
      if (Array.isArray(b.addresses)) c.addresses = b.addresses.map(a => a.trim().slice(0, 300)).filter(Boolean).slice(0, 20);
      c.manual = true;
      c.updated = now(); save();
      return send(res, 200, { customer: c });
    }
    if (m === 'DELETE') {
      delete db.customers[id];
      for (const ev of Object.values(db.events)) if (ev.customerId === id) delete ev.customerId;
      save();
      return send(res, 200, {});
    }
  }
  if (p === '/api/types' || p.startsWith('/api/types/')) {
    const cfg = typesCfg();
    const out = () => ({ items: cfg.items, counts: isAdmin ? typeCounts() : undefined });
    if (p === '/api/types' && m === 'GET') return send(res, 200, out());
    if (!isAdmin) fail(403, 'Nur für Admins');
    if (p === '/api/types' && m === 'POST') {
      if (Object.values(cfg.items).filter(x => x.custom).length >= 50) fail(400, 'Es sind schon 50 eigene Terminarten angelegt.');
      const b = await readJson(req);
      const patch = typePatch('', b, true);
      const id = 'c' + (++cfg.seq);
      const orders = Object.keys(BUILTIN_TYPES).map((k, i) => ownItem(cfg, k)?.order ?? i * 10).concat(Object.values(cfg.items).map(x => x.order || 0));
      const item = { custom: true, ...patch, order: Math.max(0, ...orders) + 10 };
      if (!item.invoiceName) delete item.invoiceName;
      cfg.items[id] = item; save();
      return send(res, 201, { id, ...out() });
    }
    // alle Vorschläge auf einmal löschen; sie bleiben wiederherstellbar
    if (p === '/api/types/delete-suggested' && m === 'POST') {
      for (const k of Object.keys(BUILTIN_TYPES)) cfg.items[k] = { ...(ownItem(cfg, k) || {}), deleted: true };
      save(); return send(res, 200, out());
    }
    const id = decodeURIComponent(p.slice('/api/types/'.length));
    if (m === 'PUT' && /^[\w-]{1,40}$/.test(id)) {
      if (!isBuiltin(id) && !ownItem(cfg, id)?.custom) fail(404, 'Terminart nicht gefunden');
      const patch = typePatch(id, await readJson(req), false);
      const next = { ...(ownItem(cfg, id) || {}), ...patch };
      // eingebaute Art: Name nur speichern, wenn er wirklich vom eingebauten abweicht
      if (isBuiltin(id) && next.name === BUILTIN_TYPES[id]) delete next.name;
      if (!next.invoiceName) delete next.invoiceName;
      if (!next.deleted) {
        const name = (next.name || (isBuiltin(id) ? BUILTIN_TYPES[id] : '')).toLowerCase();
        const nameOf = k => ownItem(cfg, k)?.name || (isBuiltin(k) ? BUILTIN_TYPES[k] : '');
        const clash = [...Object.keys(BUILTIN_TYPES), ...Object.keys(cfg.items)].filter((k, i, a) => a.indexOf(k) === i)
          .some(k => k !== id && (isBuiltin(k) || ownItem(cfg, k)?.custom) && !ownItem(cfg, k)?.deleted && nameOf(k).toLowerCase() === name);
        if (clash) fail(400, patch.deleted === false && ownItem(cfg, id)?.deleted
          ? `Es gibt schon eine aktive Terminart „${next.name || BUILTIN_TYPES[id]}“. Bitte diese zuerst umbenennen, dann kannst du diese hier wiederherstellen.`
          : 'Es gibt schon eine Terminart mit diesem Namen.');
      }
      cfg.items[id] = next; save();
      return send(res, 200, out());
    }
  }
  if (p === '/api/invoices' || p === '/api/invoice-settings' || p.startsWith('/api/invoices/') || /^\/api\/events\/[\w-]{1,80}\/invoices$/.test(p)) {
    if (!isAdmin) fail(403, 'Nur für Admins');
    if (p === '/api/invoice-settings') {
      const f = firmOf({ firm: url.searchParams.get('firm') }), ofFirm = Object.values(db.invoices).filter(x => firmOf(x) === f);
      const cfgOut = () => ({ next: nextInvoiceNo(f, false), used: ofFirm.filter(x => x.no).length });
      if (m === 'GET') return send(res, 200, cfgOut());
      if (m === 'PUT') {
        // nächste Rechnungsnummer
        const b = await readJson(req);
        if (b.next !== undefined) {
          const next = String(b.next || '').trim();
          if (!/^[A-Za-z0-9 ./_-]{0,24}\d{1,8}$/.test(next)) fail(400, 'Die Nummer muss mit einer Zahl enden, z. B. 2026-0042');
          if (ofFirm.some(x => x.no === next)) fail(409, `Die Nummer ${next} wurde schon verwendet`);
          f.invoiceCfg.next = next;
        }
        save();
        return send(res, 200, cfgOut());
      }
    }
    if (p === '/api/invoices' && m === 'GET') return send(res, 200, { invoices: Object.values(db.invoices).sort((a, b) => b.created - a.created) });
    if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/invoices$/))) {
      const eventId = r[1], ev = db.events[eventId];
      if (m === 'GET') return send(res, 200, { invoices: Object.values(db.invoices).filter(x => x.eventId === eventId).sort((a, b) => a.created - b.created) });
      if (m === 'POST') {
        if (!ev) fail(404, 'Termin nicht gefunden');
        // Mehrtägiger Auftrag: genau eine Gesamtrechnung, sie hängt am ersten Tag
        const orderId = ev.series || eventId, rootId = db.events[orderId] ? orderId : eventId;
        const body = cleanInvoice(await readJson(req)); // erst lesen, dann prüfen und anlegen (ohne Pause dazwischen)
        if (ev.series) checkOneInvoice(orderId);
        const id = newId();
        db.invoices[id] = { id, firm: firmOf(ev).id, eventId: rootId, orderId, status: 'entwurf', kind: 'rechnung', ...body,
          eventTitle: String(ev.customer || ev.title || '').slice(0, 200), eventDate: ev.date, created: now(), by: me.name };
        save(); return send(res, 200, { invoice: db.invoices[id] });
      }
    }
    if ((r = p.match(/^\/api\/invoices\/([\w-]{1,80})(?:\/(issue|pdf|paid|storno))?$/))) {
      const inv = db.invoices[r[1]]; if (!inv) fail(404, 'Rechnung nicht gefunden');
      const draft = inv.status === 'entwurf';
      if (!r[2] && m === 'GET') return send(res, 200, { invoice: inv });
      if (!r[2] && m === 'PUT') {
        if (!draft) fail(409, 'Eine ausgestellte Rechnung kann nicht mehr geändert werden. Bitte stornieren und neu ausstellen.');
        Object.assign(inv, cleanInvoice(await readJson(req)), { updated: now(), by: me.name }); save();
        return send(res, 200, { invoice: inv });
      }
      if (!r[2] && m === 'DELETE') {
        if (!draft) fail(409, 'Eine ausgestellte Rechnung kann nicht gelöscht werden. Bitte stornieren.');
        delete db.invoices[inv.id]; save(); return send(res, 200, {});
      }
      if (r[2] === 'issue' && m === 'POST') {
        if (!draft) fail(409, 'Diese Rechnung ist schon ausgestellt');
        if (inv.orderId && db.events[inv.eventId]?.series) checkOneInvoice(inv.orderId, inv.id);
        if (!(inv.grossC > 0)) fail(400, 'Der Rechnungsbetrag ist 0 €. Bitte Positionen mit Preis eintragen.');
        if (!inv.customer) fail(400, 'Bitte den Namen des Kunden eintragen.');
        if (!addrOk(inv.addressLines)) fail(400, ADDR_MSG);
        if (!inv.serviceDate) fail(400, 'Bitte das Leistungsdatum eintragen.');
        if (inv.taxRate === 0 && !inv.note) fail(400, 'Bei 0 % Umsatzsteuer muss im Hinweis der Grund stehen.');
        const co = companyNow(inv);
        if (!co.name || !co.street || !co.city || !co.uid) fail(400, 'Bitte zuerst unter ⚙︎ → Meine Firmen Name, Anschrift und UID-Nummer eintragen.');
        issueInvoice(inv, me); saveNow();
        return send(res, 200, { invoice: inv });
      }
      if (r[2] === 'storno' && m === 'POST') {
        if (draft || inv.kind !== 'rechnung') fail(409, 'Nur ausgestellte Rechnungen können storniert werden');
        if (inv.cancelledBy) fail(409, 'Diese Rechnung ist schon storniert');
        const id = newId();
        const st = { ...inv, id, kind: 'storno', status: 'entwurf', refId: inv.id, refNo: inv.no, refDate: inv.date,
          items: inv.items.map(x => ({ ...x, cents: -x.cents })), netC: -inv.netC, taxC: -inv.taxC, grossC: -inv.grossC,
          subject: 'Stornorechnung', pdf: false, paidAt: null, created: now(), by: me.name };
        delete st.no; delete st.cancelledBy; delete st.cancelledNo;
        issueInvoice(st, me);
        db.invoices[id] = st; inv.cancelledBy = id; inv.cancelledNo = st.no; saveNow();
        return send(res, 200, { invoice: st, original: inv });
      }
      if (r[2] === 'paid' && m === 'POST') {
        if (draft || inv.kind !== 'rechnung') fail(409, 'Nur ausgestellte Rechnungen können als bezahlt markiert werden');
        const b = await readJson(req);
        inv.paidAt = b.paid ? (/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : viennaDay()) : null; save();
        return send(res, 200, { invoice: inv });
      }
      if (r[2] === 'pdf') {
        const file = path.join(INVOICE_DIR, inv.id + '.pdf');
        if (m === 'GET') {
          if (!inv.pdf || !fs.existsSync(file)) fail(404, 'PDF noch nicht gespeichert');
          const name = `${inv.kind === 'storno' ? 'Storno' : 'Rechnung'} ${inv.no}.pdf`.replace(/[^\w .-]/g, '_');
          return send(res, 200, fs.readFileSync(file), { 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': `${url.searchParams.get('download') ? 'attachment' : 'inline'}; filename="${name}"` });
        }
        if (m === 'PUT') {
          // Das PDF der ausgestellten Rechnung wird einmal abgelegt und danach nie überschrieben
          if (draft) fail(409, 'Erst ausstellen');
          if (inv.pdf) fail(409, 'Das PDF ist schon gespeichert');
          const buf = await readBody(req, 10 * 1024 * 1024);
          if (inv.pdf) fail(409, 'Das PDF ist schon gespeichert'); // gleichzeitig zweimal gesendet
          if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') fail(400, 'Nur PDF-Dateien');
          // Erst ganz schreiben, dann umbenennen; eine halbe Datei von früher wird ersetzt
          fs.writeFileSync(file + '.tmp', buf);
          fs.renameSync(file + '.tmp', file);
          inv.pdf = true; saveNow();
          return send(res, 200, { invoice: inv });
        }
      }
    }
  }

  /* PDF-Dateien */
  if ((r = p.match(/^\/api\/events\/([\w-]{1,80})\/files$/))) {
    const eventId = r[1];
    if (!canUseData(eventId, me)) fail(404, 'Termin nicht gefunden');
    if (m === 'GET') return send(res, 200, { files: filesOf(eventId) });
    if (m === 'POST') {
      let name = '';
      try { name = decodeURIComponent(req.headers['x-filename'] || ''); } catch {}
      name = name.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '').trim().slice(0, 120) || 'Dokument.pdf';
      if (!/\.pdf$/i.test(name)) name += '.pdf';
      const buf = await readBody(req, 20 * 1024 * 1024);
      if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') fail(400, 'Nur PDF-Dateien');
      const id = newId();
      fs.writeFileSync(path.join(FILE_DIR, id + '.pdf'), buf);
      db.files[id] = { id, eventId, name, created: now(), by: me.name, byId: me.id, size: buf.length };
      countFiles(eventId); save();
      return send(res, 200, { file: db.files[id] });
    }
  }
  if ((r = p.match(/^\/api\/files\/([\w-]+)$/))) {
    const f = db.files[r[1]]; if (!f || !canUseData(f.eventId, me)) fail(404, 'Datei nicht gefunden');
    if (m === 'GET') {
      const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/[";\\]/g, '_');
      const disp = (url.searchParams.get('download') ? 'attachment' : 'inline') + `; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`;
      return send(res, 200, fs.readFileSync(path.join(FILE_DIR, f.id + '.pdf')), {
        'Content-Type': 'application/pdf', 'Content-Disposition': disp, 'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    if (m === 'DELETE') { removeFile(f.id); countFiles(f.eventId); save(); return send(res, 200, {}); }
  }
  return send(res, 404, { error: 'nicht gefunden' });
}
const COMPANY_KEYS = ['name', 'street', 'city', 'phone', 'email', 'web', 'uid', 'fn', 'bank', 'iban', 'bic', 'intro', 'closing', 'validDays', 'color', 'short'];
const OFFER_KEYS = ['date', 'subject', 'salutation', 'customer', 'addressLines', 'intro', 'closing', 'jobDate', 'jobMode', 'jobFrom', 'jobTo', 'jobDates', 'jobTime', 'places'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o && k in o).map(k => [k, o[k]]));
// Nur bekannte Felder, nur Text, begrenzte Länge
const imageType = b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 ? 'image/png' : b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null;
const brand = () => ({ firms: firmList().map(f => ({ id: f.id, name: f.company.name || '', short: f.company.short || '', color: f.company.color || '', logo: f.logo ? f.logo.v : null })) });
/* ---------- Partnerfirmen ---------- */
const hasFeed = x => !!x.feedUrl || x.peer?.state === 'active';
// Was ein Partner von uns sieht: Tag, ganzer oder halber Tag und je nach Freigabe die Art der Arbeit
function partnerFeed(pt) {
  if (!pt || pt.level === 'off') fail(404, 'Dieser Link gilt nicht mehr');
  if (!pt.seen || now() - pt.seen > 3600e3) { pt.seen = now(); save(); }
  const today = viennaDay(), days = partner.shareDays(Object.values(db.events).filter(e => !pt.firm || firmOf(e).id === pt.firm), pt.level, TYPE_LABEL, partner.addDays(today, -31), partner.addDays(today, 400));
  return partner.toIcs(days, (pt.firm ? [firmOf(pt)] : firmList()).map(f => f.company.name).filter(Boolean).join(' / '), pt.id);
}
function partnerPatch(b, old, replaced = []) {
  const out = {};
  if (!old || 'name' in b) {
    out.name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!out.name) fail(400, 'Bitte den Namen der Partnerfirma eintragen.');
    if (Object.values(db.partners).some(x => x !== old && !replaced.includes(x) && nameKey(x.name) === nameKey(out.name))) fail(409, 'Diesen Partner gibt es schon.');
  }
  if (!old || 'color' in b) { out.color = String(b.color ?? '').toLowerCase(); if (!/^#[0-9a-f]{6}$/.test(out.color)) fail(400, 'Bitte eine Farbe wählen.'); }
  if ('level' in b) { if (!['type', 'busy', 'off'].includes(b.level)) fail(400, 'Freigabe ungültig'); out.level = b.level; }
  if ('firm' in b) { if (b.firm && !hasFirm(b.firm)) fail(400, 'Firma nicht gefunden'); out.firm = b.firm || ''; }
  if ('showTitle' in b) out.showTitle = b.showTitle === true;
  if ('feedUrl' in b) {
    out.feedUrl = '';
    if (String(b.feedUrl || '').trim()) { try { out.feedUrl = partner.cleanFeedUrl(b.feedUrl); } catch (err) { fail(400, err.message); } }
    if (Object.values(db.partners).some(x => out.feedUrl.includes(x.token))) fail(400, 'Das ist euer eigener Link. Hier gehört der Link hinein, den ihr vom Partner bekommt.');
  }
  return out;
}
// Kalender eines Partners holen; bei Fehlern bleiben die zuletzt geladenen Tage stehen
async function partnerRefresh(x) {
  const url = x.feedUrl, title = x.showTitle, peerState = x.peer?.state, today = viennaDay();
  let days = null, error = '';
  try { days = partner.parseIcs(x.peer ? await hub.ask('feed', { to: x.peer.id, data: { token: x.peer.token } }) : await partner.fetchIcs(url), partner.addDays(today, -31), partner.addDays(today, 400), title).slice(0, 5000); }
  catch (err) { error = x.peer && err.status === 404 ? 'Der Partner zeigt euch gerade nichts.' : err.message; }
  if (db.partners[x.id] !== x || x.peer?.state !== peerState || x.feedUrl !== url || x.showTitle !== title) return; // inzwischen geändert oder gelöscht
  if (days) { x.days = days; x.fetched = now(); }
  x.error = error; save();
}
async function partnerRefreshAll() { for (const x of Object.values(db.partners)) if (hasFeed(x)) await partnerRefresh(x); }
setTimeout(() => partnerRefreshAll().catch(() => {}), 10e3).unref();
setInterval(() => partnerRefreshAll().catch(() => {}), 15 * 60e3).unref();

/* ---------- Verbindung zum Hub (nur bei mehreren Firmen auf einer Adresse) ---------- */
// Fragen an den Hub laufen über den Kanal des Prozesses. Bei Verknüpfungen trägt der Hub den Absender (from, name, code) selbst ein.
const hub = {
  waiting: new Map(), seq: 0,
  ask(op, data) {
    return new Promise((ok, no) => {
      if (!FIRM_ID || !process.connected) return no(Object.assign(new Error('Hier nicht möglich'), { status: 400 }));
      const n = ++hub.seq, end = fn => v => { clearTimeout(t); hub.waiting.delete(n); fn(v); }, w = { ok: end(ok), no: end(no) };
      const t = setTimeout(() => w.no(Object.assign(new Error('Der Partner antwortet nicht.'), { status: 504 })), 20e3);
      hub.waiting.set(n, w); process.send({ ask: n, op, data });
    });
  },
  answer: {
    info: () => ({ users: db.users.length }),
    'check-admin': ({ name, password }) => { const u = db.users.find(x => nameKey(x.name) === nameKey(name)); return { ok: !!u && u.active && u.role === 'admin' && typeof password === 'string' && checkPw(u, password) }; },
    invite: ({ code }) => { if (!db.users.length) setupCode = code; return {}; },
    rescue: ({ code }) => { db.rescue = { code, expires: now() + 7 * 864e5 }; saveNow(); return {}; },
    'link-request': ({ from, name, code, token }) => {
      if (!Object.hasOwn(db.partnerRequests, from) && Object.keys(db.partnerRequests).length >= 50) return {};
      const first = !Object.hasOwn(db.partnerRequests, from);
      db.partnerRequests[from] = { from, name, code, token, created: now() }; saveNow();
      if (first) for (const u of db.users) if (u.role === 'admin' && u.active) pushToUser(u.id, { title: 'Partner-Anfrage', body: `${name} möchte sich mit euch verknüpfen.`, tag: 'partner', url: './' });
      return {};
    },
    'link-cancel': ({ from, token }) => { if (db.partnerRequests[from]?.token === token) { delete db.partnerRequests[from]; saveNow(); } return {}; },
    'link-accept': ({ from, code, token, peerToken }) => {
      const x = Object.values(db.partners).find(x => x.token === token && x.peer?.state === 'sent'); if (!x) fail(409, 'Die Anfrage wurde inzwischen zurückgezogen.');
      x.peer = { id: from, code, token: peerToken, state: 'active' }; delete db.partnerRequests[from]; saveNow();
      setTimeout(() => partnerRefresh(x).catch(() => {}), 500).unref();
      return {};
    },
    'link-end': ({ from, token }) => {
      const x = Object.values(db.partners).find(x => x.token === token && x.peer && (x.peer.id === from || x.peer.state === 'sent'));
      if (x) { x.peer = { id: '', code: x.peer.code, token: '', state: 'ended' }; x.days = []; x.error = ''; saveNow(); }
      return {};
    },
    'firm-gone': ({ from }) => {
      delete db.partnerRequests[from];
      for (const x of Object.values(db.partners)) if (x.peer?.id === from) { x.peer = { id: '', code: x.peer.code, token: '', state: 'ended' }; x.days = []; x.error = ''; }
      save(); return {};
    },
    feed: ({ from, token }) => partnerFeed(Object.values(db.partners).find(x => x.token === token && x.peer?.state === 'active' && x.peer.id === from)),
  },
};
if (FIRM_ID && process.send) {
  process.on('message', async msg => {
    if (msg.answer) { const w = hub.waiting.get(msg.answer); if (w) msg.error ? w.no(Object.assign(new Error(msg.error), { status: msg.status || 500 })) : w.ok(msg.data); return; }
    if (!msg.ask || !Object.hasOwn(hub.answer, msg.op)) return;
    try { process.send({ answer: msg.ask, data: await hub.answer[msg.op](msg.data) }); }
    catch (err) { if (!err.status) console.error(err); process.send({ answer: msg.ask, error: err.status ? err.message : 'Serverfehler', status: err.status || 500 }); }
  });
}
// Beim Beenden noch nicht geschriebene Änderungen sichern
function shutdown() { try { if (saveTimer) { clearTimeout(saveTimer); writeDb(); } process.exit(0); } catch (err) { console.error('Speichern fehlgeschlagen:', err.message); process.exit(1); } }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown); process.on('disconnect', shutdown);

/* ---------- Kundenkartei ---------- */
// Füllt sich aus den Terminen: gleicher Name und keine widersprüchliche Telefonnummer = gleicher Kunde
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const digits = s => String(s || '').replace(/\D/g, '').replace(/^(00)?43/, '0');
const nameKeys = c => [c.name, ...(c.aliases || [])].map(normName);
function linkCustomer(ev, old) {
  if (!db.customers || typeof db.customers !== 'object') db.customers = {};
  delete ev.customerId;
  // Auswahl im Formular bei gleichnamigen Kunden: Karten-id oder 'new'
  const pick = typeof ev.customerPick === 'string' ? ev.customerPick : ''; delete ev.customerPick;
  const prevId = old?.customerId && Object.hasOwn(db.customers, old.customerId) ? old.customerId : null;
  const name = String(ev.customer || '').trim();
  let c = null;
  if (name) {
    const n = normName(name), ph = digits(ev.phone);
    // Name im Termin unverändert: bei der bisherigen Karte bleiben, auch wenn die Karte umbenannt wurde
    if (pick && pick !== 'new' && Object.hasOwn(db.customers, pick) && nameKeys(db.customers[pick]).includes(n)) c = db.customers[pick];
    else if (pick === 'new') { c = { id: newId(), name: name.slice(0, 200), phone: '', email: '', note: '', addresses: [], aliases: [], eventIds: [], created: now() }; db.customers[c.id] = c; }
    if (!c && prevId && (normName(old.customer) === n || nameKeys(db.customers[prevId]).includes(n))) c = db.customers[prevId];
    if (!c) {
      let cand = Object.values(db.customers).filter(x => nameKeys(x).includes(n) && (!ph || !x.phone || digits(x.phone) === ph));
      if (cand.length > 1 && ph) { const exact = cand.filter(x => digits(x.phone) === ph); if (exact.length) cand = exact; }
      if (cand.length > 1) {
        const addr = [ev.address, ev.fromAddress, ev.toAddress].map(normName).filter(Boolean);
        const byAddr = cand.filter(x => x.addresses.some(a => addr.includes(normName(a))));
        if (byAddr.length) cand = byAddr;
      }
      if (cand.length === 1) c = cand[0];
      else if (cand.length > 1) c = null; // nicht eindeutig: nicht raten, Termin bleibt ohne Karte
      else { c = { id: newId(), name: name.slice(0, 200), phone: '', email: '', note: '', addresses: [], aliases: [], eventIds: [], created: now() }; db.customers[c.id] = c; }
    }
  }
  if (c) {
    if (!c.phone && ev.phone) c.phone = String(ev.phone).slice(0, 60);
    for (const a of [ev.address, ev.fromAddress, ev.toAddress]) {
      const t = String(a || '').trim();
      if (t && !c.addresses.some(x => x.toLowerCase() === t.toLowerCase())) c.addresses.push(t.slice(0, 300));
    }
    if (c.addresses.length > 20) c.addresses = c.addresses.slice(-20);
    c.eventIds = [...new Set([...(c.eventIds || []), ev.id])];
    c.updated = now();
    ev.customerId = c.id;
  }
  // Termin hat die Karte gewechselt: alte Karte aufräumen, wenn sie automatisch entstand und nichts mehr daran hängt
  if (prevId && prevId !== c?.id) {
    const pc = db.customers[prevId];
    pc.eventIds = (pc.eventIds || []).filter(x => x !== ev.id);
    const used = Object.values(db.events).some(x => x.id !== ev.id && x.customerId === prevId);
    const invs = Object.values(db.invoices).some(i => pc.eventIds.includes(i.eventId));
    if (!used && !invs && !pc.manual && !pc.email && !pc.note) delete db.customers[prevId];
  }
}
// Einmalig: vorhandene Termine in die Kartei übernehmen
function initCustomers() {
  if (db.customersInit) {
    // ältere Karten ohne Terminliste nachtragen
    for (const c of Object.values(db.customers || {})) if (!Array.isArray(c.eventIds)) c.eventIds = Object.values(db.events).filter(e => e.customerId === c.id).map(e => e.id);
    return;
  }
  db.customers = db.customers || {};
  for (const ev of Object.values(db.events).sort((a, b) => (a.created || 0) - (b.created || 0))) linkCustomer(ev, ev);
  db.customersInit = true; save();
}
/* ---------- Web Push (RFC 8291 + VAPID), ohne fremde Bibliotheken ---------- */
const b64u = buf => Buffer.from(buf).toString('base64url');
let vapidKeys = null;
function vapid() {
  if (vapidKeys) return vapidKeys;
  const file = path.join(DATA, 'vapid.json'); // privater Schlüssel bleibt am Server, nie im Repo
  let jwk;
  try { jwk = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!jwk?.d) {
    jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
    fs.writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const priv = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return (vapidKeys = { priv, publicB64: b64u(pub) });
}
function pushStore() {
  if (!db.push || typeof db.push !== 'object') db.push = {};
  for (const k of ['subs', 'prefs', 'sent']) if (!db.push[k] || typeof db.push[k] !== 'object') db.push[k] = {};
  return db.push;
}
const pushPrefs = uid => ({ remindDay: true, remindDayTime: '18:00', remindBefore: true, remindMinutes: 60, onlyMine: true, ...(pushStore().prefs[uid] || {}) });
// Nur bekannte Push-Dienste, damit der Server keine beliebigen Adressen aufruft
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[\w-]+\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[\w-]+\.notify\.windows\.com$/, /^android\.googleapis\.com$/];
function cleanSub(s) {
  if (!s || typeof s !== 'object' || typeof s.endpoint !== 'string' || s.endpoint.length > 1000) fail(400, 'Ungültiges Abo');
  let u; try { u = new URL(s.endpoint); } catch { fail(400, 'Ungültiges Abo'); }
  if (u.protocol !== 'https:' || u.port || u.username || !PUSH_HOSTS.some(rx => rx.test(u.hostname))) fail(400, 'Dieser Push-Dienst wird nicht unterstützt.');
  const p256dh = Buffer.from(String(s.keys?.p256dh || ''), 'base64url'), auth = Buffer.from(String(s.keys?.auth || ''), 'base64url');
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) fail(400, 'Ungültiges Abo');
  return { endpoint: u.href, p256dh: b64u(p256dh), auth: b64u(auth) };
}
function pushEncrypt(sub, text) {
  const uaPub = Buffer.from(sub.p256dh, 'base64url'), authSecret = Buffer.from(sub.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), shared = ecdh.computeSecret(uaPub);
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const salt = crypto.randomBytes(16), prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}
function vapidAuth(endpoint) {
  const v = vapid(), aud = new URL(endpoint).origin;
  const web = String(companyNow().web || '').replace(/^https?:\/\//, '');
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.PUSH_SUBJECT || (web ? 'https://' + web : 'mailto:admin@example.com') }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key: v.priv, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.publicB64}`;
}
function pushSend(sub, msg, opt = {}) {
  return new Promise(resolve => {
    let body; try { body = pushEncrypt(sub, JSON.stringify(msg)); } catch { return resolve({ ok: false, status: 'Verschlüsselung' }); }
    const u = new URL(sub.endpoint);
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'POST', timeout: 10000, headers: {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', 'Content-Length': body.length, TTL: String(Math.max(60, Math.min(86400, Math.round(opt.ttl || 86400)))), Urgency: opt.urgency || 'normal', Authorization: vapidAuth(sub.endpoint) } }, r => {
      r.resume();
      if (r.statusCode === 404 || r.statusCode === 410) { // Abo abgelaufen: entfernen
        const P = pushStore(); for (const [k, x] of Object.entries(P.subs)) if (x.endpoint === sub.endpoint) delete P.subs[k]; save();
      }
      resolve({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ ok: false, status: 'Netzwerk' }));
    req.end(body);
  });
}
// Nachricht klein halten (Push-Dienste nehmen höchstens etwa 4 KB verschlüsselt)
function pushTrim(msg) {
  const m = { ...msg, title: String(msg.title || '').slice(0, 100), body: String(msg.body || '') };
  while (Buffer.byteLength(JSON.stringify(m)) > 2500 && m.body.length > 20) m.body = m.body.slice(0, Math.floor(m.body.length * 0.8)).replace(/\s*\S*$/, '') + ' …';
  return m;
}
function pushToUser(uid, msg, opt) {
  msg = pushTrim(msg);
  for (const sub of Object.values(pushStore().subs).filter(x => x.user === uid)) pushSend(sub, msg, opt).catch(() => {});
}
function pushDropUser(uid) { const P = pushStore(); for (const [k, x] of Object.entries(P.subs)) if (x.user === uid) delete P.subs[k]; }
// Kurzer Text ohne Telefon, Preise oder Notiz
const TYPE_LABEL = id => ownItem(typesCfg(), id)?.name || (isBuiltin(id) ? BUILTIN_TYPES[id] : 'Termin');
const pushDay = d => { const [y, mo, da] = d.split('-').map(Number); const w = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(Date.UTC(y, mo - 1, da)).getUTCDay()]; return `${w} ${String(da).padStart(2, '0')}.${String(mo).padStart(2, '0')}.`; };
const pushPlace = ev => ev.fromAddress && ev.toAddress ? `${ev.fromAddress} → ${ev.toAddress}` : ev.address || ev.fromAddress || '';
const pushLine = ev => `${pushDay(ev.date)} ${ev.start}–${ev.end} · ${firmList().length > 1 ? firmOf(ev).company.name + ' · ' : ''}${TYPE_LABEL(ev.type)}${pushPlace(ev) ? ' · ' + pushPlace(ev) : ''}`;
// Änderungen sammeln (z. B. mehrtägige Aufträge) und je Person zu einer Nachricht zusammenfassen
const pushQueue = new Map();
function pushQueueAdd(uid, kind, ev, before, after) {
  const q = pushQueue.get(uid) || { items: [], timer: null };
  q.items.push({ kind, ev, before, after });
  clearTimeout(q.timer);
  q.timer = setTimeout(() => { pushQueue.delete(uid); pushFlush(uid, q.items); }, 5000);
  pushQueue.set(uid, q);
}
function pushFlush(uid, items) {
  // je Termin ersten und letzten Stand vergleichen: neu und gleich wieder weg = nichts, neu und korrigiert = neu
  const first = new Map(), last = new Map();
  for (const it of items) { if (!first.has(it.ev.id)) first.set(it.ev.id, it); last.set(it.ev.id, it); }
  const FIELDS = ['date', 'start', 'end', 'address', 'fromAddress', 'toAddress'];
  const merged = [];
  for (const [id, f] of first) {
    const l = last.get(id), wasIn = f.kind !== 'add', isIn = l.kind === 'add' || l.kind === 'change';
    if (!wasIn && isIn) merged.push({ kind: 'add', ev: l.ev });
    else if (wasIn && !isIn) merged.push({ kind: l.kind, ev: f.before });
    else if (wasIn && isIn && FIELDS.some(k => (f.before[k] || '') !== (l.after[k] || ''))) merged.push({ kind: 'change', ev: l.ev });
  }
  const list = merged.sort((a, b) => (a.ev.date + a.ev.start).localeCompare(b.ev.date + b.ev.start));
  if (!list.length) return;
  const titles = { add: 'Neu eingeteilt', change: 'Termin geändert', remove: 'Nicht mehr eingeteilt', delete: 'Termin abgesagt' };
  const kinds = [...new Set(list.map(x => x.kind))];
  const title = list.length === 1 ? titles[list[0].kind] : kinds.length === 1 ? `${titles[kinds[0]]}: ${list.length} Termine` : `${list.length} Änderungen an deinen Terminen`;
  const body = list.slice(0, 6).map(x => (list.length > 1 && kinds.length > 1 ? titles[x.kind] + ': ' : '') + pushLine(x.ev)).join('\n') + (list.length > 6 ? `\n+ ${list.length - 6} weitere` : '');
  const one = list.length === 1 && list[0].kind !== 'delete' && list[0].kind !== 'remove' ? list[0].ev.id : '';
  pushToUser(uid, { title, body, url: one ? './#ev=' + encodeURIComponent(one) : './', tag: 'chg-' + (one || Date.now()) });
}
function pushEventChange(before, after, actor) {
  try {
    if (!Object.keys(pushStore().subs).length) return;
    const team = ev => ev ? (Array.isArray(ev.people) && ev.people.length ? ev.people : [ev.person]).filter(Boolean) : [];
    const visible = (ev, u) => ev && (u.role === 'admin' || ev.status !== 'reserviert');
    // nur heutige und künftige Termine melden, Nachträge zu alten Terminen interessieren niemanden
    const today = viennaParts().date;
    if (![before, after].some(ev => ev && ev.date >= today)) return;
    for (const u of db.users.filter(x => x.active !== false && x.id !== actor.id)) {
      const inB = team(before).some(n => nameKey(n) === nameKey(u.name)) && visible(before, u);
      const inA = team(after).some(n => nameKey(n) === nameKey(u.name)) && visible(after, u);
      if (!inB && inA) pushQueueAdd(u.id, 'add', after, before, after);
      else if (inB && !after) pushQueueAdd(u.id, 'delete', before, before, after);
      else if (inB && !inA) pushQueueAdd(u.id, 'remove', before, before, after);
      else if (inB && inA && ['date', 'start', 'end', 'address', 'fromAddress', 'toAddress'].some(k => (before[k] || '') !== (after[k] || ''))) pushQueueAdd(u.id, 'change', after, before, after);
    }
  } catch (err) { console.error('Push:', err.message); } // ein Push-Fehler darf das Speichern nie stören
}
// Erinnerungen am Server (Zeitzone Europe/Vienna); gesendete merken, damit nach Neustart nichts doppelt kommt
function viennaParts(t = Date.now()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  const g = k => f.find(x => x.type === k).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, min: +g('hour') * 60 + +g('minute') };
}
function pushReminders() {
  try {
    const P = pushStore(); if (!Object.keys(P.subs).length) return;
    let changed = false;
    const nowV = viennaParts(), tomorrow = viennaParts(Date.now() + 864e5).date;
    const users = new Set(Object.values(P.subs).map(x => x.user));
    for (const uid of users) {
      const u = db.users.find(x => x.id === uid); if (!u || u.active === false) continue;
      const pr = pushPrefs(uid);
      const mine = ev => (Array.isArray(ev.people) && ev.people.length ? ev.people : [ev.person]).some(n => nameKey(n) === nameKey(u.name));
      const evs = Object.values(db.events).filter(ev => canSee(ev, u) && (pr.onlyMine || u.role !== 'admin' ? mine(ev) : true));
      if (pr.remindDay) {
        const at = +pr.remindDayTime.slice(0, 2) * 60 + +pr.remindDayTime.slice(3), key = `${uid}|day|${tomorrow}`;
        const list = evs.filter(ev => ev.date === tomorrow).sort((a, b) => a.start.localeCompare(b.start));
        if (nowV.min >= at && list.length && !P.sent[key]) {
          P.sent[key] = Date.now(); changed = true;
          pushToUser(uid, { title: `Morgen: ${list.length} ${list.length === 1 ? 'Termin' : 'Termine'}`, body: list.slice(0, 6).map(pushLine).join('\n'), url: './', tag: 'day-' + tomorrow });
        }
      }
      if (pr.remindBefore) for (const ev of evs.filter(e => e.date === nowV.date)) {
        const start = +ev.start.slice(0, 2) * 60 + +ev.start.slice(3), key = `${uid}|before|${ev.id}|${ev.date}T${ev.start}`;
        if (start > nowV.min && start - nowV.min <= pr.remindMinutes && !P.sent[key]) {
          P.sent[key] = Date.now(); changed = true;
          pushToUser(uid, { title: `Um ${ev.start} Uhr: ${TYPE_LABEL(ev.type)}`, body: pushLine(ev), url: './#ev=' + encodeURIComponent(ev.id), tag: 'before-' + ev.id },
            { ttl: (start - nowV.min) * 60, urgency: 'high' }); // nach Terminbeginn ist die Erinnerung wertlos
        }
      }
    }
    for (const [k, t] of Object.entries(P.sent)) if (Date.now() - t > 3 * 864e5) { delete P.sent[k]; changed = true; }
    if (changed) save();
  } catch (err) { console.error('Erinnerungen:', err.message); }
}
setInterval(pushReminders, 60 * 1000).unref();
/* ---------- Terminarten ---------- */
const BUILTIN_TYPES = { uebersiedlung: 'Übersiedlung', transport: 'Transport', hv: 'Halteverbot aufstellen', raeumung: 'Räumungen',
  besichtigung: 'Besichtigung', angebot: 'Angebot schreiben', lager: 'Lager' };
// Arten mit eigener Logik in der App: Felder bleiben fest
const FIXED_FIELD_TYPES = ['uebersiedlung', 'raeumung', 'besichtigung'];
const isBuiltin = id => Object.hasOwn(BUILTIN_TYPES, id);
const ownItem = (cfg, id) => Object.hasOwn(cfg.items, id) ? cfg.items[id] : undefined;
function typesCfg() {
  if (!db.types || typeof db.types !== 'object') db.types = {};
  if (!db.types.items || typeof db.types.items !== 'object') db.types.items = {};
  if (!Number.isInteger(db.types.seq)) db.types.seq = 0;
  return db.types;
}
function typeCounts() {
  const c = {};
  for (const ev of Object.values(db.events)) c[ev.type || ''] = (c[ev.type || ''] || 0) + 1;
  return c;
}
// Felder einer Art: Kunde, Ort (Adresse oder Von/Nach), Telefon, Stockwerk und Lift
function cleanSpec(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) fail(400, 'Felder ungültig');
  const lvl = v => ['', 'opt', 'req'].includes(v) ? v : fail(400, 'Felder ungültig');
  const place = ['', 'address', 'route'].includes(s.place) ? s.place : fail(400, 'Felder ungültig');
  return { customer: lvl(s.customer ?? ''), place, placeReq: place ? s.placeReq === true : false, phone: lvl(s.phone ?? ''), access: place ? s.access === true : false };
}
function typePatch(id, b, isNew) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail(400, 'Ungültige Angaben');
  const out = {};
  if (isNew || 'name' in b) {
    const name = String(b.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name) fail(400, 'Bitte einen Namen eintragen.');
    if (name.length > 40) fail(400, 'Der Name darf höchstens 40 Zeichen haben.');
    out.name = name;
  }
  if (isNew || 'color' in b) {
    const color = String(b.color ?? '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(color)) fail(400, 'Bitte eine Farbe wählen.');
    out.color = color;
  }
  if ('order' in b) { if (!Number.isInteger(b.order) || Math.abs(b.order) > 1e6) fail(400, 'Reihenfolge ungültig'); out.order = b.order; }
  if ('deleted' in b) out.deleted = b.deleted === true;
  if ('invoiceName' in b) {
    const n = String(b.invoiceName ?? '').replace(/\s+/g, ' ').trim();
    if (n.length > 60) fail(400, 'Die Bezeichnung auf der Rechnung darf höchstens 60 Zeichen haben.');
    out.invoiceName = n;
  }
  if (isNew || 'spec' in b) {
    if (FIXED_FIELD_TYPES.includes(id)) fail(400, 'Die Felder dieser Terminart sind fest.');
    out.spec = cleanSpec(b.spec);
  }
  if (isNew) {
    const name = out.name.toLowerCase(), cfg = typesCfg();
    const clash = Object.keys(BUILTIN_TYPES).some(k => !ownItem(cfg, k)?.deleted && (ownItem(cfg, k)?.name || BUILTIN_TYPES[k]).toLowerCase() === name)
      || Object.values(cfg.items).some(x => x.custom && !x.deleted && x.name.toLowerCase() === name);
    if (clash) fail(400, 'Es gibt schon eine Terminart mit diesem Namen.');
  }
  return out;
}
function cleanTexts(b, keys) {
  const out = {};
  for (const k of keys) if (b && typeof b[k] === 'string') out[k] = b[k].slice(0, 2000);
  return out;
}
// Kalkulation: nur Zahlen, kurze Texte und eine Liste Subunternehmen
function cleanCalc(b) {
  const out = {};
  if (!b || typeof b !== 'object') return out;
  for (const [k, v] of Object.entries(b)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 100) / 100;
    else if (typeof v === 'string') out[k] = v.slice(0, 200);
  }
  if (Array.isArray(b.subs)) out.subs = b.subs.slice(0, 20).map(x => ({ name: String(x?.name || '').slice(0, 100), cost: Number.isFinite(Number(x?.cost)) ? Math.round(Number(x.cost) * 100) / 100 : 0 }));
  return out;
}

/* ---------- Rechnungen ---------- */
const INVOICE_KEYS = ['customer', 'addressLines', 'customerUid', 'subject', 'subjectLine', 'intro', 'serviceDate', 'note', 'offerNo'];
const TAX_RATES = [20, 13, 10, 0];
// Beträge in Cent, damit nie Rundungsfehler entstehen
function cleanInvoice(b) {
  const out = cleanTexts(b, INVOICE_KEYS);
  out.items = (Array.isArray(b?.items) ? b.items : []).slice(0, 40).map(x => ({
    text: String(x?.text || '').slice(0, 300).trim(),
    cents: Number.isFinite(Number(x?.price)) ? Math.round(Number(x.price) * 100) : 0 })).filter(x => x.text);
  out.taxRate = TAX_RATES.includes(Number(b?.taxRate)) ? Number(b.taxRate) : 20;
  out.payDays = Math.min(90, Math.max(0, Math.round(Number(b?.payDays)) || 0));
  out.netC = out.items.reduce((a, x) => a + x.cents, 0);
  out.taxC = Math.round(out.netC * out.taxRate / 100);
  out.grossC = out.netC + out.taxC;
  return out;
}
// Mehrtägiger Auftrag: nur eine Gesamtrechnung (Entwurf oder ausgestellt, nicht storniert)
function checkOneInvoice(orderId, except) {
  const have = Object.values(db.invoices).find(x => x.id !== except && (x.orderId || x.eventId) === orderId && x.kind === 'rechnung' && !x.cancelledBy);
  if (have) fail(409, `Für diesen Auftrag gibt es schon ${have.no ? `die Rechnung ${have.no}` : 'einen Rechnungsentwurf'}. Bei mehreren Tagen gibt es nur eine Gesamtrechnung.`);
}
// Vollständige Anschrift: PLZ und Ort plus Straße (oder Postfach), wie in der App
function addrOk(v) {
  const t = String(v || '').trim().replace(/\s*\n\s*/g, ', ').replace(/(^|[\s,])(Österreich|Oesterreich|Austria|Deutschland|Germany|Schweiz|Italien|Ungarn|Tschechien|Slowakei|Slowenien)\.?(?=$|[\s,])/gi, '$1'), m = t.match(/(?:^|[\s,])((?:[A-Z]{1,3}-)?\d{4,5}\s+[^,\d][^,]*)/);
  return !!m && /[A-Za-zÄÖÜäöüß]/.test(t.replace(m[1], ''));
}
const ADDR_MSG = 'Bitte die vollständige Anschrift eintragen: Straße (oder Postfach) sowie PLZ und Ort.';
const viennaDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/Vienna' });
// Nächste Nummer: eingestellt oder z. B. 2026-0001; neues Jahr → wieder bei 1
function nextInvoiceNo(f, take) {
  const year = viennaDay().slice(0, 4);
  let next = f.invoiceCfg.next || `${year}-0001`;
  const ym = next.match(/^(.*?)(20\d\d)(\D+)(\d+)$/);
  if (ym && ym[2] < year) next = `${ym[1]}${year}${ym[3]}${'1'.padStart(ym[4].length, '0')}`;
  while (Object.values(db.invoices).some(x => x.no === next && firmOf(x) === f)) next = bumpNo(next);
  if (take) f.invoiceCfg.next = bumpNo(next);
  return next;
}
// Nur ausgefüllte Firmendaten
const companyNow = x => { const f = firmOf(x), out = { firm: f.id }; for (const [k, v] of Object.entries(f.company)) if (v) out[k] = v; return out; }; // x: Termin oder Rechnung
const bumpNo = no => no.replace(/(\d+)$/, d => String(Number(d) + 1).padStart(d.length, '0'));
function issueInvoice(inv, me) {
  inv.firm = firmOf(inv).id;
  inv.no = nextInvoiceNo(firmOf(inv), true);
  inv.date = viennaDay();
  inv.company = cleanTexts(companyNow(inv), ['name', 'street', 'city', 'phone', 'email', 'web', 'uid', 'fn', 'bank', 'iban', 'bic', 'color', 'firm']);
  inv.status = 'ausgestellt'; inv.issued = now(); inv.issuedBy = me.name; inv.pdf = false;
}

/* ---------- Firma eines Termins ---------- */
// Alle Tage eines Auftrags gehören zur selben Firma. Mit Angebot oder ausgestellter Rechnung steht die Firma fest.
function setEventFirm(ev, old, isAdmin) {
  const root = ev.series && Object.hasOwn(db.events, ev.series) ? db.events[ev.series] : null;
  if (!old) { if (root) ev.firm = firmOf(root).id; return; }
  const was = firmOf(old).id;
  if (ev.firm === was) return;
  if (!isAdmin) { ev.firm = was; return; }
  const days = Object.values(db.events).filter(e => e.id !== ev.id && ev.series && (e.series === ev.series || e.id === ev.series)), ids = [ev.id, ...days.map(e => e.id)];
  if (ids.some(i => db.offers[i])) fail(409, 'Für diesen Auftrag gibt es schon ein Angebot. Die Firma lässt sich nicht mehr ändern.');
  const invs = Object.values(db.invoices).filter(x => ids.includes(x.eventId));
  if (invs.some(x => x.no)) fail(409, 'Für diesen Auftrag gibt es schon eine Rechnung. Die Firma lässt sich nicht mehr ändern.');
  for (const x of [...days, ...invs]) x.firm = ev.firm;
}

/* ---------- Wer darf welchen Termin sehen ---------- */
function assigned(ev, u) {
  const names = Array.isArray(ev.people) && ev.people.length ? ev.people : [ev.person];
  return names.some(n => nameKey(n) === nameKey(u.name));
}
// Reservierte (noch nicht fixe) Termine sehen nur Admins
const canSee = (ev, u) => u.role === 'admin' || (assigned(ev, u) && ev.status !== 'reserviert');
// Fotos/PDFs: eigener Termin, oder Besichtigung bzw. erster Tag eines eigenen Termins.
// Noch nicht gespeicherter (neuer) Termin: erlaubt, damit man beim Anlegen schon Fotos machen kann.
function canUseData(eventId, u) {
  if (u.role === 'admin') return true;
  const ev = Object.hasOwn(db.events, eventId) ? db.events[eventId] : null;
  // noch nicht gespeicherter Termin: nur, wenn alles daran von diesem Mitarbeiter selbst hochgeladen wurde
  // (Reste gelöschter Termine bleiben so für Mitarbeiter unerreichbar)
  if (!ev) return [db.photos, db.files, db.videos].every(c => Object.values(c).every(x => x.eventId !== eventId || x.byId === u.id));
  if (canSee(ev, u)) return true;
  return Object.values(db.events).some(x => (x.fromVisit === eventId || x.series === eventId) && canSee(x, u));
}
function filesOf(eventId) { return Object.values(db.files).filter(x => x.eventId === eventId).sort((a, b) => a.created - b.created); }
function countFiles(eventId) { if (db.events[eventId]) db.events[eventId].files = filesOf(eventId).length; }
function removeFile(id) {
  delete db.files[id];
  fs.rmSync(path.join(FILE_DIR, id + '.pdf'), { force: true });
}
const VIDEO_MAX = 500 * 1024 * 1024, VIDEO_CHUNK = 8 * 1024 * 1024;
function videosOf(eventId) { return Object.values(db.videos).filter(x => x.eventId === eventId && x.done).sort((a, b) => a.created - b.created); }
function countVideos(eventId) { if (db.events[eventId]) db.events[eventId].videos = videosOf(eventId).length; }
function removeVideo(id) {
  const v = db.videos[id]; if (!v) return;
  delete db.videos[id];
  fs.rmSync(path.join(VIDEO_DIR, id + '.part'), { force: true });
  fs.rmSync(path.join(VIDEO_DIR, id + '.' + v.ext), { force: true });
}
// Abgebrochene Uploads nach 6 Stunden wegräumen
function cleanupVideoUploads() {
  for (const v of Object.values(db.videos)) if (!v.done && now() - (v.touched || v.created) > 6 * 3600e3) removeVideo(v.id);
}
/* ---------- Aufbewahrung: wann Fotos und Videos gelöscht werden ---------- */
const DAY = 864e5, KEEP = { video: 91 * DAY, photo: 365 * DAY };
// Auftrag = alles außer Besichtigung, Büro, Lager und Halteverbot, auch eigene Terminarten
const isOrder = type => !!type && !['besichtigung', 'angebot', 'lager', 'hv'].includes(type);
const dayEnd = d => { const t = Date.parse(d + 'T23:59:59'); return Number.isFinite(t) ? t : null; };
const followUps = visitId => Object.values(db.events).filter(e => e.fromVisit === visitId && isOrder(e.type));
// Letzter Einsatztag eines Termins samt Serie
function lastDay(ev) {
  const root = ev.series || ev.id;
  const days = Object.values(db.events).filter(e => e.id === ev.id || e.series === root).map(e => dayEnd(e.date)).filter(Boolean);
  return days.length ? Math.max(...days) : null;
}
// Besichtigung ohne Auftrag: 30 Tage nach dem Besichtigungstermin
function noOrderSince(visit) { const end = dayEnd(visit.date); return end ? end + 30 * DAY : null; }
// Löschzeitpunkt (ms) oder null = bleibt (vorerst) gespeichert
function deleteAt(item, kind) {
  const ev = db.events[item.eventId];
  if (!ev || !dayEnd(ev.date)) return null; // unbekannt: nie anfassen
  const byAge = owner => { const ld = lastDay(owner); return ld ? Math.max(item.created + KEEP[kind], ld) : null; };
  if (ev.type === 'besichtigung') {
    const fu = followUps(ev.id);
    // „Kein Auftrag“ gilt nur für Fotos/Videos von davor und nur, solange kein Auftrag kam
    if (ev.noOrder && !fu.length && item.created <= ev.noOrder) return now();
    if (!fu.length) {
      // Ein anderer, noch kommender Termin aus der Besichtigung (z. B. Angebot schreiben): abwarten
      const later = Object.values(db.events).filter(e => e.fromVisit === ev.id).map(e => dayEnd(e.date)).filter(Boolean);
      const since = noOrderSince(ev);
      return since && later.length ? Math.max(since, ...later) : since;
    }
    if (fu.some(e => e.status === 'reserviert')) return null; // reserviert: alles bleibt
    return Math.max(...fu.map(byAge).filter(Boolean), byAge(ev) || 0) || null;
  }
  if (ev.status === 'reserviert') return null;
  const root = ev.series && db.events[ev.series] ? db.events[ev.series] : ev;
  return byAge(root);
}
function retentionPlan() {
  const t = now();
  return {
    photos: Object.values(db.photos).filter(x => { const d = deleteAt(x, 'photo'); return d && d <= t; }),
    videos: Object.values(db.videos).filter(x => x.done).filter(x => { const d = deleteAt(x, 'video'); return d && d <= t; }),
  };
}
function deleteMediaOf(eventId) {
  let photos = 0, videos = 0;
  for (const x of Object.values(db.photos)) if (x.eventId === eventId) { removePhoto(x.id); photos++; }
  for (const x of Object.values(db.videos)) if (x.eventId === eventId) { removeVideo(x.id); videos++; }
  recount(eventId); return { photos, videos };
}
function recount(eventId) {
  const ev = db.events[eventId]; if (!ev) return;
  ev.photos = Object.values(db.photos).filter(x => x.eventId === eventId).length;
  ev.videos = videosOf(eventId).length;
}
// Einmal am Tag (und beim Start): fällige Fotos und Videos löschen; im Probebetrieb nur zählen
function retentionRun() {
  try {
    cleanupVideoUploads();
    const plan = retentionPlan(), live = !!db.retention.live;
    if (live) {
      const touched = new Set();
      for (const x of plan.photos) { touched.add(x.eventId); removePhoto(x.id); }
      for (const x of plan.videos) { touched.add(x.eventId); removeVideo(x.id); }
      touched.forEach(recount);
    }
    db.retention.lastRun = { at: now(), live, photos: plan.photos.length, videos: plan.videos.length };
    save();
    console.log(`Aufbewahrung${live ? '' : ' (Probelauf)'}: ${plan.photos.length} Fotos und ${plan.videos.length} Videos ${live ? 'gelöscht' : 'wären fällig'}`);
  } catch (err) { console.error('Aufbewahrung fehlgeschlagen', err); }
}
setTimeout(retentionRun, 60 * 1000);
setInterval(retentionRun, 24 * 3600 * 1000);
function removePhoto(id) {
  delete db.photos[id];
  fs.rmSync(path.join(PHOTO_DIR, id + '.jpg'), { force: true });
}

initCustomers();
http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (!err.status) console.error(err);
    send(res, err.status || 500, { error: err.status ? err.message : 'Serverfehler' });
  });
}).listen(process.env.LISTEN || PORT, () => { if (process.send) process.send({ ready: true }); else console.log(`Gewerkplan-Server läuft auf Port ${PORT}`); });
