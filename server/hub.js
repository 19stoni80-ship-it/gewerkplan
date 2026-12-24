// Gewerkplan – gemeinsame Anmeldung für mehrere Firmen auf einer Adresse.
// Jede Firma läuft in einem eigenen Prozess (server.js) mit eigenem Datenordner /data/firmen/<id>. Der Hub kennt nur Name,
// Kennung und Status der Firmen, leitet Anfragen an den richtigen Prozess weiter und liest selbst keine Termine oder Kunden.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const serveStatic = require('./static.js');

const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || '/data';
const HUB_FILE = path.join(DATA, 'hub.json'), FIRM_DIR = path.join(DATA, 'firmen');
const SOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gewerkplan-'));
const OP_HOURS = 12, MIN15 = 15 * 60e3;
const now = () => Date.now();
const fail = (status, message, more) => { throw Object.assign(new Error(message), { status, more }); };
const newCode = () => crypto.randomBytes(8).toString('hex').toUpperCase();

/* ---------- Speicher ---------- */
let db = { op: null, sessions: {}, firms: {}, legacy: null };
if (fs.existsSync(HUB_FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(HUB_FILE, 'utf8')) };
function save() {
  const tmp = HUB_FILE + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(db)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, HUB_FILE);
}
const firmDir = id => path.join(FIRM_DIR, id);
const hasFirm = id => typeof id === 'string' && Object.hasOwn(db.firms, id);
const byCode = code => Object.values(db.firms).find(f => f.code === code);
// Kennung: Kleinbuchstaben, Ziffern, Bindestrich
const toCode = s => String(s ?? '').trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
function newFirm(name, code) {
  const id = 't' + crypto.randomBytes(6).toString('hex');
  return db.firms[id] = { id, name, code, created: now(), locked: false, invite: newCode() };
}
// Daten aus der Zeit vor der gemeinsamen Anmeldung werden die erste Firma. Nach einem Abbruch läuft der Umzug beim nächsten Start weiter.
function migrate() {
  const old = path.join(DATA, 'db.json');
  if (!fs.existsSync(old)) return;
  if (!db.legacy) {
    if (Object.keys(db.firms).length) return;
    let name = '';
    try { const d = JSON.parse(fs.readFileSync(old, 'utf8')); name = (d.firms ? Object.values(d.firms.items)[0]?.company?.name : d.company?.name) || ''; } catch {}
    db.legacy = newFirm(name || 'Erste Firma', toCode(name) || 'start').id; save();
  }
  const dir = firmDir(db.legacy); fs.mkdirSync(dir, { recursive: true });
  const skip = ['hub.json', 'hub.json.tmp', 'firmen', 'lost+found', 'db.json'];
  for (const f of fs.readdirSync(DATA)) if (!skip.includes(f)) fs.renameSync(path.join(DATA, f), path.join(dir, f));
  fs.renameSync(old, path.join(dir, 'db.json')); // zuletzt: daran erkennt der nächste Start, ob der Umzug fertig ist
  console.log('Bestehende Daten sind jetzt die erste Firma.');
}
fs.mkdirSync(FIRM_DIR, { recursive: true });
migrate();

let opCode = null;
if (!db.op && !db.legacy) {
  opCode = process.env.SETUP_CODE || newCode();
  console.log(`Verwaltung noch nicht eingerichtet. Code für /betreiber.html: ${opCode}`);
}

