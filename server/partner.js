// Partner-Verknüpfung: belegte Tage als Kalender-Link (iCal) freigeben und fremde Kalender einlesen.
// Hinaus gehen nur Tag, ganzer/halber Tag und (wenn erlaubt) die Art der Arbeit. Ohne Abhängigkeiten.
'use strict';
const crypto = require('node:crypto');
const dns = require('node:dns');
const https = require('node:https');
const http = require('node:http');
const net = require('node:net');

const TZ = 'Europe/Vienna', DAY = 864e5, NOON = 12 * 60, AM_END = 13 * 60;
const isoOf = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => isoOf(Date.parse(iso + 'T00:00:00Z') + n * DAY);
// halber Tag: endet bis 13 Uhr = Vormittag, beginnt ab 12 Uhr = Nachmittag, sonst ganzer Tag
const partOf = (startMin, endMin) => endMin <= AM_END ? 'am' : startMin >= NOON ? 'pm' : 'full';
const toMin = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);

// [{date, part, kind}] zusammenfassen: gleiche Art am selben Tag nur einmal, Vormittag + Nachmittag = ganzer Tag
function mergeDays(list) {
  const map = new Map();
  for (const x of list) {
    const k = x.date + '|' + x.kind;
    if (!map.has(k)) map.set(k, { date: x.date, kind: x.kind, parts: new Set() });
    map.get(k).parts.add(x.part);
  }
  return [...map.values()].map(({ date, kind, parts }) => ({ date, part: parts.size > 1 || parts.has('full') ? 'full' : [...parts][0], kind }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}

/* ---------- Freigeben ---------- */
// level 'type' = mit Art der Arbeit, sonst nur „belegt“. Reservierte Termine und Büroarbeit (Angebot schreiben) zählen nicht.
const NOT_SHARED = ['angebot'];
function shareDays(events, level, typeLabel, from, to) {
  return mergeDays(events.filter(ev => ev && ev.status !== 'reserviert' && !NOT_SHARED.includes(ev.type) && ev.date >= from && ev.date <= to)
    .map(ev => ({ date: ev.date, part: partOf(toMin(ev.start), toMin(ev.end)), kind: level === 'type' ? typeLabel(ev.type) : '' })));
}
const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Zeilen höchstens 75 Bytes lang, Umlaute nicht zerteilen
function fold(line) {
  const out = []; let cur = '', size = 0;
  for (const ch of line) { const n = Buffer.byteLength(ch); if (size + n > 73) { out.push(cur); cur = ' '; size = 1; } cur += ch; size += n; }
  return [...out, cur].join('\r\n');
}
const utcStamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
function toIcs(days, company, seed) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gewerkplan//Partner 1//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + icsText(company || 'Partner'), 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  const stamp = utcStamp(Date.now());
  for (const d of days) {
    const uid = crypto.createHash('sha256').update([seed, d.date, d.kind].join('|')).digest('hex').slice(0, 32);
    const day = d.date.replace(/-/g, '');
    L.push('BEGIN:VEVENT', `UID:${uid}@gewerkplan`, 'DTSTAMP:' + stamp);
    if (d.part === 'full') L.push('DTSTART;VALUE=DATE:' + day, 'DTEND;VALUE=DATE:' + addDays(d.date, 1).replace(/-/g, ''));
    else { // Platzhalter für den halben Tag, nicht die echte Uhrzeit
      const [a, b] = d.part === 'am' ? ['08:00', '12:00'] : ['13:00', '17:00'];
      L.push('DTSTART:' + utcStamp(wallToUtc(Date.parse(`${d.date}T${a}:00Z`), TZ)), 'DTEND:' + utcStamp(wallToUtc(Date.parse(`${d.date}T${b}:00Z`), TZ)));
    }
    L.push('SUMMARY:' + icsText([company, d.kind || 'belegt'].filter(Boolean).join(': ')), 'X-GEWERKPLAN-PART:' + d.part.toUpperCase());
    if (d.kind) L.push('X-GEWERKPLAN-KIND:' + icsText(d.kind));
    L.push('TRANSP:OPAQUE', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

/* ---------- Zeitzonen: „Wanduhr“ als Millisekunden, als wäre sie UTC ---------- */
const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) fmtCache.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  return fmtCache.get(tz);
}
function utcToWall(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(ms).map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
function wallToUtc(wall, tz) {
  let ms = wall - (utcToWall(wall, tz) - wall);
  return wall - (utcToWall(ms, tz) - ms);
}
// Outlook nennt Zeitzonen anders; unbekannte gelten als unsere
const WIN_TZ = { 'GMT Standard Time': 'Europe/London', 'UTC': 'UTC', 'FLE Standard Time': 'Europe/Helsinki', 'GTB Standard Time': 'Europe/Bucharest', 'Turkey Standard Time': 'Europe/Istanbul', 'Eastern Standard Time': 'America/New_York', 'Pacific Standard Time': 'America/Los_Angeles' };
function zone(tzid) {
  if (!tzid) return TZ;
  const id = WIN_TZ[tzid] || tzid;
  if (fmtCache.size > 100) return TZ;
  try { fmt(id); return id; } catch { return TZ; }
}

/* ---------- Einlesen ---------- */
function parseLine(line) {
  const m = line.match(/^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^;:"]*))*):(.*)$/);
  if (!m) return null;
  const params = {};
  for (const x of m[2].matchAll(/;([A-Za-z0-9-]+)=("[^"]*"|[^;:"]*)/g)) params[x[1].toUpperCase()] = x[2].replace(/^"|"$/g, '');
  return { name: m[1].toUpperCase(), params, value: m[3] };
}
const unText = s => String(s || '').replace(/\\([nN\\;,])/g, (_, c) => /n/i.test(c) ? ' ' : c).trim();
// Wert → { wall, tz, date } (date = ganztägig)
function parseTime(value, params) {
  const m = String(value).trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/); if (!m) return null;
  const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return Number.isFinite(wall) ? { wall, tz: m[7] ? 'UTC' : zone(params?.TZID), date: !m[4] } : null;
}
function parseDuration(s) {
  const m = String(s || '').match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  return m ? (+(m[1] || 0) * 7 + +(m[2] || 0)) * DAY + (+(m[3] || 0) * 3600 + +(m[4] || 0) * 60 + +(m[5] || 0)) * 1000 : 0;
}
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
// Wiederholungen: Tag für Tag prüfen. Liefert Beginn-Zeiten (Wanduhr) zwischen from und to; budget begrenzt die Rechenzeit.
function expand(start, rule, from, to, budget) {
  const R = Object.fromEntries(rule.split(';').map(x => x.split('=')).filter(x => x[1]).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]));
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(R.FREQ)) return start.wall >= from && start.wall <= to ? [start.wall] : [];
  const every = Math.max(1, parseInt(R.INTERVAL) || 1), count = parseInt(R.COUNT) || 0;
  const u = R.UNTIL && parseTime(R.UNTIL, {});
  const until = u ? (u.date ? u.wall + DAY - 1 : u.tz === 'UTC' ? utcToWall(u.wall, start.tz) : u.wall) : Infinity;
  const byDay = (R.BYDAY || '').split(',').map(x => x.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/)).filter(Boolean).map(x => ({ n: +(x[1] || 0), d: WD.indexOf(x[2]) }));
  const nums = k => (R[k] || '').split(',').map(Number).filter(Boolean);
  const byMd = nums('BYMONTHDAY'), byMo = nums('BYMONTH'), byPos = nums('BYSETPOS');
  const day0 = Math.floor(start.wall / DAY) * DAY, time = start.wall - day0, s = new Date(day0);
  const wkst = Math.max(0, WD.indexOf(R.WKST || 'MO')), week = ms => Math.floor((ms / DAY + 4 - wkst) / 7); // 1.1.1970 war ein Donnerstag
  const hitMonth = (d) => { // Tag im Monat passend zu BYDAY/BYMONTHDAY
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(), md = d.getUTCDate();
    if (byMd.length && !byMd.some(n => (n > 0 ? n : last + 1 + n) === md)) return false;
    if (byDay.length && !byDay.some(x => x.d === d.getUTCDay() && (!x.n || (x.n > 0 ? Math.ceil(md / 7) === x.n : Math.ceil((last - md + 1) / 7) === -x.n)))) return false;
    return !!(byMd.length || byDay.length) || md === s.getUTCDate();
  };
  const matches = ms => {
    const d = new Date(ms), mo = (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + d.getUTCMonth() - s.getUTCMonth();
    if (byMo.length && !byMo.includes(d.getUTCMonth() + 1)) return false;
    if (R.FREQ === 'DAILY') return (ms - day0) / DAY % every === 0 && (!byDay.length || byDay.some(x => x.d === d.getUTCDay()));
    if (R.FREQ === 'WEEKLY') return (week(ms) - week(day0)) % every === 0 && (byDay.length ? byDay.some(x => x.d === d.getUTCDay()) : d.getUTCDay() === s.getUTCDay());
    if (R.FREQ === 'YEARLY') { if ((d.getUTCFullYear() - s.getUTCFullYear()) % every || (!byMo.length && d.getUTCMonth() !== s.getUTCMonth())) return false; }
    else if (mo % every) return false;
    if (!hitMonth(d)) return false;
    if (!byPos.length) return true;
    const set = [], y = d.getUTCFullYear(), m = d.getUTCMonth();
    for (let i = 1; ; i++) { const x = new Date(Date.UTC(y, m, i)); if (x.getUTCMonth() !== m) break; if (hitMonth(x)) set.push(i); }
    return byPos.some(p => set.at(p > 0 ? p - 1 : p) === d.getUTCDate());
  };
  const out = []; let n = 0;
  // mit COUNT muss ab dem ersten Termin gezählt werden, sonst reicht der gewünschte Zeitraum
  for (let ms = count ? day0 : Math.max(day0, Math.floor(from / DAY) * DAY); ms <= to && ms + time <= until; ms += DAY) {
    if (budget.left-- <= 0) break;
    if (ms !== day0 && !matches(ms)) continue; // der erste Termin zählt immer
    if (count && ++n > count) break;
    if (ms + time >= from) out.push(ms + time);
  }
  return out;
}
// iCal-Text → [{date, part, kind}] im Zeitraum. withTitle: bei fremden Kalendern den Titel als Art übernehmen.
function parseIcs(text, from, to, withTitle) {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new Error('Unter diesem Link liegt kein Kalender.');
  const events = []; let cur = null, inner = 0;
  for (const raw of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const l = parseLine(raw); if (!l) continue;
    if (l.name === 'BEGIN') { if (cur) inner++; else if (l.value.trim().toUpperCase() === 'VEVENT') cur = { ex: [] }; continue; }
    if (l.name === 'END') { if (inner) inner--; else if (cur) { if (events.length < 20000) events.push(cur); cur = null; } continue; }
    if (!cur || inner) continue;
    if (l.name === 'EXDATE') for (const v of l.value.split(',')) cur.ex.push(parseTime(v, l.params)); else cur[l.name] = l;
  }
  const lo = Date.parse(from + 'T00:00:00Z'), hi = Date.parse(to + 'T23:59:59Z'), budget = { left: 1500000 };
  const val = (e, k) => e[k]?.value?.trim() || '';
  const local = (wall, t) => t.date || t.tz === TZ ? wall : utcToWall(wallToUtc(wall, t.tz), TZ);
  // einzeln verschobene Termine einer Serie ersetzen den ursprünglichen
  const moved = new Set();
  for (const e of events) if (e['RECURRENCE-ID']) { const t = parseTime(e['RECURRENCE-ID'].value, e['RECURRENCE-ID'].params); if (t) moved.add(val(e, 'UID') + '|' + local(t.wall, t)); }
  const out = [];
  for (const e of events) {
    if (/^CANCELLED$/i.test(val(e, 'STATUS')) || /^TRANSPARENT$/i.test(val(e, 'TRANSP')) || /^FREE$/i.test(val(e, 'X-MICROSOFT-CDO-BUSYSTATUS'))) continue;
    const st = e.DTSTART && parseTime(e.DTSTART.value, e.DTSTART.params); if (!st) continue;
    const en = e.DTEND && parseTime(e.DTEND.value, e.DTEND.params);
    let len = en ? (st.date || en.tz === st.tz ? en.wall - st.wall : wallToUtc(en.wall, en.tz) - wallToUtc(st.wall, st.tz)) : parseDuration(val(e, 'DURATION'));
    if (!(len > 0)) len = st.date ? DAY : 60000;
    len = Math.min(len, 400 * DAY);
    const gp = val(e, 'X-GEWERKPLAN-PART').toLowerCase(), own = ['full', 'am', 'pm'].includes(gp);
    const kind = (own ? unText(val(e, 'X-GEWERKPLAN-KIND')) : withTitle ? unText(val(e, 'SUMMARY')) : '').slice(0, 60);
    const single = e['RECURRENCE-ID'] || !e.RRULE;
    const starts = single ? [st.wall] : expand(st, e.RRULE.value, lo - len - DAY, hi + DAY, budget);
    const ex = new Set(e.ex.filter(Boolean).map(x => x.date ? isoOf(x.wall) : local(x.wall, x)));
    for (const w of starts) {
      const a = local(w, st), b = a + len;
      if (!single && (ex.has(a) || ex.has(isoOf(a)) || moved.has(val(e, 'UID') + '|' + a))) continue;
      for (let d = Math.max(Math.floor(a / DAY) * DAY, lo); d < b && d <= hi; d += DAY) {
        out.push({ date: isoOf(d), kind, part: own ? gp : st.date ? 'full' : partOf(Math.max(0, (a - d) / 60000), Math.min(1440, (b - d) / 60000)) });
        if (out.length > 200000) return mergeDays(out);
      }
    }
  }
  return mergeDays(out);
}

