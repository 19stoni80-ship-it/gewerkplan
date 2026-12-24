// Partner-Verknüpfung: Datenformat, fremde Kalender und zwei verbundene Instanzen. node test/partner.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const P = require('../server/partner.js');

const label = t => ({ raeumung: 'Räumungen', transport: 'Transport' })[t] || t;
const ev = o => ({ type: 'raeumung', date: '2027-01-11', start: '08:00', end: '12:00', people: ['Max'], person: 'Max', customer: 'Geheimkunde', address: 'Geheimgasse 1, 1010 Wien', phone: '0660123', note: 'Geheimnotiz', floor: 'Erdgeschoss', lift: 'Ja', ...o });
const cal = body => 'BEGIN:VCALENDAR\r\n' + body.join('\r\n') + '\r\nEND:VCALENDAR\r\n';
const vev = (...l) => ['BEGIN:VEVENT', 'UID:' + Math.random(), ...l, 'END:VEVENT'];
const parse = (body, title, from = '2027-01-01', to = '2027-12-31') => P.parseIcs(cal(body), from, to, title);

test('halbe und ganze Tage, zusammengefasst; Reserviertes und Angebote fehlen', () => {
  const list = [ev(), ev({ start: '13:00', end: '17:00' }), ev({ date: '2027-01-12' }), ev({ date: '2027-01-13', start: '12:30', end: '15:00', type: 'transport' }), ev({ date: '2027-01-14', start: '09:00', end: '15:00' }),
    ev({ date: '2027-01-15', status: 'reserviert' }), ev({ date: '2027-01-16', type: 'angebot' })];
  assert.deepEqual(P.shareDays(list, 'type', label, '2027-01-01', '2027-02-01'), [{ date: '2027-01-11', part: 'full', kind: 'Räumungen' }, { date: '2027-01-12', part: 'am', kind: 'Räumungen' },
    { date: '2027-01-13', part: 'pm', kind: 'Transport' }, { date: '2027-01-14', part: 'full', kind: 'Räumungen' }]);
  assert.ok(P.shareDays(list, 'busy', label, '2027-01-01', '2027-02-01').every(d => d.kind === ''));
});
test('Hin und zurück bleibt gleich, auch mit Sonderzeichen und Sommerzeit', () => {
  const days = [{ date: '2027-01-11', part: 'full', kind: 'Räumung, groß; äöü\\ ' + 'ß'.repeat(30) }, { date: '2027-07-12', part: 'am', kind: 'Transport' }, { date: '2027-07-13', part: 'pm', kind: '' }];
  const ics = P.toIcs(days, 'Müller, Söhne', 'x');
  assert.deepEqual(P.parseIcs(ics, '2027-01-01', '2027-12-31', false), days);
  assert.ok(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  assert.match(ics, /DTSTART:20270712T060000Z/); // 8 Uhr Sommerzeit
});
test('fremder Kalender: Titel nur mit Haken, Freies und Abgesagtes fehlt', () => {
  const b = [...vev('SUMMARY:Fam. Privat', 'DTSTART;VALUE=DATE:20270111', 'DTEND;VALUE=DATE:20270113'), ...vev('SUMMARY:x', 'DTSTART;VALUE=DATE:20270120', 'TRANSP:TRANSPARENT'),
    ...vev('SUMMARY:x', 'DTSTART;VALUE=DATE:20270121', 'STATUS:CANCELLED'), ...vev('SUMMARY:x', 'DTSTART;VALUE=DATE:20270122', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE')];
  assert.deepEqual(parse(b), [{ date: '2027-01-11', part: 'full', kind: '' }, { date: '2027-01-12', part: 'full', kind: '' }]);
  assert.equal(parse(b, true)[0].kind, 'Fam. Privat');
});
test('Zeitzonen: UTC, Outlook-Name, New York, über Mitternacht', () => {
  assert.equal(parse(vev('DTSTART:20270111T070000Z', 'DTEND:20270111T110000Z'))[0].part, 'am');
  assert.equal(parse(vev('DTSTART;TZID="W. Europe Standard Time":20270111T130000', 'DTEND;TZID="W. Europe Standard Time":20270111T170000'))[0].part, 'pm');
  assert.deepEqual(parse(vev('DTSTART;TZID=America/New_York:20270111T200000', 'DURATION:PT1H')), [{ date: '2027-01-12', part: 'am', kind: '' }]);
  assert.deepEqual(parse(vev('DTSTART:20270111T190000Z', 'DTEND:20270112T090000Z')).map(d => [d.date, d.part]), [['2027-01-11', 'pm'], ['2027-01-12', 'am']]);
});
test('Serien: wöchentlich, Ausnahme, verschoben, Anzahl, letzter Freitag, zweiter Montag', () => {
  const T = 'DTSTART;TZID=Europe/Vienna:20270104T080000', E = 'DTEND;TZID=Europe/Vienna:20270104T120000', dates = (b, to) => parse(b, false, '2027-01-01', to).map(d => d.date);
  assert.deepEqual(dates(vev(T, E, 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2'), '2027-01-31'), ['2027-01-04', '2027-01-06', '2027-01-18', '2027-01-20']);
  assert.deepEqual(dates(vev(T, E, 'RRULE:FREQ=DAILY;COUNT=3', 'EXDATE;TZID=Europe/Vienna:20270105T080000'), '2027-01-31'), ['2027-01-04', '2027-01-06']);
  const s = ['BEGIN:VEVENT', 'UID:s', T, E, 'RRULE:FREQ=WEEKLY;UNTIL=20270118T070000Z', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID;TZID=Europe/Vienna:20270111T080000', 'DTSTART;TZID=Europe/Vienna:20270113T140000', 'DTEND;TZID=Europe/Vienna:20270113T160000', 'END:VEVENT'];
  assert.deepEqual(parse(s).map(d => [d.date, d.part]), [['2027-01-04', 'am'], ['2027-01-13', 'pm'], ['2027-01-18', 'am']]);
  assert.deepEqual(dates(vev('DTSTART;VALUE=DATE:20270129', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR'), '2027-04-01'), ['2027-01-29', '2027-02-26', '2027-03-26']);
  assert.deepEqual(dates(vev('DTSTART;VALUE=DATE:20270111', 'RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2'), '2027-04-01'), ['2027-01-11', '2027-02-08', '2027-03-08']);
  // alte Serie ohne Ende: beginnt vor Jahren, Sommerzeit darf die Uhrzeit nicht verschieben
  assert.deepEqual(P.parseIcs(cal(vev('DTSTART;TZID=Europe/Vienna:20150105T120000', 'DTEND;TZID=Europe/Vienna:20150105T140000', 'RRULE:FREQ=WEEKLY')), '2027-07-01', '2027-07-12').map(d => [d.date, d.part]), [['2027-07-05', 'pm'], ['2027-07-12', 'pm']]);
});
test('kein Kalender und riesige Serien bleiben beherrschbar', () => {
  assert.throws(() => P.parseIcs('<html>', '2027-01-01', '2027-12-31'), /kein Kalender/);
  const t0 = Date.now(), b = [];
  for (let i = 0; i < 5000; i++) b.push(...vev('DTSTART:19700101T080000Z', 'RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2;COUNT=99999'));
  parse(b); assert.ok(Date.now() - t0 < 15000, `${Date.now() - t0} ms`);
});
test('Links ins interne Netz sind gesperrt', () => {
  for (const u of ['http://example.com/a.ics', 'https://127.0.0.1/', 'https://10.1.2.3/', 'https://169.254.169.254/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://example.com:8080/', 'https://a:b@example.com/', 'file:///etc/passwd', 'x']) assert.throws(() => P.cleanFeedUrl(u), undefined, u);
  assert.equal(P.cleanFeedUrl('webcal://example.com/a.ics'), 'https://example.com/a.ics');
  assert.ok(P.isPublicIp('8.8.8.8') && !P.isPublicIp('172.20.0.3') && !P.isPublicIp('fd00::1'));
  return assert.rejects(P.fetchIcs('https://localhost/x.ics'));
});

/* zwei Instanzen */
const procs = [], dirs = [];
async function start(i) {
  const port = 4000 + Math.floor(Math.random() * 900) + i * 1000, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwp-')), base = `http://127.0.0.1:${port}`; dirs.push(dir);
  procs.push(spawn(process.execPath, [path.join(__dirname, '../server/server.js')], { env: { ...process.env, PORT: port, DATA_DIR: dir, SETUP_CODE: 'TEST', PARTNER_TEST: '1' }, stdio: 'ignore' }));
  for (let n = 0; ; n++) { try { await fetch(base + '/api/status'); break; } catch { if (n > 50) throw new Error('Server startet nicht'); await new Promise(r => setTimeout(r, 100)); } }
  const call = async (method, url, body, cookie = call.admin) => { const r = await fetch(base + url, { method, headers: { 'X-Gewerkplan': '1', cookie: cookie || '', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const t = await r.text(); let data = t; try { data = JSON.parse(t); } catch {} return { status: r.status, data, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  call.base = base; call.admin = (await call('POST', '/api/setup', { code: 'TEST', name: 'Chef', password: 'passwort1' }, '')).cookie;
  return call;
}
test.after(async () => { await Promise.all(procs.map(p => new Promise(r => { p.on('exit', r); p.kill(); }))); dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })); });
test('zwei Firmen verbunden: beide Richtungen, nichts Geheimes, sperren und erneuern', async () => {
  const a = await start(0), b = await start(1);
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  assert.equal((await a('PUT', '/api/firms/f1', { name: 'Firma A' })).status, 200);
  assert.equal((await a('PUT', '/api/events/e1', ev({ date: day }))).status, 200);
  assert.equal((await b('PUT', '/api/events/e2', ev({ date: day, type: 'transport', address: 'Weg 1', start: '13:00', end: '17:00' }))).status, 200);
  const pa = (await a('POST', '/api/partners', { name: 'Firma B', color: '#0f766e' })).data.partner, link = p => `/api/partner-feed/${p.token}.ics`;
  const raw = (await a('GET', link(pa), undefined, '')).data;
  assert.doesNotMatch(raw, /geheim|0660|max|08:00/i); assert.match(raw, /KIND:Räumungen/);
  const pb = (await b('POST', '/api/partners', { name: 'Firma A', color: '#7c3aed', feedUrl: a.base + link(pa) })).data.partner;
  assert.equal(pb.error, ''); assert.equal(pb.count, 1);
  assert.deepEqual((await b('GET', '/api/partner-days')).data.days, [{ date: day, kind: 'Räumungen', part: 'am', partner: pb.id }]);
  assert.equal((await a('PATCH', '/api/partners/' + pa.id, { feedUrl: b.base + link(pb) })).data.partner.count, 1);
  assert.equal((await a('GET', '/api/partner-days')).data.days[0].part, 'pm');
  // eigener Link wird erkannt
  assert.equal((await a('PATCH', '/api/partners/' + pa.id, { feedUrl: a.base + link(pa) })).status, 400);
  // nur „belegt“
  await a('PATCH', '/api/partners/' + pa.id, { level: 'busy' }); await b('POST', `/api/partners/${pb.id}/refresh`, {});
  assert.equal((await b('GET', '/api/partner-days')).data.days[0].kind, '');
  // neuer Link: alter tot, Tage bleiben mit Fehlerhinweis
  const neu = (await a('POST', `/api/partners/${pa.id}/new-link`, {})).data.partner;
  assert.equal((await a('GET', link(pa), undefined, '')).status, 404); assert.equal((await a('GET', link(neu), undefined, '')).status, 200);
  const err = (await b('POST', `/api/partners/${pb.id}/refresh`, {})).data.partner; assert.match(err.error, /gilt nicht mehr/); assert.equal(err.count, 1);
  await a('PATCH', '/api/partners/' + pa.id, { level: 'off' }); assert.equal((await a('GET', link(neu), undefined, '')).status, 404);
  // Mitarbeiter haben keinen Zugriff
  await a('POST', '/api/users', { name: 'Max', password: 'passwort2' }); const max = (await a('POST', '/api/login', { name: 'Max', password: 'passwort2' }, '')).cookie;
  for (const [m, u] of [['GET', '/api/partners'], ['GET', '/api/partner-days'], ['DELETE', '/api/partners/' + pa.id]]) assert.equal((await a(m, u, undefined, max)).status, 403);
  assert.equal((await a('GET', '/api/partners', undefined, '')).status, 401);
  assert.equal((await a('DELETE', '/api/partners/' + pa.id)).status, 200); assert.deepEqual((await a('GET', '/api/partner-days')).data, { requests: 0, partners: [], days: [] });
});
