// Mehrere Firmen auf einer Adresse: Umzug alter Daten, Trennung, Verwaltung, Verknüpfung. Aufruf: node test/hub.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 4300 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gewerkplan-hub-'));
const wait = ms => new Promise(r => setTimeout(r, ms));
let srv, log = '';
async function run(script) {
  srv = spawn(process.execPath, [path.join(__dirname, '../server', script)], { env: { ...process.env, PORT, DATA_DIR: DIR, SETUP_CODE: 'TEST' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/firm'); return; } catch { await wait(100); } }
  throw new Error('Server startet nicht');
}
const stop = () => new Promise(r => { srv.on('exit', r); srv.kill(); });
// Browser nachbilden: merkt sich Cookies
function browser() {
  const jar = {};
  const call = async (method, url, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(BASE + url, { method, headers: { 'X-Gewerkplan': '1', cookie: Object.entries(jar).map(x => x.join('=')).join('; '), 'Content-Type': raw ? 'image/jpeg' : 'application/json', ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar[k] = v; else delete jar[k]; }
    const t = Buffer.from(await r.arrayBuffer()); let data = t; try { data = JSON.parse(t); } catch {}
    return { status: r.status, data };
  };
  call.jar = jar;
  call.ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  return call;
}
const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
const ev = o => ({ type: 'raeumung', date: day, start: '08:00', end: '12:00', people: ['Chef'], person: 'Chef', customer: 'Geheimkunde', address: 'Geheimweg 1', phone: '0660123', ...o });
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

const old = browser(), op = browser(), a = browser(), b = browser();
let idA, idB, inviteB, photo;
test.after(async () => { await stop(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('bestehende Daten werden die erste Firma, Geräte bleiben angemeldet', async () => {
  await run('server.js');
  await old.ok('POST', '/api/setup', { code: 'TEST', name: 'Chef', password: 'passwort1' });
  await old.ok('PUT', '/api/firms/f1', { name: 'Müller Übersiedlungen' });
  await old.ok('PUT', '/api/events/alt', ev());
  photo = (await old.ok('POST', '/api/events/alt/photos', JPG)).photo.id;
  await stop(); // ohne Wartezeit: beim Beenden wird fertig gespeichert
  await run('hub.js');
  assert.deepEqual((await old.ok('GET', '/api/events')).events.map(e => e.id), ['alt']);
  assert.ok((await old.ok('GET', '/api/photos/' + photo)).equals(JPG));
  const f = (await old.ok('GET', '/api/firm')).firm; idA = f.id;
  assert.equal(f.code, 'mueller-uebersiedlungen');
  assert.ok(!fs.existsSync(path.join(DIR, 'db.json'))); assert.ok(fs.existsSync(path.join(DIR, 'firmen', idA, 'photos', photo + '.jpg')));
});
test('Verwaltung: einrichten nur mit Admin-Zugang der ersten Firma, sonst zu', async () => {
  assert.equal((await op.ok('GET', '/api/op')).setup, 'admin');
  await old.ok('POST', '/api/users', { name: 'Max', password: 'passwort2' });
  for (const x of [{ code: 'TEST' }, { name: 'Chef', old: 'falsch' }, { name: 'Max', old: 'passwort2' }]) assert.equal((await op('POST', '/api/op/setup', { ...x, password: 'verwaltung1' })).status, 403);
  assert.equal((await op('POST', '/api/op/setup', { name: 'Chef', old: 'passwort1', password: 'kurz' })).status, 400);
  await op.ok('POST', '/api/op/setup', { name: 'Chef', old: 'passwort1', password: 'verwaltung1' });
  assert.equal((await browser()('POST', '/api/op/setup', { name: 'Chef', old: 'passwort1', password: 'verwaltung2' })).status, 409);
  for (const [m, u] of [['GET', '/api/op/firms'], ['POST', '/api/op/firms'], ['PATCH', '/api/op/firms/' + idA], ['DELETE', '/api/op/firms/' + idA], ['POST', `/api/op/firms/${idA}/access`]]) assert.equal((await old(m, u, m === 'GET' ? undefined : {})).status, 401, m + u);
  assert.equal((await browser()('POST', '/api/op/login', { password: 'falsch' })).status, 401);
  assert.equal((await fetch(BASE + '/api/op/login', { method: 'POST', body: '{}' })).status, 403, 'ohne eigenen Header');
});
test('neue Firma: Einladung gilt einmal, danach normale Anmeldung', async () => {
  const r = await op.ok('POST', '/api/op/firms', { name: 'Firma B' }); idB = r.firm.id; inviteB = r.invite;
  assert.equal(r.firm.code, 'firma-b'); assert.equal(r.firm.users, 0);
  assert.equal((await op('POST', '/api/op/firms', { name: 'x', code: 'Firma B' })).status, 409);
  assert.equal((await b('GET', '/api/brand')).status, 401, 'ohne Firma nichts');
  assert.equal((await b('POST', '/api/firm', { code: 'gibt-es-nicht' })).status, 404);
  await b.ok('POST', '/api/firm', { code: ' Firma B ' });
  assert.equal((await b('POST', '/api/setup', { code: 'TEST', name: 'Chef', password: 'passwort1' })).status, 403, 'Code einer anderen Stelle gilt nicht');
  await b.ok('POST', '/api/setup', { code: inviteB, name: 'Chef', password: 'passwort-b' });
  assert.equal((await b('POST', '/api/setup', { code: inviteB, name: 'Eva', password: 'passwort-e' })).status, 409);
  assert.equal((await op.ok('GET', '/api/op/firms')).firms.find(f => f.id === idB).users, 1);
  assert.doesNotMatch(fs.readFileSync(path.join(DIR, 'hub.json'), 'utf8'), new RegExp(inviteB));
  // gleicher Name, gleiches Gerät-Verhalten: Passwort gilt nur in der eigenen Firma
  await a.ok('POST', '/api/firm', { code: 'mueller-uebersiedlungen' });
  assert.equal((await a('POST', '/api/login', { name: 'Chef', password: 'passwort-b' })).status, 401);
  await a.ok('POST', '/api/login', { name: 'Chef', password: 'passwort1' });
});
test('Firmen sehen nichts voneinander', async () => {
  await b.ok('PUT', '/api/events/b1', ev({ customer: 'Kunde von B', type: 'transport' }));
  assert.deepEqual((await b.ok('GET', '/api/events')).events.map(e => e.id), ['b1']);
  assert.equal((await b('GET', '/api/photos/' + photo)).status, 404);
  assert.deepEqual((await b('GET', '/api/events/alt/photos')).data, { photos: [] }, 'unbekannter Termin: leer');
  assert.ok(!((await b('GET', '/api/events/alt/invoices')).data.invoices || []).length);
  assert.doesNotMatch(JSON.stringify([await b.ok('GET', '/api/customers'), await b.ok('GET', '/api/users'), await b.ok('GET', '/api/firms')]), /Geheimkunde|Max|Müller/);
  // Sitzung von B mit dem Firmen-Cookie von A, und umgekehrt
  const mix = browser(); Object.assign(mix.jar, { gewerkplan_firma: idA, gewerkplan_sid: b.jar.gewerkplan_sid });
  for (const u of ['/api/events', '/api/customers', '/api/photos/' + photo]) assert.equal((await mix('GET', u)).status, 401, u);
  for (const bad of ['../' + idA, '__proto__', 'constructor', idA + '/..']) { const x = browser(); Object.assign(x.jar, { gewerkplan_firma: bad, gewerkplan_sid: b.jar.gewerkplan_sid }); assert.equal((await x('GET', '/api/events')).status, 401, bad); }
  // offener Reiter von A, während im selben Browser zu B gewechselt wurde
  assert.equal((await b('GET', '/api/events', undefined, { 'X-Gewerkplan-Firma': idA })).status, 401);
  assert.equal((await b('PUT', '/api/events/x', ev(), { 'X-Gewerkplan-Firma': idA })).status, 401);
});
test('verknüpfen: Anfrage, annehmen, nur belegte Tage, beenden', async () => {
  assert.equal((await a('POST', '/api/partners', { name: 'Wir', color: '#0f766e', peerCode: 'mueller-uebersiedlungen' })).status, 400, 'eigene Kennung');
  const unknown = await a.ok('POST', '/api/partners', { name: 'Unbekannt', color: '#0f766e', peerCode: 'gibt-es-nicht' });
  const pa = (await a.ok('POST', '/api/partners', { name: 'Firma B', color: '#0f766e', peerCode: 'firma-b' })).partner;
  assert.deepEqual(Object.keys(pa).sort(), Object.keys(unknown.partner).sort()); assert.equal(pa.token, ''); assert.deepEqual(pa.peer, { state: 'sent', code: 'firma-b' });
  await a.ok('DELETE', '/api/partners/' + unknown.partner.id);
  assert.equal((await a.ok('GET', '/api/partner-days')).days.length, 0, 'vor der Zusage nichts');
  const list = await b.ok('GET', '/api/partners'); assert.deepEqual(list.requests.map(q => [q.from, q.name]), [[idA, 'Müller Übersiedlungen']]); assert.equal(list.requests[0].token, undefined);
  assert.equal((await a('POST', '/api/partner-requests/' + idB, { name: 'x', color: '#0f766e' })).status, 404, 'die eigene Anfrage kann man nicht selbst annehmen');
  const pb = (await b.ok('POST', '/api/partner-requests/' + idA, { name: 'Müller', color: '#7c3aed', level: 'busy' })).partner;
  assert.equal(pb.peer.state, 'active'); assert.equal(pb.count, 1);
  assert.deepEqual((await b.ok('GET', '/api/partner-days')).days, [{ date: day, kind: 'Räumungen', part: 'am', partner: pb.id }]);
  await a.ok('POST', `/api/partners/${pa.id}/refresh`, {});
  const da = await a.ok('GET', '/api/partner-days'); assert.deepEqual(da.days, [{ date: day, kind: '', part: 'am', partner: pa.id }]);
  assert.doesNotMatch(JSON.stringify([da, await a.ok('GET', '/api/partners')]), /Kunde von B|Geheim|0660/);
  // sperren, dann beenden
  await b.ok('PATCH', '/api/partners/' + pb.id, { level: 'off' }); assert.match((await a.ok('POST', `/api/partners/${pa.id}/refresh`, {})).partner.error, /zeigt euch/);
  await b.ok('DELETE', '/api/partners/' + pb.id); await wait(100);
  assert.equal((await a.ok('GET', '/api/partners')).partners[0].peer.state, 'ended'); assert.deepEqual((await a.ok('GET', '/api/partner-days')).days, []);
  // neu anfragen, ablehnen
  await a.ok('DELETE', '/api/partners/' + pa.id); await a.ok('POST', '/api/partners', { name: 'Firma B', color: '#0f766e', peerCode: 'firma-b' });
  assert.equal((await b.ok('GET', '/api/partner-days')).requests, 1);
  await b.ok('DELETE', '/api/partner-requests/' + idA); await wait(100);
  assert.equal((await a.ok('GET', '/api/partners')).partners[0].peer.state, 'ended');
});
test('Kalender-Link für fremde Kalender gilt nur für die eigene Firma', async () => {
  const p = (await a.ok('POST', '/api/partners', { name: 'Outlook', color: '#0f766e' })).partner, x = browser();
  assert.match(p.link, new RegExp(`^/api/partner-feed/${idA}/`));
  assert.match(String((await x('GET', p.link)).data), /BEGIN:VCALENDAR/);
  assert.equal((await x('GET', p.link.replace(idA, idB))).status, 404);
});
test('sperren, neuer Admin-Zugang, löschen', async () => {
  const code = (await op.ok('POST', `/api/op/firms/${idB}/access`, {})).invite, c = browser();
  await c.ok('POST', '/api/firm', { code: 'firma-b' }); await c.ok('POST', '/api/setup', { code, name: 'Chef', password: 'neues-passwort' });
  assert.equal((await b('GET', '/api/me')).status, 401, 'alte Sitzung endet'); assert.equal((await c('POST', '/api/setup', { code, name: 'Chef', password: 'neues-passwort' })).status, 409);
  await op.ok('PATCH', '/api/op/firms/' + idB, { code: 'b-neu' }); await c.ok('GET', '/api/events');
  assert.equal((await op('DELETE', '/api/op/firms/' + idB, { confirm: 'b-neu' })).status, 409, 'nur gesperrt löschbar');
  await op.ok('PATCH', '/api/op/firms/' + idB, { locked: true });
  assert.equal((await c('GET', '/api/events')).status, 403); assert.equal((await browser()('POST', '/api/firm', { code: 'b-neu' })).status, 403);
  await op.ok('PATCH', '/api/op/firms/' + idB, { locked: false });
  assert.deepEqual((await c.ok('GET', '/api/events')).events.map(e => e.id), ['b1'], 'nach dem Entsperren alles da');
  await op.ok('PATCH', '/api/op/firms/' + idB, { locked: true });
  assert.equal((await op('DELETE', '/api/op/firms/' + idB, { confirm: 'falsch' })).status, 400); assert.ok(fs.existsSync(path.join(DIR, 'firmen', idB)));
  await op.ok('DELETE', '/api/op/firms/' + idB, { confirm: 'b-neu' }); assert.ok(!fs.existsSync(path.join(DIR, 'firmen', idB)));
  assert.equal((await c('GET', '/api/events')).status, 401); assert.equal((await a.ok('GET', '/api/events')).events.length, 1);
});
test('Neustart und Absturz: nichts geht verloren', async () => {
  await a.ok('PUT', '/api/events/neu', ev()); await stop(); await run('hub.js');
  assert.equal((await a.ok('GET', '/api/events')).events.length, 2);
  const pids = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p) && (() => { try { return fs.readFileSync(`/proc/${p}/environ`, 'utf8').includes('FIRM_ID=' + idA); } catch { return false; } })());
  assert.equal(pids.length, 1); process.kill(+pids[0], 'SIGKILL'); await wait(1500);
  assert.equal((await a.ok('GET', '/api/events')).events.length, 2);
  assert.doesNotMatch(log, new RegExp(inviteB), 'keine Einladungscodes im Protokoll'); assert.doesNotMatch(log, /TypeError|ReferenceError/);
});