/* ---------- Abholen ---------- */
// Nur öffentliche Adressen über https: der Link kommt von außen und darf nicht ins interne Netz führen
const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, n, 'ipv4');
const isPublicIp = ip => net.isIPv4(ip) ? !blocked.check(ip, 'ipv4') : /^[23][0-9a-f]{3}:/i.test(ip) && !/^2002:|^2001:0?:/i.test(ip); // IPv6: nur der öffentliche Bereich
function safeLookup(host, opt, cb) {
  dns.lookup(host, { ...opt, all: true }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter(x => isPublicIp(x.address));
    if (!ok.length) return cb(new Error('Adresse nicht erlaubt'));
    if (opt.all) cb(null, ok); else cb(null, ok[0].address, ok[0].family);
  });
}
const TEST = process.env.PARTNER_TEST === '1'; // nur für Tests: http und eigener Rechner erlaubt
function cleanFeedUrl(s) {
  let u; try { u = new URL(String(s || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { throw new Error('Das ist kein gültiger Link.'); }
  if (TEST && u.protocol === 'http:') return u.href;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' || u.port || u.username || u.password || (net.isIP(host) && !isPublicIp(host))) throw new Error('Bitte einen Kalender-Link eintragen, der mit https:// beginnt.');
  if (u.href.length > 2000) throw new Error('Der Link ist zu lang.');
  return u.href;
}
function fetchIcs(link, hops = 3) {
  return new Promise((resolve, reject) => {
    const u = new URL(cleanFeedUrl(link));
    const req = (u.protocol === 'http:' ? http : https).get(u, { ...(TEST ? {} : { lookup: safeLookup }), headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': 'Gewerkplan' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); clearTimeout(timer);
        if (!hops) return reject(new Error('Der Link leitet zu oft weiter.'));
        let next; try { next = new URL(res.headers.location, u).href; } catch { return reject(new Error('Der Link leitet falsch weiter.')); }
        return fetchIcs(next, hops - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); clearTimeout(timer); return reject(new Error([401, 403, 404, 410].includes(res.statusCode) ? 'Der Link gilt nicht mehr oder ist nicht freigegeben.' : `Der Kalender antwortet nicht richtig (${res.statusCode}).`)); }
      const chunks = []; let size = 0;
      res.on('data', c => { size += c.length; if (size > 5 * 1024 * 1024) req.destroy(new Error('Der Kalender ist zu groß.')); else chunks.push(c); });
      res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('Der Kalender antwortet nicht.')), 15000);
    req.on('error', err => { clearTimeout(timer); reject(err.code ? new Error('Der Kalender ist nicht erreichbar.') : err); });
  });
}

module.exports = { shareDays, toIcs, parseIcs, fetchIcs, cleanFeedUrl, mergeDays, isPublicIp, addDays };