/* ---------- Ein Prozess je Firma ---------- */
const procs = new Map(); // id → { child, ready, waiting }
let stopping = false, seq = 0;
function startFirm(f, tries = 0) {
  if (stopping || f.locked || !hasFirm(f.id) || procs.has(f.id)) return;
  fs.mkdirSync(firmDir(f.id), { recursive: true });
  const sock = path.join(SOCK_DIR, f.id + '.sock'); fs.rmSync(sock, { force: true });
  const env = { ...process.env, LISTEN: sock, DATA_DIR: firmDir(f.id), FIRM_ID: f.id, SETUP_CODE: f.invite || newCode() };
  delete env.STATIC_DIR;
  const child = fork(path.join(__dirname, 'server.js'), [], { env }), p = { child, sock, waiting: new Map(), started: now() };
  p.ready = new Promise((ok, no) => { p.isReady = ok; p.notReady = no; }); p.ready.catch(() => {});
  procs.set(f.id, p);
  child.on('message', msg => onMessage(f.id, p, msg));
  child.on('error', err => console.error(`Firma ${f.id}:`, err.message));
  child.on('exit', code => {
    p.notReady(Object.assign(new Error('Die Firma ist gerade nicht erreichbar'), { status: 503 }));
    for (const w of p.waiting.values()) w.no(Object.assign(new Error('nicht erreichbar'), { status: 503 }));
    if (procs.get(f.id) === p) procs.delete(f.id);
    if (stopping || f.locked || !hasFirm(f.id)) return;
    const n = now() - p.started > 60e3 ? 0 : tries;
    console.error(`Firma ${f.id} beendet (${code}), Neustart folgt`);
    setTimeout(() => startFirm(f, n + 1), Math.min(30e3, 500 * 2 ** n));
  });
}
// Beendet den Prozess sauber: er schreibt vorher noch offene Änderungen
function stopFirm(id) {
  const p = procs.get(id); if (!p) return Promise.resolve();
  procs.delete(id);
  return new Promise(ok => { const t = setTimeout(() => p.child.kill('SIGKILL'), 8000); p.child.once('exit', () => { clearTimeout(t); ok(); }); p.child.kill('SIGTERM'); });
}
// Frage an eine Firma stellen; Antwort kommt über denselben Kanal zurück
async function ask(id, op, data = {}) {
  const p = procs.get(id); if (!p) fail(503, 'nicht erreichbar');
  await p.ready;
  return new Promise((ok, no) => {
    const n = ++seq, done = fn => v => { clearTimeout(t); p.waiting.delete(n); fn(v); }, t = setTimeout(() => w.no(Object.assign(new Error('keine Antwort'), { status: 504 })), 15e3);
    const w = { ok: done(ok), no: done(no) }; p.waiting.set(n, w);
    p.child.send({ ask: n, op, data }, err => { if (err) w.no(err); });
  });
}
async function onMessage(from, p, msg) {
  if (msg.ready) return p.isReady();
  if (msg.answer) { const w = p.waiting.get(msg.answer); if (w) msg.error ? w.no(Object.assign(new Error(msg.error), { status: msg.status || 500 })) : w.ok(msg.data); return; }
  if (!msg.ask) return;
  const reply = r => { if (p.child.connected) p.child.send({ answer: msg.ask, ...r }, () => {}); };
  try { reply({ data: await peer(from, msg.op, msg.data || {}) }); } catch (err) { reply({ error: err.message, status: err.status || 500 }); }
}
// Verknüpfung zwischen Firmen: Der Hub reicht nur diese Nachrichten weiter und trägt den Absender selbst ein
async function peer(from, op, { to, data }) {
  const me = db.firms[from], stamp = { ...data, from, name: me.name, code: me.code };
  if (op === 'link-request' || op === 'link-cancel') { // Empfänger nach Kennung
    const t = byCode(toCode(to));
    if (t?.id === from) fail(400, 'Das ist eure eigene Firmenkennung.');
    // Ob es die Firma gibt, erfährt der Absender nicht
    if (t && !t.locked) await ask(t.id, op, stamp).catch(() => {});
    return {};
  }
  if (!['link-accept', 'link-end', 'feed'].includes(op)) fail(400, 'unbekannt');
  if (!hasFirm(to) || db.firms[to].locked) fail(404, 'Der Partner ist nicht erreichbar.');
  return ask(to, op, stamp);
}

