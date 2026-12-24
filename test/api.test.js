// Prüft den Datenserver mit einem leeren, wegwerfbaren Datenordner: node test/api.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 3900 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gewerkplan-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let srv;
async function call(method, url, body, cookie = '') {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(BASE + url, { method, headers: { 'X-Gewerkplan': '1', cookie, 'Content-Type': raw ? 'image/png' : 'application/json' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const json = (r.headers.get('content-type') || '').includes('json');
  return { status: r.status, headers: r.headers, data: json ? await r.json() : Buffer.from(await r.arrayBuffer()), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
test.before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '../server/server.js')], { env: { ...process.env, PORT, DATA_DIR: DIR, SETUP_CODE: 'TEST' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/status'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('Server startet nicht');
});
test.after(async () => { await new Promise(r => { srv.on('exit', r); srv.kill(); }); fs.rmSync(DIR, { recursive: true, force: true }); });

let admin, user;
const ev = o => ({ type: 'raeumung', date: '2027-01-11', start: '08:00', end: '12:00', people: ['Max'], person: 'Max', customer: 'Test', address: 'Testweg 1, 1010 Wien', phone: '1', floor: 'Erdgeschoss', lift: 'Ja', ...o });

test('neue Instanz ist leer und neutral', async () => {
  assert.deepEqual((await call('GET', '/api/brand')).data, { firms: [{ id: 'f1', name: '', short: '', color: '', logo: null }] });
  assert.equal((await call('GET', '/api/logo/f1')).status, 404);
  admin = (await call('POST', '/api/setup', { code: 'TEST', name: 'Admin', password: 'passwort1' })).cookie;
  assert.match(admin, /^gewerkplan_sid=/);
  assert.deepEqual((await call('GET', '/api/firms', undefined, admin)).data.firms[0].company, {});
  await call('POST', '/api/users', { name: 'Max', password: 'passwort2' }, admin);
  user = (await call('POST', '/api/login', { name: 'Max', password: 'passwort2' })).cookie;
});
test('Logo und Firmendaten nur für Admins, Anzeige ohne Anmeldung', async () => {
  assert.equal((await call('PUT', '/api/firms/f1/logo', PNG)).status, 401);
  assert.equal((await call('PUT', '/api/firms/f1/logo', PNG, user)).status, 403);
  assert.equal((await call('DELETE', '/api/firms/f1/logo', undefined, user)).status, 403);
  assert.equal((await call('PUT', '/api/firms/f1/logo', Buffer.from('<svg onload="x"/>'), admin)).status, 400);
  assert.equal((await call('PUT', '/api/firms/f1/logo', Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]), admin)).status, 413);
  assert.equal((await call('PUT', '/api/firms/f1/logo', PNG, admin)).status, 200);
  const l = await call('GET', '/api/logo/f1');
  assert.equal(l.headers.get('content-type'), 'image/png'); assert.ok(l.data.equals(PNG));
  assert.equal((await call('PUT', '/api/firms/f1', { name: 'X', color: 'red' }, admin)).status, 400);
  assert.equal((await call('PUT', '/api/firms/f1', { name: 'Muster Montagen', color: '#aa3300', iban: 'geheim' }, admin)).status, 200);
  const b = (await call('GET', '/api/brand')).data.firms[0];
  assert.equal(b.name, 'Muster Montagen'); assert.ok(b.logo); assert.deepEqual(Object.keys(b), ['id', 'name', 'short', 'color', 'logo']);
});
test('Termine: Mitarbeiter sieht nur eigene', async () => {
  assert.equal((await call('PUT', '/api/events/a1', ev(), admin)).status, 200);
  assert.equal((await call('PUT', '/api/events/a2', ev({ people: ['Admin'], person: 'Admin' }), admin)).status, 200);
  assert.deepEqual((await call('GET', '/api/events', undefined, user)).data.events.map(x => x.id), ['a1']);
});
test('Rechnung erst mit vollständigen Firmendaten, Farbe bleibt am Beleg', async () => {
  const inv = { customer: 'Kunde', addressLines: 'Weg 1\n1010 Wien', subject: 'Rechnung', serviceDate: '11.01.2027', items: [{ text: 'Arbeit', price: 100 }], taxRate: 20, payDays: 14 };
  const d = await call('POST', '/api/events/a1/invoices', inv, admin); assert.equal(d.status, 200, JSON.stringify(d.data));
  const id = d.data.invoice.id;
  assert.equal((await call('POST', `/api/invoices/${id}/issue`, {}, admin)).status, 400);
  await call('PUT', '/api/firms/f1', { name: 'Muster Montagen', street: 'Weg 2', city: '1010 Wien', uid: 'ATU12345678', color: '#aa3300' }, admin);
  const r = await call('POST', `/api/invoices/${id}/issue`, {}, admin); assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.invoice.company.name, 'Muster Montagen'); assert.equal(r.data.invoice.company.color, '#aa3300');
});
test('keine Terminarten einer bestimmten Firma', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../server/server.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../site/index.html'), 'utf8');
  for (const w of [/wlb/i, /\bdove\b/i, /punsch/i, /wahlplakat/i, /es-gmbh/i, /steiner/i]) assert.doesNotMatch(src, w);
});
