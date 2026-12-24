// Zwei Firmen in einer App, Übernahme älterer Daten, frei wählbare Terminarten: node test/firms.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 4100 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gewerkplan-')), DB = path.join(DIR, 'db.json');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SPEC = { customer: 'req', place: 'address', placeReq: false, phone: 'opt', access: false };
const DAY = 864e5, iso = n => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
let srv, admin = '', user = '';
async function call(method, url, body, cookie = admin) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(BASE + url, { method, headers: { 'X-Gewerkplan': '1', cookie, 'Content-Type': raw ? 'image/png' : 'application/json' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const json = (r.headers.get('content-type') || '').includes('json');
  return { status: r.status, data: json ? await r.json() : Buffer.from(await r.arrayBuffer()), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
async function start() {
  srv = spawn(process.execPath, [path.join(__dirname, '../server/server.js')], { env: { ...process.env, PORT, DATA_DIR: DIR, SETUP_CODE: 'TEST' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/status'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('Server startet nicht');
}
const stop = async () => { await new Promise(r => setTimeout(r, 200)); await new Promise(r => { srv.on('exit', r); srv.kill(); }); }; // kurz warten: der Server schreibt leicht verzögert
// Datenbestand bei gestopptem Server bearbeiten
async function rewrite(fn) { await stop(); const db = JSON.parse(fs.readFileSync(DB, 'utf8')); fn(db); fs.writeFileSync(DB, JSON.stringify(db)); await start(); }
const ev = o => ({ type: 'raeumung', date: iso(10), start: '08:00', end: '12:00', people: ['Max'], person: 'Max', customer: 'Test', address: 'Testweg 1, 1010 Wien', phone: '1', floor: 'Erdgeschoss', lift: 'Ja', ...o });
const invoice = { customer: 'Kunde', addressLines: 'Weg 1\n1010 Wien', subject: 'Rechnung', serviceDate: '11.01.2027', items: [{ text: 'Arbeit', price: 100 }], taxRate: 20, payDays: 14 };
const co = o => ({ street: 'Weg 2', city: '1010 Wien', uid: 'ATU12345678', ...o });
const issue = async id => { const d = await ok('POST', `/api/events/${id}/invoices`, invoice); return (await ok('POST', `/api/invoices/${d.invoice.id}/issue`, {})).invoice; };

test.before(start);
test.after(async () => { await stop(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('ältere Daten mit einer Firma bleiben vollständig', async () => {
  admin = (await call('POST', '/api/setup', { code: 'TEST', name: 'Admin', password: 'passwort1' })).cookie;
  await ok('POST', '/api/users', { name: 'Max', password: 'passwort2' });
  await ok('PUT', '/api/events/alt', ev());
  // Stand vor den zwei Firmen nachstellen
  await rewrite(db => {
    db.company = co({ name: 'Alte Firma', color: '#aa3300' }); db.logo = { type: 'image/png', v: 5 };
    db.invoiceCfg = { next: 'R-77' }; db.offerSeq = { 2026: 4 }; delete db.firms; delete db.events.alt.firm;
    fs.writeFileSync(path.join(DIR, 'logo'), PNG);
  });
  user = (await call('POST', '/api/login', { name: 'Max', password: 'passwort2' })).cookie;
  assert.deepEqual((await ok('GET', '/api/brand')).firms, [{ id: 'f1', name: 'Alte Firma', short: '', color: '#aa3300', logo: 5 }]);
  assert.ok((await ok('GET', '/api/logo/f1')).equals(PNG));
  assert.equal((await ok('GET', '/api/invoice-settings?firm=f1')).next, 'R-77');
  const inv = await issue('alt');
  assert.equal(inv.no, 'R-77'); assert.equal(inv.firm, 'f1'); assert.equal(inv.company.name, 'Alte Firma');
});
test('Firmen verwalten nur Admins', async () => {
  for (const [m, u] of [['GET', '/api/firms'], ['POST', '/api/firms'], ['PUT', '/api/firms/f1'], ['DELETE', '/api/firms/f1'], ['PUT', '/api/firms/f1/logo'], ['DELETE', '/api/firms/f1/logo']])
    assert.equal((await call(m, u, m === 'GET' ? undefined : {}, user)).status, 403, m + u);
  assert.equal((await call('POST', '/api/firms', { name: ' alte firma ' })).status, 409);
  assert.equal((await call('DELETE', '/api/firms/f1')).status, 400);
  assert.equal((await ok('POST', '/api/firms', co({ name: 'Zweite Firma', short: 'ZWO', color: '#0055aa' }))).firm.id, 'f2');
  await ok('PUT', '/api/firms/f2/logo', PNG);
  await ok('DELETE', '/api/firms/f2/logo');
  assert.equal((await call('GET', '/api/logo/f2')).status, 404);
  assert.ok((await ok('GET', '/api/logo/f1')).equals(PNG), 'Logo der ersten Firma bleibt');
  await ok('PUT', '/api/firms/f2/logo', PNG);
});
test('jede Firma hat eigene Nummern und ihren eigenen Briefkopf', async () => {
  await ok('PUT', '/api/events/b1', ev({ firm: 'f2' })); await ok('PUT', '/api/events/b2', ev({ firm: 'f1' }));
  await ok('PUT', '/api/invoice-settings?firm=f2', { next: 'R-78' });
  const b = await issue('b1'), a = await issue('b2');
  assert.deepEqual([b.no, b.company.name, a.no, a.company.name], ['R-78', 'Zweite Firma', 'R-78', 'Alte Firma']);
  assert.equal((await call('PUT', '/api/invoice-settings?firm=f2', { next: 'R-78' })).status, 409);
  const st = await ok('POST', `/api/invoices/${b.id}/storno`, {}), s = st.storno || st.invoice;
  const all = JSON.stringify(st); assert.match(all, /R-79/); assert.equal(s.firm, 'f2');
  const y = new Date().getFullYear();
  assert.equal((await ok('GET', `/api/stats?year=${y}&firm=f1`)).months.reduce((n, x) => n + x.netC, 0), 20000);
  assert.equal((await ok('GET', `/api/stats?year=${y}&firm=f2`)).months.reduce((n, x) => n + x.netC, 0), 0);
});
test('Firma eines Termins: gültig, für alle Tage gleich, mit Beleg fest', async () => {
  assert.equal((await ok('PUT', '/api/events/c0', ev({ firm: 'f99' }))).event.firm, 'f1');
  assert.equal((await call('PUT', '/api/events/b1', ev({ firm: 'f1' }))).status, 409);
  await ok('PUT', '/api/events/c1', ev({ firm: 'f1', series: 'c1' }));
  assert.equal((await ok('PUT', '/api/events/c2', ev({ firm: 'f2', series: 'c1', date: iso(11) }))).event.firm, 'f1');
  await ok('POST', '/api/events/c1/invoices', invoice);
  await ok('PUT', '/api/events/c2', ev({ firm: 'f2', series: 'c1', date: iso(11) }));
  const all = (await ok('GET', '/api/events')).events;
  assert.equal(all.find(x => x.id === 'c1').firm, 'f2');
  assert.equal((await ok('GET', '/api/events/c1/invoices')).invoices[0].firm, 'f2', 'Entwurf geht mit');
  await call('PUT', '/api/events/c2', ev({ firm: 'f1', series: 'c1', date: iso(11) }), user);
  assert.equal((await ok('GET', '/api/events')).events.find(x => x.id === 'c2').firm, 'f2', 'Mitarbeiter ändern die Firma nicht');
});
test('Firma löschen nur ohne Termine und Belege; Zuordnung bleibt', async () => {
  assert.equal((await call('DELETE', '/api/firms/f2')).status, 409);
  const { firm } = await ok('POST', '/api/firms', { name: 'Dritte' });
  await ok('DELETE', '/api/firms/' + firm.id);
  assert.equal((await ok('POST', '/api/firms', { name: 'Vierte' })).firm.id, 'f4', 'Kennungen werden nie wiederverwendet');
  await ok('DELETE', '/api/firms/f4');
});
test('Partner sieht nur die gewählte Firma', async () => {
  const { partner } = await ok('POST', '/api/partners', { name: 'P', color: '#0f766e', firm: 'f2', level: 'type' });
  const feed = await call('GET', `/api/partner-feed/${partner.token}.ics`, undefined, '');
  assert.equal(feed.status, 200); assert.match(String(feed.data), /Zweite Firma/); assert.doesNotMatch(String(feed.data), /Alte Firma/);
  assert.equal((await call('POST', '/api/partners', { name: 'Q', color: '#0f766e', firm: 'f99' })).status, 400);
  assert.equal((await call('DELETE', '/api/firms/f2')).status, 409);
});
test('alle Vorschläge löschbar, eigene Arten bleiben', async () => {
  assert.equal((await call('POST', '/api/types/delete-suggested', {}, user)).status, 403);
  const own = await ok('POST', '/api/types', { name: 'Malerarbeiten', color: '#336699', spec: SPEC });
  const r = await ok('POST', '/api/types/delete-suggested', {});
  assert.deepEqual(Object.entries(r.items).filter(([, t]) => !t.deleted).map(([, t]) => t.name), ['Malerarbeiten'], JSON.stringify(own));
  const id = Object.keys(r.items).find(k => !r.items[k].deleted);
  await ok('DELETE', '/api/types/' + id).catch(() => ok('PUT', '/api/types/' + id, { deleted: true }));
  assert.equal((await call('PUT', '/api/events/d1', ev({ type: '' }))).status, 200, 'Termin ohne Art');
  await ok('PUT', '/api/types/besichtigung', { deleted: false });
  assert.equal((await ok('GET', '/api/types')).items.besichtigung?.deleted || false, false);
});
test('Auftrag mit eigener Terminart schützt die Fotos der Besichtigung', async () => {
  const own = await ok('POST', '/api/types', { name: 'Fliesen', color: '#336699', spec: SPEC }), type = Object.keys(own.items).find(k => own.items[k].name === 'Fliesen');
  for (const v of ['v1', 'v2']) {
    await ok('PUT', '/api/events/' + v, ev({ type: 'besichtigung', date: iso(-60) }));
    await ok('POST', `/api/events/${v}/photos`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  }
  await ok('PUT', '/api/events/j1', ev({ type, date: iso(5), fromVisit: 'v1' }));
  await rewrite(db => { db.retention.live = true; });
  const due = async v => (await ok('GET', `/api/events/${v}/photos`)).photos.map(x => x.deleteAt);
  assert.ok((await due('v1'))[0] > Date.now() + 300 * DAY, 'mit Auftrag: Fotos bleiben');
  assert.equal((await call('POST', '/api/events/v1/no-order', {})).status, 409);
  assert.ok(!(await due('v2')).some(d => d > Date.now()), 'ohne Auftrag: Frist abgelaufen');
});