/* ---------- HTTP-Helfer ---------- */
function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body ?? {}));
}
async function readJson(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size <= 16384) chunks.push(c); }
  if (size > 16384) fail(413, 'zu groß');
  let v; try { v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { fail(400, 'ungültige Daten'); }
  if (!v || typeof v !== 'object') fail(400, 'ungültige Daten');
  return v;
}
function cookie(req, name) {
  for (const c of (req.headers.cookie || '').split(';')) { const [k, v] = c.trim().split('='); if (k === name) return v || ''; }
  return '';
}
const ipOf = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const FIRM_COOKIE = id => `gewerkplan_firma=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${id ? 390 * 86400 : 0}`;
const OP_COOKIE = tok => `gewerkplan_op=${tok}; Path=/api/op; HttpOnly; Secure; SameSite=Strict; Max-Age=${tok ? OP_HOURS * 3600 : 0}`;
// Bremse gegen Raten: je Zweck und IP 10 Fehlversuche in 15 Minuten
const fails = new Map();
const tooMany = key => { const f = fails.get(key); if (f && f.count >= 10 && now() - f.first < MIN15) fail(429, 'Zu viele Versuche, bitte in 15 Minuten nochmal'); };
const failed = key => { const f = fails.get(key); if (!f || now() - f.first > MIN15) fails.set(key, { count: 1, first: now() }); else f.count++; };
setInterval(() => { for (const [k, f] of fails) if (now() - f.first > MIN15) fails.delete(k); }, MIN15).unref();

async function proxy(req, res, f, url = req.url) {
  const p = procs.get(f.id); if (!p) fail(503, 'Die Firma ist gerade nicht erreichbar. Bitte gleich nochmal versuchen.');
  await p.ready;
  const headers = { ...req.headers, 'x-forwarded-for': ipOf(req) };
  await new Promise(done => {
    const up = http.request({ socketPath: p.sock, method: req.method, path: url, headers }, r => {
      res.writeHead(r.statusCode, r.headers); r.pipe(res); r.on('close', done); r.on('error', () => res.destroy());
    });
    up.on('error', () => { if (res.headersSent) res.destroy(); else send(res, 502, { error: 'Die Firma ist gerade nicht erreichbar. Bitte gleich nochmal versuchen.' }); done(); });
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    req.pipe(up);
  });
}

/* ---------- Welche Firma ---------- */
function firmOfRequest(req, res) {
  const id = cookie(req, 'gewerkplan_firma');
  if (id) return hasFirm(id) ? db.firms[id] : null;
  // Geräte, die schon vor der gemeinsamen Anmeldung angemeldet waren, gehören zur ersten Firma
  if (db.legacy && hasFirm(db.legacy) && cookie(req, 'gewerkplan_sid')) { res.setHeader('Set-Cookie', FIRM_COOKIE(db.legacy)); return db.firms[db.legacy]; }
  return null;
}
const LOCKED = 'Dieser Zugang ist gesperrt. Bitte beim Betreiber melden.';

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname.replace(/\/+$/, ''), m = req.method;
  if (!p.startsWith('/api/')) { if (m === 'GET' && serveStatic(res, url.pathname)) return; fail(404, 'nicht gefunden'); }
  if (m !== 'GET' && req.headers['x-gewerkplan'] !== '1') fail(403, 'verboten');

  // Kalender-Links der Partner: die Firma steht im Link. Links aus der Zeit davor gehören zur ersten Firma.
  const feed = p.match(/^\/api\/partner-feed\/(?:(t[0-9a-f]{12})\/)?([0-9a-f]{48})\.ics$/);
  if (feed) {
    const id = feed[1] || db.legacy;
    if (m !== 'GET' || !hasFirm(id) || db.firms[id].locked) fail(404, 'Dieser Link gilt nicht mehr');
    return proxy(req, res, db.firms[id], `/api/partner-feed/${feed[2]}.ics`);
  }
  if (p === '/api/op' || p.startsWith('/api/op/')) return operator(req, res, p, m);

  if (p === '/api/firm' && m === 'POST') {
    const key = 'firma ' + ipOf(req); tooMany(key);
    const f = byCode(toCode((await readJson(req)).code));
    if (!f) { failed(key); fail(404, 'Diese Firmenkennung gibt es nicht.'); }
    if (f.locked) fail(403, LOCKED);
    return send(res, 200, { firm: { id: f.id, code: f.code } }, { 'Set-Cookie': FIRM_COOKIE(f.id) });
  }
  if (p === '/api/firm' && m === 'DELETE') return send(res, 200, {}, { 'Set-Cookie': FIRM_COOKIE('') });

  const f = firmOfRequest(req, res);
  if (p === '/api/firm' && m === 'GET') return send(res, 200, f && !f.locked ? { firm: { id: f.id, code: f.code } } : { firm: null, message: f ? LOCKED : '' });
  // Die App sagt, für welche Firma sie offen ist. Hat ein anderer Reiter die Firma gewechselt, kommen keine fremden Daten.
  const want = req.headers['x-gewerkplan-firma'];
  if (!f || (want && want !== f.id)) fail(401, 'Bitte neu anmelden', { needFirm: true });
  if (f.locked) fail(403, LOCKED, { needFirm: true });
  if (now() - (f.used || 0) > 3600e3) { f.used = now(); save(); }
  return proxy(req, res, f);
}

/* ---------- Verwaltung für den Betreiber ---------- */
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') });
const pwOk = pw => typeof pw === 'string' && pw.length >= 10 && pw.length <= 200;
function dirSize(dir) {
  let n = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size; } catch {}
  return n;
}
async function firmView(f) {
  const info = f.locked ? null : await ask(f.id, 'info').catch(() => null);
  if (info?.users && f.invite) { delete f.invite; save(); } // Einladung ist eingelöst
  return { id: f.id, name: f.name, code: f.code, created: f.created, used: f.used || null, locked: f.locked, users: info ? info.users : null, bytes: dirSize(firmDir(f.id)) };
}
function opSession(res) {
  const tok = crypto.randomBytes(32).toString('hex');
  for (const [k, e] of Object.entries(db.sessions)) if (e < now()) delete db.sessions[k];
  db.sessions[tok] = now() + OP_HOURS * 3600e3; save();
  send(res, 200, {}, { 'Set-Cookie': OP_COOKIE(tok) });
}
function firmPatch(b, old) {
  const out = {};
  if (!old || 'name' in b) { out.name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!out.name) fail(400, 'Bitte den Namen der Firma eintragen.'); }
  if (!old || 'code' in b) {
    out.code = toCode(b.code || out.name || old?.name);
    if (out.code.length < 3) fail(400, 'Die Kennung braucht mindestens 3 Zeichen (Buchstaben, Ziffern, Bindestrich).');
    const x = byCode(out.code); if (x && x !== old) fail(409, 'Diese Kennung ist schon vergeben.');
  }
  return out;
}
async function operator(req, res, p, m) {
  const tok = cookie(req, 'gewerkplan_op'), inside = !!tok && Object.hasOwn(db.sessions, tok) && db.sessions[tok] > now(), key = 'op ' + ipOf(req);
  if (p === '/api/op' && m === 'GET') return send(res, 200, { setup: db.op ? '' : db.legacy ? 'admin' : 'code', in: inside });
  if (p === '/api/op/setup' && m === 'POST') {
    if (db.op) fail(409, 'Schon eingerichtet');
    tooMany(key);
    const b = await readJson(req);
    // Einrichten darf ein Admin der ersten Firma, ohne erste Firma der Code aus dem Serverprotokoll
    const ok = db.legacy ? (await ask(db.legacy, 'check-admin', { name: b.name, password: b.old })).ok : String(b.code || '').trim().toUpperCase() === opCode;
    if (!ok) { failed(key); fail(403, db.legacy ? 'Name oder Passwort stimmt nicht, oder dieses Konto ist kein Admin.' : 'Der Code stimmt nicht.'); }
    if (!pwOk(b.password)) fail(400, 'Neues Passwort: mindestens 10 Zeichen');
    if (db.op) fail(409, 'Schon eingerichtet');
    db.op = hashPw(b.password); opCode = null;
    return opSession(res);
  }
  if (p === '/api/op/login' && m === 'POST') {
    tooMany(key);
    const b = await readJson(req);
    if (!db.op || typeof b.password !== 'string' || !crypto.timingSafeEqual(Buffer.from(hashPw(b.password.slice(0, 200), db.op.salt).hash, 'hex'), Buffer.from(db.op.hash, 'hex'))) { failed(key); fail(401, 'Passwort falsch'); }
    fails.delete(key);
    return opSession(res);
  }
  if (!inside) fail(401, 'Bitte anmelden');
  if (p === '/api/op/logout' && m === 'POST') { delete db.sessions[tok]; save(); return send(res, 200, {}, { 'Set-Cookie': OP_COOKIE('') }); }
  const list = () => Object.values(db.firms).sort((a, b) => a.created - b.created);
  if (p === '/api/op/firms' && m === 'GET') return send(res, 200, { firms: await Promise.all(list().map(firmView)) });
  if (p === '/api/op/firms' && m === 'POST') {
    if (list().length >= 60) fail(400, 'Mehr als 60 Firmen sind auf diesem Server nicht vorgesehen.');
    const c = firmPatch(await readJson(req), null), f = newFirm(c.name, c.code);
    save(); startFirm(f);
    return send(res, 201, { firm: await firmView(f), invite: f.invite });
  }
  const r = p.match(/^\/api\/op\/firms\/(t[0-9a-f]{12})(\/access)?$/), f = r && hasFirm(r[1]) ? db.firms[r[1]] : null;
  if (!f) fail(404, 'Firma nicht gefunden');
  if (r[2] && m === 'POST') { // Einladung für den ersten Admin, oder neuer Admin-Zugang nach vergessenem Passwort
    if (f.locked) fail(409, 'Die Firma ist gesperrt.');
    const { users } = await ask(f.id, 'info');
    const code = newCode();
    await ask(f.id, users ? 'rescue' : 'invite', { code });
    if (users) delete f.invite; else f.invite = code;
    save();
    return send(res, 200, { invite: code });
  }
  if (!r[2] && m === 'PATCH') {
    const b = await readJson(req), c = firmPatch(b, f);
    Object.assign(f, c);
    if (typeof b.locked === 'boolean' && b.locked !== f.locked) { f.locked = b.locked; save(); if (f.locked) await stopFirm(f.id); else startFirm(f); }
    save();
    return send(res, 200, { firm: await firmView(f) });
  }
  if (!r[2] && m === 'DELETE') {
    const b = await readJson(req);
    if (!f.locked) fail(409, 'Bitte die Firma zuerst sperren.');
    if (toCode(b.confirm) !== f.code) fail(400, 'Die Kennung stimmt nicht überein. Es wurde nichts gelöscht.');
    await stopFirm(f.id);
    delete db.firms[f.id]; if (db.legacy === f.id) db.legacy = null;
    save(); fs.rmSync(firmDir(f.id), { recursive: true, force: true });
    for (const x of list()) if (!x.locked) ask(x.id, 'firm-gone', { from: f.id }).catch(() => {});
    return send(res, 200, {});
  }
  fail(404, 'nicht gefunden');
}

/* ---------- Start und Ende ---------- */
for (const f of Object.values(db.firms)) startFirm(f);
const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (!err.status) console.error(err);
    if (res.headersSent) return res.destroy();
    send(res, err.status || 500, { error: err.status ? err.message : 'Serverfehler', ...err.more });
  });
});
server.requestTimeout = 0; // Videos über langsame Leitungen dürfen dauern
server.listen(PORT, () => console.log(`Gewerkplan läuft auf Port ${PORT}, Firmen: ${Object.keys(db.firms).length}`));
async function shutdown() {
  if (stopping) return; stopping = true;
  server.close();
  await Promise.all([...procs.keys()].map(stopFirm));
  fs.rmSync(SOCK_DIR, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
