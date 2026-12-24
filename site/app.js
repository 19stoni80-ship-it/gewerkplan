'use strict';

/* ---------- Konfiguration ---------- */
// Zusatzfelder je Terminart. map: true = Klick öffnet Google Maps
const FIELDS = {
  customer:    { label: 'Kunde', type: 'text' },
  phone:       { label: 'Telefonnummer', type: 'tel' },
  address:     { label: 'Adresse', type: 'text', map: true },
  fromAddress: { label: 'Adresse von', type: 'text', map: true },
  toAddress:   { label: 'Adresse nach', type: 'text', map: true },
};
// Zugang zu einer Adresse (Stockwerk, Lift, …) – für Räumung einmal, für Übersiedlung je für „von“ und „nach“
const FLOORS = ['Keller', 'Erdgeschoss', 'Hochparterre', 'Mezzanin', ...Array.from({ length: 10 }, (_, i) => `${i + 1}. Stock`), 'Dachgeschoss'];
const LIFTS = ['Ja', 'Nein', 'Ja, aber klein (keine Möbel)'];
function accessFields(prefix, suffix) {
  const k = n => prefix ? prefix + n[0].toUpperCase() + n.slice(1) : n;
  FIELDS[k('floor')]     = { label: 'Stockwerk' + suffix, type: 'select', options: FLOORS, half: true };
  FIELDS[k('lift')]      = { label: 'Lift' + suffix, type: 'select', options: LIFTS, half: true };
  FIELDS[k('carry')]     = { label: 'Trageweg LKW → Haustür' + suffix, type: 'select', options: ['bis 10 m', '10 bis 30 m', 'über 30 m'], half: true };
  FIELDS[k('noParking')] = { label: 'Halteverbotszone nötig' + suffix, type: 'select', options: ['Ja', 'Nein'], half: true };
  FIELDS[k('access')]    = { label: 'Bemerkung zum Zugang' + suffix, type: 'text', placeholder: 'z. B. enges Stiegenhaus, Hof nur über Durchfahrt' };
  return [[k('floor'), true], [k('lift'), true], [k('carry'), false], [k('noParking'), false], [k('access'), false]];
}
const ACCESS = accessFields('', '');
const ACCESS_FROM = accessFields('from', ' (von)');
const ACCESS_TO = accessFields('to', ' (nach)');
FIELDS.fromAddress.heading = 'Auszug (von)';
FIELDS.toAddress.heading = 'Einzug (nach)';
const floorLevel = f => ({ Keller: -1, Erdgeschoss: 0, Hochparterre: 0, Mezzanin: 1, Dachgeschoss: 99 }[f] ?? (parseInt(f) || 0));
// „3. Stock · kein Lift ⚠️“
function accessShort(floor, lift) {
  if (!floor && !lift) return '';
  const noLift = lift === 'Nein' || (lift || '').startsWith('Ja, aber klein');
  const liftTxt = lift === 'Ja' ? 'Lift' : lift === 'Nein' ? 'kein Lift' : lift ? 'kleiner Lift' : '';
  const warn = noLift && floorLevel(floor) >= 2 ? ' ⚠️' : '';
  return [floor, liftTxt].filter(Boolean).join(' · ') + warn;
}
// fields: [Feld, Pflicht?]
const CUSTOMER = [['customer', true], ['address', true], ['phone', false]];
const CUSTOMER_PHONE = [['customer', true], ['address', true], ['phone', true]];
const BUILTIN_TYPES = [
  { id: 'uebersiedlung', name: 'Übersiedlung',      color: '#1f5fa8', fields: [['customer', true], ['fromAddress', true], ...ACCESS_FROM, ['toAddress', true], ...ACCESS_TO, ['phone', true]] },
  { id: 'transport',     name: 'Transport',         color: '#0e7c86', fields: CUSTOMER },
  { id: 'hv',            name: 'Halteverbot aufstellen', color: '#6a3fb5', fields: CUSTOMER },
  { id: 'raeumung',      name: 'Räumungen',         color: '#8a5a2b', fields: [['customer', true], ['address', true], ...ACCESS, ['phone', true]] },
  { id: 'besichtigung',  name: 'Besichtigung',      color: '#1f7a4d', fields: [['customer', true], ['address', true], ...ACCESS.map(([k]) => [k, false]), ['phone', true]] },
  { id: 'angebot',       name: 'Angebot schreiben', color: '#827717', fields: [['customer', true], ['phone', false], ['address', false]] },
  { id: 'lager',         name: 'Lager',             color: '#5f6b7a', fields: [] },
];
const OTHER = { id: '', name: 'Sonstiges', color: '#98a2b3', fields: [['customer', false], ['address', false], ['phone', false]] };
// Felder fest wegen eigener Logik (gleich wie am Server)
const FIXED_FIELD_TYPES = ['uebersiedlung', 'raeumung', 'besichtigung'];
// Einstellungen der Terminarten vom Server: Name, Farbe, Reihenfolge, gelöscht, Felder; dazu eigene Arten
let typeCfg = {};
let ALL_TYPES = BUILTIN_TYPES, TYPES = BUILTIN_TYPES;
// { customer: ''|'opt'|'req', place: ''|'address'|'route', placeReq, phone, access } → Felder
function specFields(sp) {
  const out = [];
  if (sp.customer) out.push(['customer', sp.customer === 'req']);
  const opt = list => list.map(([k]) => [k, false]);
  if (sp.place === 'address') out.push(['address', !!sp.placeReq], ...(sp.access ? opt(ACCESS) : []));
  if (sp.place === 'route') out.push(['fromAddress', !!sp.placeReq], ...(sp.access ? opt(ACCESS_FROM) : []), ['toAddress', !!sp.placeReq], ...(sp.access ? opt(ACCESS_TO) : []));
  if (sp.phone) out.push(['phone', sp.phone === 'req']);
  return out;
}
function fieldsSpec(fields) {
  const f = Object.fromEntries(fields), lvl = k => k in f ? (f[k] ? 'req' : 'opt') : '';
  const place = 'fromAddress' in f ? 'route' : 'address' in f ? 'address' : '';
  return { customer: lvl('customer'), place, placeReq: place === 'route' ? !!f.fromAddress : !!f.address, phone: lvl('phone'), access: 'floor' in f || 'fromFloor' in f };
}
function buildTypes() {
  const items = typeCfg.items || {};
  const all = BUILTIN_TYPES.map((t, i) => {
    const o = items[t.id] || {};
    return { ...t, name: o.name || t.name, renamed: !!o.name && o.name !== t.name, invoiceName: o.invoiceName || '', color: o.color || t.color, order: o.order ?? i * 10, deleted: !!o.deleted,
      ...(o.spec && !FIXED_FIELD_TYPES.includes(t.id) ? { fields: specFields(o.spec), spec: o.spec } : {}) };
  });
  for (const [id, o] of Object.entries(items)) if (o.custom) all.push({ id, custom: true, name: o.name, invoiceName: o.invoiceName || '', color: o.color, order: o.order || 0, deleted: !!o.deleted, spec: o.spec, fields: specFields(o.spec || {}) });
  ALL_TYPES = all.sort((a, b) => a.order - b.order);
  TYPES = ALL_TYPES.filter(t => !t.deleted);
}
const typeById = id => ALL_TYPES.find(t => t.id === id) || OTHER;
// Abwesenheiten: Mitarbeiter sehen bei anderen nur „abwesend“
const ABS_KIND = { urlaub: ['🌴', 'Urlaub'], krank: ['🤒', 'Krankenstand'], sonstiges: ['📌', 'Abwesend'], abwesend: ['📌', 'Abwesend'] };
const absKind = a => ABS_KIND[a.kind] || ABS_KIND.abwesend;
// gesperrte/gelöschte Mitarbeiter nicht anzeigen; mehrere Einträge am selben Tag: Krankenstand vor Urlaub vor Sonstigem
const ABS_RANK = { krank: 0, urlaub: 1, sonstiges: 2, abwesend: 3 };
const absActive = () => absences.filter(a => typeof a.from === 'string' && typeof a.to === 'string' && typeof a.person === 'string' && settings.people.includes(a.person));
const absOf = (person, iso) => absActive().filter(a => a.person === person && a.from <= iso && a.to >= iso).sort((a, b) => (ABS_RANK[a.kind] ?? 9) - (ABS_RANK[b.kind] ?? 9))[0];
const absOn = iso => [...new Set(absActive().filter(a => a.from <= iso && a.to >= iso).map(a => a.person))].sort((a, b) => a.localeCompare(b)).map(p => absOf(p, iso));
const isAre = list => list.length > 1 ? 'sind' : 'ist';
const absLabel = a => `${absKind(a)[0]} ${a.person} (${absKind(a)[1]})`;
const ALL_FIELDS = Object.keys(FIELDS);
const mapUrl = a => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
const routeUrl = (a, b) => `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(a)}&destination=${encodeURIComponent(b)}`;
// Mitarbeiter eines Termins (ältere Termine hatten nur eine Person)
const isReserved = ev => ev.status === 'reserviert';
const resCls = ev => isReserved(ev) ? ' reserved' : '';
const staff = ev => Array.isArray(ev.people) && ev.people.length ? ev.people : (ev.person ? [ev.person] : []);
function eventTitle(ev) {
  if (ev.customer) return ev.customer;
  return ev.note?.split('\n')[0] || typeById(ev.type).name;
}
function eventPlace(ev) {
  const withAccess = (a, f, l) => { const x = accessShort(f, l); return x ? `${a} (${x})` : a; };
  if (ev.fromAddress) return `${withAccess(ev.fromAddress, ev.fromFloor, ev.fromLift)} → ${withAccess(ev.toAddress, ev.toFloor, ev.toLift)}`;
  if (ev.address) return withAccess(ev.address, ev.floor, ev.lift);
  return '';
}

/* ---------- Speicher: Termine liegen am Server, hier nur Einstellungen und Zwischenspeicher ---------- */
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('gewerkplan.' + key); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  },
  set(key, value) { localStorage.setItem('gewerkplan.' + key, JSON.stringify(value)); },
};
const cache = store.get('cache', {});
let events = cache.events || [];
let absences = cache.absences || [];
let partnerData = cache.partnerData || { partners: [], days: [] }; // belegte Tage der Partnerfirmen (nur Admins)
typeCfg = cache.typeCfg || {}; buildTypes();
let settings = Object.assign({
  people: cache.people || [],
  remindDay: true, remindDayTime: '18:00',
  remindBefore: true, remindMinutes: 60,
  onlyMine: false, me: '',
}, store.get('settings', {}));
const saveSettings = () => { const { people, me, ...prefs } = settings; store.set('settings', prefs); };

/* ---------- Firmen: Name, Farbe und Logo aus „Meine Firmen“; ein Inhaber kann mehrere haben ---------- */
const NO_FIRM = { id: '', name: '', short: '', color: '', logo: null };
let firms = store.get('firms', []);
const multiFirm = () => firms.length > 1;
const firmOf = x => firms.find(f => f.id === x?.firm) || firms[0] || NO_FIRM; // ohne Angabe: erste Firma
const firmName = f => f.name || 'Firma ohne Namen';
const LEGAL_FORM = /^(gmbh|ges\.?m\.?b\.?h\.?|kg|og|ag|e\.?u\.?|co\.?|und|&)$/i;
const firmShort = f => (f.short || f.name.split(/[\s+-]+/).filter(w => /^[\p{L}\d&]/u.test(w) && !LEGAL_FORM.test(w)).map(w => w[0]).join('').slice(0, 3) || '?').toUpperCase();
const firmColor = f => f.color || DEFAULT_COLOR;
const logoUrl = f => f.logo ? `/api/logo/${f.id}?v=${f.logo}` : 'icon-192.png';
const firmTag = ev => { if (!multiFirm()) return ''; const f = firmOf(ev), c = firmColor(f); return `<span class="firm-tag" style="background:${esc(c)};color:${inkOn(c)}" title="${esc(firmName(f))}">${esc(firmShort(f))}</span>`; };
const firmSel = () => multiFirm() ? $('#filterFirm').value : '';
function fillFirmSelect(sel, all) {
  const keep = sel.value;
  sel.innerHTML = (all ? `<option value="">${esc(all)}</option>` : '') + firms.map(f => `<option value="${esc(f.id)}">${esc(firmName(f))}</option>`).join('');
  sel.value = firms.some(f => f.id === keep) ? keep : all ? '' : firms[0]?.id || '';
}
// Kopfzeile und Anmeldung: Logos aller Firmen, oder nur der im Filter gewählten
function showBrand(b) {
  if (b) {
    firms = b.firms || []; store.set('firms', firms);
    const first = !$('#filterFirm').options.length; fillFirmSelect($('#filterFirm'), 'Alle Firmen');
    if (first) { const s = store.get('firmFilter', ''); if (firms.some(f => f.id === s)) $('#filterFirm').value = s; }
  }
  $('#filterFirm').hidden = !multiFirm();
  const sel = firmSel(), named = firms.filter(f => f.name || f.logo), shown = sel ? firms.filter(f => f.id === sel) : named;
  const logos = (list, cls) => { const l = list.filter(f => f.logo); return (l.length ? l : [NO_FIRM]).map(f => `<img src="${esc(logoUrl(f))}" alt="${esc(f.name)}" class="${cls}">`).join(''); };
  $('.brand-logos').innerHTML = logos(shown, 'brand-logo'); $('.login-logos').innerHTML = logos(named, 'login-logo');
  $('#brandName').textContent = shown.map(f => f.name).filter(Boolean).join(' · ') || 'Gewerkplan';
  $('#loginBrand').textContent = named.map(f => f.name).filter(Boolean).join(' · ') || 'Gewerkplan';
  document.title = named[0]?.name ? `${named.map(f => f.name).join(' · ')} – Gewerkplan` : 'Gewerkplan';
}
const loadBrand = () => api('GET', '/api/brand').then(b => { showBrand(b); if (me) render(); }).catch(() => {});

/* ---------- Server-Zugriff ---------- *//* ---------- Server-Zugriff ---------- */
let me = null;      // angemeldeter Mitarbeiter
let users = [];     // alle Mitarbeiter
let tenant = store.get('tenant', null); // Firma dieser Anmeldung { id, code }; null, wenn der Server nur eine Firma führt
async function api(method, url, body, raw, extra = {}) {
  const headers = { 'X-Gewerkplan': '1', ...(tenant ? { 'X-Gewerkplan-Firma': tenant.id } : {}), ...extra };
  if (body !== undefined) headers['Content-Type'] = raw ? (body.type || 'image/jpeg') : 'application/json';
  let r;
  try { r = await fetch(url, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : raw ? body : JSON.stringify(body) }); }
  catch { throw new Error('Keine Verbindung zum Server'); }
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (r.status === 413) throw new Error('Die Datei ist zu groß');
  if (data?.needFirm && me) { me = null; start(); } // Firma gewechselt oder gesperrt
  else if (r.status === 401 && me && !url.endsWith('/login')) { me = null; showLogin('login', 'Bitte neu anmelden.'); }
  if (!r.ok) throw Object.assign(new Error(data?.error || `Fehler ${r.status}`), { status: r.status });
  return data;
}
const cacheData = () => store.set('cache', { events, people: settings.people, typeCfg, absences, partnerData });
async function loadAll() {
  const [u, e, ty, ab] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/events'), api('GET', '/api/types').catch(() => null), api('GET', '/api/absences').catch(() => null)]);
  if (ab) absences = ab.absences || [];
  if (me?.role !== 'admin') partnerData = { partners: [], days: [] };
  else loadPartnerDays().catch(() => {});
  $('#btnCustSide').hidden = $('#btnStatsSide').hidden = me?.role !== 'admin';
  if (me?.role === 'admin') loadCustomers().catch(() => {});
  if (ty) { typeCfg = { items: ty.items || {} }; buildTypes(); }
  if (me?.role === 'admin') api('GET', '/api/retention').then(r => { retentionLive = r.live; }).catch(() => {});
  users = u.users;
  settings.people = users.filter(x => x.active).map(x => x.name);
  settings.me = me.name;
  events = e.events;
  cacheData(); refreshSelects(); render(); checkReminders(); openFromHash(true);
  if (pushChecked !== me.id) { pushChecked = me.id; pushCheck(); } // je angemeldeter Person einmal prüfen
}
const anyDialogOpen = () => !!document.querySelector('dialog[open]');
setInterval(() => { if (me && !document.hidden && !anyDialogOpen()) loadAll().catch(() => {}); }, 30000);

/* ---------- Datums-Helfer ---------- */
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const startOfWeek = d => addDays(d, -((d.getDay() + 6) % 7)); // Montag
const fmtLong = d => d.toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtShort = d => d.toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric' });
const fmtMonth = d => d.toLocaleDateString('de-AT', { month: 'long', year: 'numeric' });
const todayIso = () => isoDate(new Date());
const eventStart = ev => new Date(`${ev.date}T${ev.start}`);

/* ---------- Zustand ---------- */
let view = 'day';
let cursor = new Date(); cursor.setHours(0, 0, 0, 0);
const $ = sel => document.querySelector(sel);
// Logo nicht ladbar (z. B. offline): Standardbild
for (const box of ['.brand-logos', '.login-logos']) $(box).addEventListener('error', e => { if (!e.target.src.endsWith('icon-192.png')) e.target.src = 'icon-192.png'; }, true);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function filtered() {
  const p = $('#filterPerson').value, t = $('#filterType').value;
  const f = firmSel();
  return events.filter(e => (!f || firmOf(e).id === f) && (!p || staff(e).includes(p)) && (!t || (t === '_reserviert' ? isReserved(e) : e.type === t)));
}
function eventsOn(iso, list) {
  return list.filter(e => e.date === iso).sort((a, b) => a.start.localeCompare(b.start));
}

/* ---------- Auswahllisten ---------- */
function fillSelect(sel, items, placeholder) {
  const keep = sel.value;
  sel.innerHTML = (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') +
    items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
}
function refreshSelects() {
  const people = settings.people.map(p => [p, p]);
  const types = TYPES.map(t => [t.id, t.name]);
  // gelöschte Arten im Filter nur, solange es noch Termine damit gibt
  const used = ALL_TYPES.filter(t => t.deleted && events.some(e => e.type === t.id)).map(t => [t.id, t.name + ' (gelöscht)']);
  fillSelect($('#filterPerson'), people, 'Alle Mitarbeiter');
  fillSelect($('#filterType'), [...(me?.role === 'admin' ? [['_reserviert', '? Nur reservierte']] : []), ...types, ...used], 'Alle Terminarten');
  fillSelect($('#formEvent').type, types.length ? types : [['', OTHER.name]]); // alle Arten gelöscht: „Sonstiges“
}

/* ---------- Darstellung ---------- */
function eventHtml(ev) {
  const t = typeById(ev.type);
  const title = eventTitle(ev);
  const meta = [staff(ev).join(', '), eventPlace(ev), ev.photos ? `📷 ${ev.photos}` : '', ev.videos ? `🎥 ${ev.videos}` : '', ev.files ? `📄 ${ev.files}` : ''].filter(Boolean).join(' · ');
  return `<button class="event${resCls(ev)}" style="--c:${t.color}" data-id="${esc(ev.id)}">
    <span class="time">${esc(ev.start)}–${esc(ev.end)}</span>
    <span class="info">${firmTag(ev)}${isReserved(ev) ? '<span class="res-badge">Reserviert</span>' : ''}<span class="badge" style="--c:${t.color}">${esc(t.name)}</span>
      <span class="title">${esc(title)}</span><div class="meta">${esc(meta)}</div></span>
  </button>`;
}
/* Partnerfirmen im Kalender: nur Tag, ganzer/halber Tag und Art, nicht antippbar */
const PART_LONG = { full: 'ganzer Tag', am: 'Vormittag', pm: 'Nachmittag' }, PART_SHORT = { full: '', am: '½ VM ', pm: '½ NM ' };
const partnersOn = iso => partnerData.days.filter(d => d.date === iso).map(d => ({ ...d, p: partnerData.partners.find(p => p.id === d.partner) })).filter(d => d.p);
const partnerText = d => `${d.p.name}: ${d.kind || 'belegt'}, ${PART_LONG[d.part]}`;
// im Kalenderfeld nur das erste Wort des Namens, solange es eindeutig ist
const partnerShort = p => { const w = p.name.split(' ')[0]; return w.length > 2 && partnerData.partners.filter(x => x.name.split(' ')[0] === w).length === 1 ? w : p.name; };
const partnerChip = d => `<span class="p-chip" style="--c:${esc(d.p.color)}" title="${esc(partnerText(d))}">${PART_SHORT[d.part]}${esc(partnerShort(d.p))}: ${esc(d.kind || 'belegt')}</span>`;
const partnerRow = d => `<div class="p-row" style="--c:${esc(d.p.color)}"><span aria-hidden="true">🤝</span><span class="p-name"><b>${esc(d.p.name)}</b> · ${esc(d.kind || 'belegt')}</span><span class="p-part">${PART_LONG[d.part]}</span></div>`;
function renderPartnerLegend() {
  const box = $('#partnerLegend'), ps = partnerData.partners;
  box.hidden = !ps.length;
  box.innerHTML = ps.length ? '<b>Partner:</b>' + ps.map(p => `<span><i style="--c:${esc(p.color)}"></i>${esc(p.name)}</span>`).join('') : '';
}
function dayGroupHtml(d, list, heading) {
  const iso = isoDate(d);
  const evs = eventsOn(iso, list);
  const abs = absOn(iso);
  return `<section class="day-group">
    ${heading ? `<h4 class="${iso === todayIso() ? 'today' : ''}">${esc(heading)}</h4>` : ''}
    ${abs.length ? `<div class="abs-line">${abs.map(a => esc(absLabel(a))).join(' · ')}</div>` : ''}
    ${partnersOn(iso).map(partnerRow).join('')}
    ${evs.length ? evs.map(eventHtml).join('') : '<div class="empty">Keine Termine</div>'}
  </section>`;
}

function render() {
  document.querySelectorAll('.seg button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const list = filtered();
  const v = $('#view');
  renderSidebar(); renderPartnerLegend();
  if (view === 'day') {
    $('#rangeTitle').textContent = fmtLong(cursor);
    v.innerHTML = DESK.matches ? partnersOn(isoDate(cursor)).map(partnerRow).join('') + renderDesktopGrid(list) : dayGroupHtml(cursor, list, '');
  } else if (view === 'week') {
    const s = startOfWeek(cursor), e = addDays(s, 6);
    $('#rangeTitle').textContent = `${s.toLocaleDateString('de-AT')} – ${e.toLocaleDateString('de-AT')}`;
    v.innerHTML = DESK.matches ? renderDesktopGrid(list)
      : [...Array(7)].map((_, i) => { const d = addDays(s, i); return dayGroupHtml(d, list, fmtShort(d)); }).join('');
  } else {
    $('#rangeTitle').textContent = fmtMonth(cursor);
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const s = startOfWeek(first);
    let html = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(d => `<div class="wd">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = addDays(s, i), iso = isoDate(d);
      if (i >= 35 && d.getMonth() !== cursor.getMonth()) break;
      const evs = eventsOn(iso, list);
      const max = DESK.matches ? 4 : 3;
      const abs = absOn(iso);
      const chips = evs.slice(0, max).map(ev => {
        const t = typeById(ev.type);
        return `<span class="chip${resCls(ev)}" style="--c:${t.color}">${firmTag(ev)}${isReserved(ev) ? '? ' : ''}${esc(ev.start)} ${esc(eventTitle(ev))}</span>`;
      }).join('');
      const ps = partnersOn(iso), pMax = DESK.matches ? 3 : 2;
      html += `<button class="cell ${d.getMonth() !== cursor.getMonth() ? 'other' : ''} ${iso === todayIso() ? 'today' : ''}" data-date="${iso}">
        <span class="num">${d.getDate()}</span>${abs.length ? `<span class="abs-chip" title="${esc(abs.map(absLabel).join(', '))}">${esc(abs.map(a => absKind(a)[0] + ' ' + a.person).join(', '))}</span>` : ''}${chips}${evs.length > max ? `<div class="more">+${evs.length - max} weitere</div>` : ''}${ps.slice(0, pMax).map(partnerChip).join('')}${ps.length > pMax ? `<div class="more">+${ps.length - pMax} Partner</div>` : ''}</button>`;
    }
    v.innerHTML = `<div class="month">${html}</div>`;
  }
}

function move(dir) {
  if (view === 'day') cursor = addDays(cursor, dir);
  else if (view === 'week') cursor = addDays(cursor, 7 * dir);
  else cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
  render();
}

/* ---------- Termin-Formular ---------- */
const form = $('#formEvent');
let editingId = null;
let linkFromVisit = null; // Besichtigung, aus der ein neuer Termin erstellt wird
let extraCache = {}; // Zusatzfelder merken, wenn man die Terminart kurz wechselt

function updateExtraFields() {
  const t = typeById(form.type.value);
  const box = form.querySelector('.extra');
  box.querySelectorAll('[name]').forEach(el => extraCache[el.name] = el.value);
  const values = extraCache;
  box.innerHTML = t.fields.map(([k, req]) => {
    const f = FIELDS[k];
    const input = f.type === 'select'
      ? `<select name="${k}"><option value="">Bitte wählen …</option>${f.options.map(o => `<option>${esc(o)}</option>`).join('')}</select>`
      : `<input type="${f.type}" name="${k}" autocomplete="off"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}>`;
    return `${f.heading ? `<h5 class="extra-head">${esc(f.heading)}</h5>` : ''}<label class="${f.half ? 'half' : ''}">${esc(f.label)}${req ? ' *' : ''}${input}</label>`;
  }).join('');
  box.hidden = !t.fields.length;
  if (me?.role === 'admin') box.querySelector('[name=customer]')?.setAttribute('list', 'custList');
  box.querySelectorAll('[name]').forEach(el => { if (values[el.name]) el.value = values[el.name]; });
}
function renderStaff(selected) {
  const names = [...settings.people, ...selected.filter(n => !settings.people.includes(n))];
  $('#staffBox').innerHTML = names.map(n => `<label class="staff-chip"><input type="checkbox" value="${esc(n)}" ${selected.includes(n) ? 'checked' : ''}><span>${esc(n)}</span></label>`).join('')
    || '<span class="hint">Bitte zuerst unter ⚙︎ Einstellungen Mitarbeiter eintragen.</span>';
}
// Abwesende Mitarbeiter am gewählten Tag im Formular kennzeichnen
function markAbsentStaff() {
  const iso = form.date.value;
  for (const l of document.querySelectorAll('#staffBox .staff-chip')) {
    const a = iso && absOf(l.querySelector('input').value, iso);
    l.classList.toggle('absent', !!a);
    l.title = a ? absLabel(a) : '';
    l.querySelector('.abs-mark')?.remove();
    if (a) l.querySelector('span').insertAdjacentHTML('beforeend', `<small class="abs-mark"> ${esc(absKind(a)[0])}</small>`);
  }
}
const checkedStaff = () => [...document.querySelectorAll('#staffBox input:checked')].map(i => i.value);
$('#staffBox').addEventListener('change', () => $('#staffBox').classList.remove('invalid'));
function openForm(ev, preset = {}) {
  editingId = ev?.id || null;
  linkFromVisit = preset.fromVisit || null;
  $('#formTitle').dataset.sub = '';
  refreshSelects();
  $('#formTitle').textContent = ev ? 'Termin bearbeiten' : 'Neuer Termin';
  form.reset();
  const base = ev || { type: TYPES[0]?.id || '', date: isoDate(cursor), start: '08:00', end: '09:00',
    people: settings.me && settings.people.includes(settings.me) ? [settings.me] : [], ...preset };
  // Termin mit gelöschter Art: seine Art bleibt wählbar
  if (base.type != null && ![...form.type.options].some(o => o.value === base.type)) form.type.add(new Option(typeById(base.type).name, base.type));
  for (const k of ['type', 'date', 'start', 'end', 'note']) form[k].value = base[k] || '';
  form.status.value = base.status || '';
  // Firma: bei neuen Terminen nur vorgewählt, wenn sie eindeutig ist (Filter oder Besichtigung), sonst bewusst wählen
  $('#firmField').hidden = !multiFirm(); $('#firmBox').classList.remove('invalid');
  const fid = ev || preset.firm ? firmOf(base).id : firmSel(), lock = ev && me?.role !== 'admin';
  $('#firmBox').innerHTML = multiFirm() ? firms.map(f => `<label><input type="radio" name="firm" value="${esc(f.id)}"${f.id === fid ? ' checked' : ''}${lock ? ' disabled' : ''}><span>${esc(firmName(f))}</span></label>`).join('') : '';
  $('#formEvent .status-field').hidden = me?.role !== 'admin'; // Reserviert/Fix nur für Admins
  renderStaff(ev ? staff(ev) : base.people);
  markAbsentStaff();
  form.querySelector('.extra').innerHTML = '';
  extraCache = {}; delete form.dataset.custPick;
  updateExtraFields();
  form.querySelectorAll('.extra [name]').forEach(el => el.value = base[el.name] || '');
  form.querySelectorAll('.invalid').forEach(el => el.classList.remove('invalid'));
  $('#formError').hidden = true;
  $('#btnDelete').hidden = !ev || me?.role !== 'admin';
  formEventId = ev?.id || newId(); formIsNew = !ev;
  renderFormPhotos(); renderFormFiles(); renderFormVideos();
  $('#dlgEvent').showModal();
}
function validate() {
  const t = typeById(form.type.value);
  const required = [...(TYPES.length ? ['type'] : []), 'date', 'start', 'end', ...t.fields.filter(([, r]) => r).map(([k]) => k)];
  const missing = [];
  form.querySelectorAll('.invalid').forEach(el => el.classList.remove('invalid'));
  for (const k of required) {
    if (!form[k].value.trim()) { form[k].classList.add('invalid'); missing.push(form[k].closest('label').firstChild.textContent.replace('*', '').trim()); }
  }
  const box = $('#staffBox');
  box.classList.remove('invalid');
  if (!checkedStaff().length) { box.classList.add('invalid'); missing.splice(0, 0, 'Mitarbeiter'); }
  const noFirm = multiFirm() && !form.querySelector('[name=firm]:checked');
  $('#firmBox').classList.toggle('invalid', noFirm); if (noFirm) missing.unshift('Firma');
  const errors = [];
  if (me && me.role !== 'admin' && checkedStaff().length && !checkedStaff().includes(me.name)) {
    box.classList.add('invalid'); errors.push('Du kannst nur Termine speichern, bei denen du selbst eingeteilt bist.');
  }
  if (missing.length) errors.push('Bitte ausfüllen: ' + missing.join(', '));
  if (form.start.value && form.end.value && form.end.value <= form.start.value) {
    form.end.classList.add('invalid'); errors.push('Das Ende muss nach dem Beginn liegen.');
  }
  $('#formError').textContent = errors.join(' ');
  $('#formError').hidden = !errors.length;
  return !errors.length;
}
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (videoUp) { $('#formError').textContent = 'Das Video wird noch hochgeladen. Bitte warten, bis der Balken fertig ist.'; $('#formError').hidden = false; return; }
  if (!validate()) return;
  const away = checkedStaff().map(n => absOf(n, form.date.value)).filter(Boolean);
  if (away.length && !confirm(`${away.map(absLabel).join(', ')} ${isAre(away)} an diesem Tag nicht da. Trotzdem so speichern?`)) return;
  const t = typeById(form.type.value);
  const data = {};
  for (const k of ['type', 'date', 'start', 'end', 'note']) data[k] = form[k].value.trim();
  data.status = form.status.value;
  data.firm = form.querySelector('[name=firm]:checked')?.value || firmOf(events.find(x => x.id === formEventId)).id;
  data.people = checkedStaff();
  data.person = data.people[0]; // für ältere Versionen
  const own = t.fields.map(([k]) => k);
  const old0 = events.find(x => x.id === formEventId);
  // Felder, die bei dieser Art inzwischen entfernt wurden: gespeicherte Werte behalten, solange die Art gleich bleibt
  for (const k of ALL_FIELDS) data[k] = own.includes(k) ? form[k].value.trim() : old0 && old0.type === data.type ? (old0[k] || '') : '';
  if (form.dataset.custPick) data.customerPick = form.dataset.custPick;
  const old = events.find(x => x.id === formEventId);
  const ev = { ...(old || {}), ...data, ...(!old && linkFromVisit ? { fromVisit: linkFromVisit } : {}) };
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    if (!photoType(data.type)) { await deletePhotosOf(formEventId); await deleteVideosOf(formEventId); }
    ev.photos = await photoCount(formEventId);
    const saved = (await api('PUT', '/api/events/' + encodeURIComponent(formEventId), ev)).event;
    const i = events.findIndex(x => x.id === formEventId);
    if (i >= 0) events[i] = saved; else events.push(saved);
    if (old && saved.series && firmOf(old).id !== saved.firm) loadAll().catch(() => {}); // Firma gilt für alle Tage
    cacheData();
    // Kalkulation aus der Besichtigung übernehmen
    if (!old && linkFromVisit && me?.role === 'admin') {
      try { const c = await getCalc(linkFromVisit); if (c && !(await getCalc(formEventId))) await putCalc(formEventId, c); } catch {}
    }
  } catch (err) {
    $('#formError').textContent = 'Speichern hat nicht geklappt: ' + err.message; $('#formError').hidden = false;
    return;
  } finally { btn.disabled = false; }
  formIsNew = false; // gespeichert: Fotos behalten
  $('#dlgEvent').close();
  cursor = parseDate(data.date);
  render();
});
form.date.addEventListener('change', markAbsentStaff);
form.type.addEventListener('change', () => { updateExtraFields(); renderFormPhotos(); renderFormVideos(); });
// Neuer Termin abgebrochen: dabei aufgenommene Fotos wieder entfernen
// Schließen während eines Uploads: nachfragen, dann Upload abbrechen und Reste löschen
const okToLeaveUpload = () => !videoUp || confirm('Das Video wird noch hochgeladen. Abbrechen und schließen?');
$('#dlgEvent').addEventListener('cancel', e => { if (!okToLeaveUpload()) e.preventDefault(); });
$('#dlgEvent').addEventListener('close', () => { abortVideoUpload(); if (formIsNew) { deletePhotosOf(formEventId).catch(() => {}); deleteFilesOf(formEventId).catch(() => {}); deleteVideosOf(formEventId).catch(() => {}); formIsNew = false; } });
form.addEventListener('input', e => e.target.classList.remove('invalid'));
$('#btnCancel').onclick = () => { if (okToLeaveUpload()) $('#dlgEvent').close(); };
// Termine am Server löschen (Fotos und PDFs löscht der Server mit)
async function deleteEvents(ids) {
  for (const id of ids) {
    await api('DELETE', '/api/events/' + encodeURIComponent(id));
    events = events.filter(x => x.id !== id);
  }
  cacheData(); render();
}
const visitWarning = id => { const n = events.filter(x => x.fromVisit === id).length;
  return n ? `\n\nAchtung: Zu dieser Besichtigung gibt es ${n === 1 ? 'einen Folgetermin' : n + ' Folgetermine'}. Fotos, Videos, PDFs, Kalkulation und Angebot der Besichtigung sind dann auch dort weg.` : ''; };
// Einziger Auftrag zu einer Besichtigung: deren Fotos und Videos gehen beim Löschen mit
let retentionLive = false;
const followWarning = id => { const ev = events.find(x => x.id === id);
  if (!retentionLive || !ev?.fromVisit || !isOrder(ev.type)) return '';
  const others = events.filter(x => x.fromVisit === ev.fromVisit && x.id !== id && isOrder(x.type)).length;
  return others ? '' : '\n\nHinweis: Das ist der einzige Auftrag zu dieser Besichtigung. Fotos und Videos der Besichtigung werden dann ebenfalls gelöscht.'; };
const rootWarning = (id, others) => others ? ` Die Fotos und PDFs liegen bei diesem ersten Tag und verschwinden dann auch bei den ${others} anderen Tagen.` : '';
$('#btnDelete').onclick = async () => {
  if (!editingId) return;
  const others = events.filter(x => x.series === editingId && x.id !== editingId).length;
  if (!confirm((others ? 'Diesen Tag wirklich löschen?' : 'Diesen Termin wirklich löschen?') + rootWarning(editingId, others) + visitWarning(editingId) + followWarning(editingId))) return;
  try { await deleteEvents([editingId]); }
  catch (err) { $('#formError').textContent = 'Löschen hat nicht geklappt: ' + err.message; $('#formError').hidden = false; return; }
  $('#dlgEvent').close();
};


/* ---------- Fotos (am Server) ---------- */
const PHOTO_TYPES = ['uebersiedlung', 'raeumung', 'besichtigung'];
const photoType = id => PHOTO_TYPES.includes(id) || !!typeById(id).custom; // eigene Arten: Fotos und Videos erlaubt
const photoUrl = id => '/api/photos/' + encodeURIComponent(id);
const photosOf = async eventId => (await api('GET', `/api/events/${encodeURIComponent(eventId)}/photos`)).photos;
const putPhoto = (eventId, blob) => api('POST', `/api/events/${encodeURIComponent(eventId)}/photos`, blob, true);
const deletePhoto = id => api('DELETE', photoUrl(id));
async function deletePhotosOf(eventId) { for (const ph of await photosOf(eventId)) await deletePhoto(ph.id); }
const newId = () => crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
// Alte Fotos, die vor dem Login nur auf dem Gerät lagen (für das Hochladen)
function localPhotoDb() {
  return new Promise(res => {
    const r = indexedDB.open('gewerkplan-fotos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('eventId', 'eventId');
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  });
}
async function localPhotos() {
  const db = await localPhotoDb(); if (!db) return [];
  return new Promise(res => { const q = db.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
}
// Foto verkleinern: lange Seite max. 1600 px, JPEG
async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.75));
}

// Im Formular: Fotos werden sofort unter der (ggf. neuen) Termin-ID gespeichert
let formEventId = null, formIsNew = false;
async function renderFormPhotos() {
  const box = $('#photoBox');
  const show = photoType(form.type.value);
  box.hidden = !show; if (!show) return;
  let list = [];
  try { list = await photosOf(formEventId); } catch {}
  box.querySelector('.thumbs').innerHTML = list.map(ph =>
    `<span class="thumb"><img src="${photoUrl(ph.id)}" alt="Foto" loading="lazy" data-photo="${ph.id}"><button type="button" class="thumb-del" data-del="${ph.id}" aria-label="Foto löschen">×</button></span>`).join('')
    || '<span class="hint">Noch keine Fotos.</span>';
}
async function addPhotos(files) {
  const box = $('#photoBox'); box.classList.add('busy');
  try {
    for (const f of files) await putPhoto(formEventId, await shrink(f));
  } catch (err) { alert('Das Foto konnte nicht gespeichert werden: ' + err.message); }
  box.classList.remove('busy');
  renderFormPhotos();
}
$('#photoCamera').onchange = e => { addPhotos([...e.target.files]); e.target.value = ''; };
$('#photoGallery').onchange = e => { addPhotos([...e.target.files]); e.target.value = ''; };
$('#photoBox').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]');
  if (del) { if (confirm('Dieses Foto löschen?')) { await deletePhoto(del.dataset.del); renderFormPhotos(); } return; }
  const img = e.target.closest('[data-photo]'); if (img) showPhoto(img);
});
// Foto-Galerie: wischen (Handy), Pfeiltasten oder Pfeil-Knöpfe (PC)
let gallery = [], galleryIdx = 0;
function showPhoto(img) {
  const box = img.closest('.thumbs');
  gallery = box ? [...box.querySelectorAll('img[data-photo]')].map(x => x.src) : [img.src];
  galleryIdx = Math.max(0, gallery.indexOf(img.src));
  showGallery();
  if (!$('#dlgPhoto').open) $('#dlgPhoto').showModal();
}
function showGallery() {
  $('#photoBig').src = gallery[galleryIdx];
  const many = gallery.length > 1;
  $('#photoPrev').hidden = $('#photoNext').hidden = !many;
  $('#photoCount').textContent = many ? `${galleryIdx + 1} / ${gallery.length}` : '';
}
function stepPhoto(d) { if (gallery.length < 2) return; galleryIdx = (galleryIdx + d + gallery.length) % gallery.length; showGallery(); }
$('#photoPrev').onclick = e => { e.stopPropagation(); stepPhoto(-1); };
$('#photoNext').onclick = e => { e.stopPropagation(); stepPhoto(1); };
$('#photoClose').onclick = e => { e.stopPropagation(); $('#dlgPhoto').close(); };
// Klick neben das Foto schließt, Klick aufs Foto nicht
$('#dlgPhoto').onclick = e => { if (e.target === $('#dlgPhoto') || e.target.classList.contains('photo-stage')) $('#dlgPhoto').close(); };
document.addEventListener('keydown', e => {
  if (!$('#dlgPhoto').open) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); stepPhoto(-1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); stepPhoto(1); }
});
let touchX = null, touchY = null;
$('#dlgPhoto').addEventListener('touchstart', e => { if (e.touches.length === 1) { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; } }, { passive: true });
$('#dlgPhoto').addEventListener('touchend', e => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) stepPhoto(dx < 0 ? 1 : -1);
});
// Wann werden diese Fotos/Videos automatisch gelöscht?
function keepHint(list, what) {
  if (!list.length || list.some(x => !('deleteAt' in x))) return ''; // Probebetrieb: nichts ankündigen
  const ds = list.map(x => x.deleteAt);
  if (ds.some(d => d == null)) return list.length ? `<div class="keep-hint">${what} bleiben gespeichert, solange der Folgetermin reserviert ist.</div>` : '';
  const d = Math.min(...ds);
  return `<div class="keep-hint">🗓 ${what} werden ${d <= Date.now() ? 'beim nächsten Durchlauf' : 'ab ' + new Date(d).toLocaleDateString('de-AT')} automatisch gelöscht.</div>`;
}
$('#detailBody').addEventListener('click', async e => {
  if (!e.target.closest('#btnNoOrder')) return;
  const ev = events.find(x => x.id === detailId); if (!ev) return;
  if (!confirm(`Kein Auftrag von ${eventTitle(ev)}?\n\nAlle Fotos und Videos dieser Besichtigung werden sofort und endgültig gelöscht. Termin, Kalkulation, Angebot und PDFs bleiben.`)) return;
  try { await api('POST', `/api/events/${encodeURIComponent(ev.id)}/no-order`); await loadAll(); openDetail(ev.id); }
  catch (err) { alert('Löschen hat nicht geklappt: ' + err.message); }
});
// Einstellungen: automatisches Löschen (Probebetrieb oder eingeschaltet)
async function renderRetention() {
  const box = $('#retentionBox'); box.hidden = me?.role !== 'admin'; if (box.hidden) return;
  try {
    const r = await api('GET', '/api/retention'); retentionLive = r.live;
    const due = `${r.due.photos} Fotos und ${r.due.videos} Videos`;
    $('#retentionBadge').textContent = r.live ? '● Eingeschaltet' : '● Probebetrieb';
    $('#retentionBadge').className = 'status-badge ' + (r.live ? 'on' : 'trial');
    $('#retentionInfo').innerHTML = r.live ? `Fällige Fotos und Videos werden einmal am Tag endgültig gelöscht. Derzeit fällig: ${due}.` : `Es wird noch nichts gelöscht. Würde jetzt gelöscht: ${due}.`;
    $('#btnRetention').textContent = r.live ? 'Automatisches Löschen ausschalten' : 'Automatisches Löschen einschalten';
    $('#btnRetention').className = '';
    $('#btnRetention').onclick = async () => {
      if (!r.live && !confirm(`Automatisches Löschen einschalten?\n\nDanach löscht der Server einmal am Tag fällige Fotos und Videos endgültig. Jetzt fällig: ${due}.`)) return;
      await api('PUT', '/api/retention', { live: !r.live }); await renderRetention(); syncSetNav();
    };
  } catch { box.hidden = true; }
}
async function photoCount(eventId) { return (await photosOf(eventId)).length; }

/* ---------- Videos: Hochladen in Stücken mit Fortschritt, Abspielen in der App ---------- */
const VIDEO_MAX = 500 * 1024 * 1024;
const videoUrl = id => '/api/videos/' + encodeURIComponent(id);
const videosOf = async eventId => (await api('GET', `/api/events/${encodeURIComponent(eventId)}/videos`)).videos;
const deleteVideo = id => api('DELETE', videoUrl(id));
async function deleteVideosOf(eventId) { for (const v of await videosOf(eventId)) await deleteVideo(v.id); }
const mb = n => (n / 1048576).toLocaleString('de-DE', { maximumFractionDigits: n < 10485760 ? 1 : 0 }) + ' MB';
// Ein Stück mit XMLHttpRequest, damit der Fortschritt innerhalb des Stücks sichtbar ist
// Läuft gerade ein Upload? { eventId, videoId, xhr, cancelled }
let videoUp = null;
function sendChunk(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    if (videoUp) videoUp.xhr = x;
    // Hängt das Mobilnetz 60 Sekunden ohne Fortschritt, abbrechen und neu versuchen
    let dog; const kick = () => { clearTimeout(dog); dog = setTimeout(() => x.abort(), 60000); };
    x.open('PUT', url); x.setRequestHeader('X-Gewerkplan', '1'); x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = e => { kick(); onProgress(e.loaded); };
    x.onload = () => { clearTimeout(dog); let d = null; try { d = JSON.parse(x.responseText); } catch {} x.status < 300 ? resolve(d) : reject(Object.assign(new Error(d?.error || `Fehler ${x.status}`), { status: x.status, data: d })); };
    x.onerror = () => { clearTimeout(dog); reject(new Error('Keine Verbindung zum Server')); };
    x.onabort = () => { clearTimeout(dog); reject(new Error('Verbindung hängt')); };
    kick(); x.send(blob);
  });
}
const UPLOAD_CANCELLED = 'abgebrochen';
function abortVideoUpload() {
  if (!videoUp) return;
  videoUp.cancelled = true; videoUp.xhr?.abort();
  if (videoUp.videoId) deleteVideo(videoUp.videoId).catch(() => {});
  videoUp = null;
}
async function uploadVideo(eventId, file, onProgress) {
  if (file.size > VIDEO_MAX) throw new Error(`Das Video ist ${mb(file.size)} groß, erlaubt sind höchstens ${mb(VIDEO_MAX)} (etwa 3 Minuten).`);
  const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4');
  const up = videoUp;
  const { video, chunk } = await api('POST', `/api/events/${encodeURIComponent(eventId)}/videos`, { size: file.size, type });
  if (up) up.videoId = video.id;
  const stop = () => { if (up?.cancelled) { deleteVideo(video.id).catch(() => {}); throw new Error(UPLOAD_CANCELLED); } };
  stop();
  let pos = 0, tries = 0;
  while (pos < file.size) {
    stop();
    const part = file.slice(pos, pos + chunk);
    try {
      const d = await sendChunk(`${videoUrl(video.id)}/chunk?offset=${pos}`, part, n => onProgress(pos + n, file.size));
      pos = d.received; tries = 0;
    } catch (err) {
      stop();
      if (err.status === 409 && err.data?.received !== undefined) { pos = err.data.received; continue; }
      if (++tries > 5) { deleteVideo(video.id).catch(() => {}); throw err; }
      await new Promise(r => setTimeout(r, 1500 * tries)); // kurz warten, dann dort weitermachen, wo der Server steht
      try { pos = (await api('GET', `${videoUrl(video.id)}/status`)).received; } catch {}
    }
    onProgress(pos, file.size);
  }
  stop();
  return (await api('POST', `${videoUrl(video.id)}/finish`)).video;
}
const videoTile = (v, del) => `<span class="thumb video-thumb" data-video="${v.id}"><video src="${videoUrl(v.id)}#t=0.5" preload="metadata" muted playsinline></video><b class="play">▶</b>
  <small>${mb(v.size)}</small>${del ? `<button type="button" class="thumb-del" data-vdel="${v.id}" aria-label="Video löschen">×</button>` : ''}</span>`;
async function renderFormVideos() {
  const box = $('#videoBox');
  const show = photoType(form.type.value);
  box.hidden = !show; if (!show) return;
  let list = [];
  try { list = await videosOf(formEventId); } catch {}
  box.querySelector('.thumbs').innerHTML = list.map(v => videoTile(v, true)).join('') || '<span class="hint">Noch keine Videos.</span>';
}
async function addVideos(files) {
  const box = $('#videoBox'), bar = $('#videoProgress');
  const eventId = formEventId; // fest: auch wenn inzwischen ein anderer Termin offen ist
  box.classList.add('uploading');
  for (const [i, f] of files.entries()) {
    videoUp = { eventId };
    bar.hidden = false;
    const label = files.length > 1 ? `Video ${i + 1} von ${files.length}: ` : '';
    try {
      await uploadVideo(eventId, f, (done, total) => {
        bar.querySelector('i').style.width = Math.round(done / total * 100) + '%';
        bar.querySelector('span').textContent = `${label}${mb(done)} von ${mb(total)} hochgeladen (${Math.round(done / total * 100)} %). Bitte die App offen lassen.`;
      });
    } catch (err) {
      if (err.message === UPLOAD_CANCELLED) break;
      alert('Das Video konnte nicht gespeichert werden: ' + err.message);
    }
  }
  videoUp = null;
  bar.hidden = true; box.classList.remove('uploading');
  if (formEventId === eventId && $('#dlgEvent').open) renderFormVideos();
}
$('#videoCamera').onchange = e => { addVideos([...e.target.files]); e.target.value = ''; };
$('#videoGallery').onchange = e => { addVideos([...e.target.files]); e.target.value = ''; };
function playVideo(id) {
  const v = $('#videoBig'); v.src = videoUrl(id);
  $('#dlgVideo').showModal(); v.play().catch(() => {});
}
$('#dlgVideo').addEventListener('close', () => { const v = $('#videoBig'); v.pause(); v.removeAttribute('src'); v.load(); });
$('#videoClose').onclick = () => $('#dlgVideo').close();
$('#videoBox').addEventListener('click', async e => {
  const del = e.target.closest('[data-vdel]');
  if (del) { if (confirm('Dieses Video löschen?')) { await deleteVideo(del.dataset.vdel); renderFormVideos(); } return; }
  const t = e.target.closest('[data-video]'); if (t) playVideo(t.dataset.video);
});

/* ---------- PDF-Dateien (am Server, bei allen Terminarten) ---------- */
const fileUrl = (id, download) => '/api/files/' + encodeURIComponent(id) + (download ? '?download=1' : '');
const filesOf = async eventId => (await api('GET', `/api/events/${encodeURIComponent(eventId)}/files`)).files;
const putFile = (eventId, file) => api('POST', `/api/events/${encodeURIComponent(eventId)}/files`, file, true, { 'X-Filename': encodeURIComponent(file.name) });
const deleteFile = id => api('DELETE', fileUrl(id));
async function deleteFilesOf(eventId) { for (const f of await filesOf(eventId)) await deleteFile(f.id); }
const fmtSize = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
const fileItem = (f, del) => `<li class="file-item"><a href="${fileUrl(f.id)}" target="_blank" rel="noopener">📄 <span class="file-name">${esc(f.name)}</span></a>
  <span class="file-size">${fmtSize(f.size)}</span>${del ? `<button type="button" class="file-del" data-delfile="${esc(f.id)}" aria-label="Datei löschen">×</button>` : ''}</li>`;
async function renderFormFiles() {
  let list = [];
  try { list = await filesOf(formEventId); } catch {}
  $('#fileBox .file-list').innerHTML = list.map(f => fileItem(f, true)).join('') || '<li class="hint">Noch keine PDF-Dateien.</li>';
}
async function addFiles(files) {
  const box = $('#fileBox'); box.classList.add('busy');
  for (const f of files) {
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { alert(`„${f.name}“ ist keine PDF-Datei.`); continue; }
    if (f.size > 20 * 1024 * 1024) { alert(`„${f.name}“ ist zu groß (höchstens 20 MB).`); continue; }
    try { await putFile(formEventId, new File([f], f.name, { type: 'application/pdf' })); }
    catch (err) { alert(`„${f.name}“ konnte nicht gespeichert werden: ${err.message}`); }
  }
  box.classList.remove('busy');
  renderFormFiles();
}
$('#fileInput').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#fileBox').addEventListener('click', async e => {
  const del = e.target.closest('[data-delfile]');
  if (del && confirm('Diese PDF-Datei löschen?')) { await deleteFile(del.dataset.delfile); renderFormFiles(); }
});

/* ---------- Details ---------- */
let detailId = null;
async function openDetail(id) {
  const ev = events.find(x => x.id === id); if (!ev) return;
  detailId = id;
  $('#btnDetailDelete').hidden = me?.role !== 'admin';
  const t = typeById(ev.type);
  const sections = [];
  const sec = (title, body, cls = '') => body && sections.push(`<section class="d-sec ${cls}">${title ? `<div class="d-title">${title}</div>` : ''}${body}</section>`);
  const tile = (label, value, wide) => value ? `<div class="d-tile${wide ? ' wide' : ''}"><span>${esc(label)}</span><b>${value}</b></div>` : '';
  const telHref = v => 'tel:' + esc(v.replace(/[^\d+]/g, ''));

  // Kunde mit Telefon
  if (ev.phone || (ev.customer && eventTitle(ev) !== ev.customer)) {
    const nameShown = ev.customer && eventTitle(ev) === ev.customer; // steht schon oben als Überschrift
    sec(nameShown ? 'Telefon' : 'Kunde', (ev.customer && !nameShown ? `<div class="d-big">${esc(ev.customer)}</div>` : '') +
      (ev.phone ? `<a class="d-action" href="${telHref(ev.phone)}">📞 ${esc(ev.phone)}</a>` : ''));
  }
  // Adresse(n) mit Zugang
  const accessTiles = (pre) => {
    const k = n => pre ? pre + n[0].toUpperCase() + n.slice(1) : n;
    const floor = ev[k('floor')], lift = ev[k('lift')];
    const warn = accessShort(floor, lift).endsWith('⚠️')
      ? `<div class="d-warn">⚠️ ${esc(floor)} ${lift === 'Nein' ? 'ohne Lift' : 'nur mit kleinem Lift'}: alles über die Stiege tragen</div>` : '';
    const tiles = tile('Stockwerk', esc(floor || '')) + tile('Lift', esc(lift || '')) + tile('Trageweg LKW → Haustür', esc(ev[k('carry')] || '')) +
      tile('Halteverbot nötig', esc(ev[k('noParking')] || '')) + tile('Bemerkung zum Zugang', esc(ev[k('access')] || ''), true);
    return warn + (tiles ? `<div class="d-tiles">${tiles}</div>` : '');
  };
  const addrBlock = a => `<a class="d-action" href="${mapUrl(a)}" target="_blank" rel="noopener">📍 ${esc(a)}</a>`;
  if (ev.fromAddress || ev.toAddress) {
    if (ev.fromAddress) sec('Auszug (von)', addrBlock(ev.fromAddress) + accessTiles('from'));
    if (ev.toAddress) sec('Einzug (nach)', addrBlock(ev.toAddress) + accessTiles('to'));
    if (ev.fromAddress && ev.toAddress) sec('', `<a class="d-action route" href="${routeUrl(ev.fromAddress, ev.toAddress)}" target="_blank" rel="noopener">🚚 Strecke in Google Maps</a>`, 'tight');
  } else if (ev.address) {
    sec('Adresse', addrBlock(ev.address) + accessTiles(''));
  }
  // Mitarbeiter als Namensschilder
  const team = staff(ev);
  if (team.length) sec('Mitarbeiter', `<div class="d-chips">${team.map(n => `<span class="d-chip${n === settings.me ? ' me' : ''}">${esc(n)}</span>`).join('')}</div>`);
  if (ev.note) sec('Notiz', `<div class="d-note">${esc(ev.note).replace(/\n/g, '<br>')}</div>`);

  // Verknüpfungen
  const links = [];
  const linkTo = x => `<a href="#" class="ev-link" data-id="${esc(x.id)}">${esc(typeById(x.type).name)} am ${esc(parseDate(x.date).toLocaleDateString('de-AT'))} (${esc(x.start)})</a>`;
  const visit = ev.fromVisit && events.find(x => x.id === ev.fromVisit);
  if (visit) links.push(`<div><span class="d-label">Aus Besichtigung</span>${linkTo(visit)}</div>`);
  const followUps = events.filter(x => x.fromVisit === ev.id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  if (followUps.length) links.push(`<div><span class="d-label">Folgetermine</span>${followUps.map(linkTo).join('<br>')}</div>`);
  const days = seriesOf(ev);
  if (days.length > 1) {
    const dayLink = x => x.id === ev.id ? `<span class="d-chip me">${esc(fmtDay(x))}</span>` : `<a href="#" class="ev-link d-chip" data-id="${esc(x.id)}">${esc(fmtDay(x))}</a>`;
    links.push(`<div><span class="d-label">Mehrtägig: Tag ${days.findIndex(x => x.id === ev.id) + 1} von ${days.length}</span><div class="d-chips">${days.map(dayLink).join('')}</div></div>`);
  }
  if (links.length) sec('Zusammenhang', links.join(''));

  const create = ev.type === 'besichtigung' ? `<div class="followup">
      <div class="followup-title">Aus dieser Besichtigung anlegen:</div>
      ${followUpTypes().map(t2 => { const id = t2.id; return `<button type="button" class="followup-btn" data-new="${id}" style="--c:${t2.color}">+ ${esc(t2.name)}</button>`; }).join('')}
    </div>` : '';
  const changed = ev.updatedBy ? `<div class="d-foot">Zuletzt geändert von ${esc(ev.updatedBy)}, ${esc(new Date(ev.updated).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }))}</div>` : '';
  $('#detailBody').innerHTML = `<div class="detail" style="--c:${t.color}">
    <header class="d-head">
      <span class="badge" style="--c:${t.color}">${esc(t.name)}</span>${isReserved(ev) ? ' <span class="res-badge">Reserviert</span>' : ''}
      <h3>${esc(eventTitle(ev))}</h3>
      ${multiFirm() ? `<div class="d-firm">${firmTag(ev)} ${esc(firmName(firmOf(ev)))}</div>` : ''}
      <div class="d-when">📅 ${esc(fmtLong(parseDate(ev.date)))}<br>🕒 ${esc(ev.start)} – ${esc(ev.end)} Uhr</div>
      <button type="button" class="wa-btn d-wa" id="btnDetailWa">📲 Per WhatsApp senden</button>
    </header>
    ${me?.role === 'admin' && ev.type !== 'lager' ? '<div id="calcBox"></div><div id="invoiceBox" class="inv-box"></div>' : ''}
    ${isReserved(ev) && me?.role === 'admin' ? `<div class="res-box"><span>Dieser Termin ist nur <b>reserviert</b> und noch nicht fix zugesagt.</span>
      <button type="button" class="primary" id="btnConfirm">✓ Als fix bestätigen</button></div>` : ''}
    ${sections.join('')}${ev.type !== 'lager' && team.length ? '<section class="d-sec" id="timesBox"></section>' : ''}${!['lager', 'besichtigung', 'angebot'].includes(ev.type) ? '<section class="d-sec" id="protoBox"></section>' : ''}${create}${changed}</div>`;
  $('#dlgDetail').showModal();
  // PDF-Dateien des Termins und ggf. der Besichtigung
  const fileGroups = [[ev.id, 'PDF-Dateien']];
  if (ev.series && ev.series !== ev.id) fileGroups.push([ev.series, 'PDF-Dateien vom ersten Tag']);
  if (ev.fromVisit) fileGroups.push([ev.fromVisit, 'PDF-Dateien der Besichtigung']);
  for (const [id, label] of fileGroups) {
    let list = [];
    try { list = await filesOf(id); } catch {}
    if (!list.length || detailId !== ev.id) continue;
    const anchor = $('#detailBody .detail > .followup') || $('#detailBody .detail > .d-foot');
    (anchor || $('#detailBody .detail')).insertAdjacentHTML(anchor ? 'beforebegin' : 'beforeend', `<div class="detail-photos"><div class="followup-title">${label} (${list.length})</div>
      <ul class="file-list">${list.map(f => fileItem(f, false)).join('')}</ul></div>`);
  }
  if ($('#calcBox')) renderCalcBox(ev);
  if ($('#invoiceBox')) renderInvoiceBox(ev);
  if ($('#timesBox')) renderTimesBox(ev);
  if ($('#protoBox')) renderProtoBox(ev);
  // Videos des Termins und ggf. der Besichtigung
  let ownMedia = 0;
  const vGroups = [[ev.id, 'Videos']];
  if (ev.series && ev.series !== ev.id) vGroups.push([ev.series, 'Videos vom ersten Tag']);
  if (ev.fromVisit) vGroups.push([ev.fromVisit, 'Videos der Besichtigung']);
  for (const [id, label] of vGroups) {
    let list = [];
    try { list = await videosOf(id); } catch {}
    if (id === ev.id) ownMedia += list.length;
    if (!list.length || detailId !== ev.id) continue;
    const anchor = $('#detailBody .detail > .followup') || $('#detailBody .detail > .d-foot');
    (anchor || $('#detailBody .detail')).insertAdjacentHTML(anchor ? 'beforebegin' : 'beforeend', `<div class="detail-photos"><div class="followup-title">${label} (${list.length})</div>
      ${keepHint(list, 'Videos')}<div class="thumbs">${list.map(v => videoTile(v, false)).join('')}</div></div>`);
  }
  // Fotos des Termins und ggf. der Besichtigung
  const groups = [[ev.id, 'Fotos']];
  if (ev.series && ev.series !== ev.id) groups.push([ev.series, 'Fotos vom ersten Tag']);
  if (ev.fromVisit) groups.push([ev.fromVisit, 'Fotos der Besichtigung']);
  for (const [id, label] of groups) {
    let list = [];
    try { list = await photosOf(id); } catch {}
    if (id === ev.id) ownMedia += list.length;
    if (!list.length || detailId !== ev.id) continue;
    const anchor = $('#detailBody .detail > .followup') || $('#detailBody .detail > .d-foot');
    (anchor || $('#detailBody .detail')).insertAdjacentHTML(anchor ? 'beforebegin' : 'beforeend', `<div class="detail-photos"><div class="followup-title">${label} (${list.length})</div>
      ${keepHint(list, 'Fotos')}<div class="thumbs">${list.map(ph => `<span class="thumb"><img src="${photoUrl(ph.id)}" alt="Foto" loading="lazy" data-photo="${ph.id}"></span>`).join('')}</div></div>`);
  }
  // Besichtigung ohne Auftrag: Fotos und Videos sofort löschen (nur Admins)
  if (me?.role === 'admin' && ev.type === 'besichtigung' && ownMedia && detailId === ev.id
    && !events.some(x => x.fromVisit === ev.id && isOrder(x.type))) {
    const anchor = $('#detailBody .detail > .followup') || $('#detailBody .detail > .d-foot');
    (anchor || $('#detailBody .detail')).insertAdjacentHTML(anchor ? 'beforebegin' : 'beforeend',
      '<button type="button" class="danger no-order-btn" id="btnNoOrder">🚫 Kein Auftrag: Fotos und Videos jetzt löschen</button>');
  }
}
$('#btnDetailClose').onclick = () => $('#dlgDetail').close();
// Folgetermin aus Besichtigung: Kundendaten übernehmen
const followUpTypes = () => TYPES.filter(t => !['besichtigung', 'lager'].includes(t.id));
// Auftrag = alles außer Besichtigung, Büro, Lager und Halteverbot (wie am Server)
const isOrder = type => !!type && !['besichtigung', 'angebot', 'lager', 'hv'].includes(type);
function followUpPreset(visit, type) {
  const p = { type, customer: visit.customer, phone: visit.phone, people: staff(visit), fromVisit: visit.id, firm: firmOf(visit).id,
    note: `Aus Besichtigung vom ${parseDate(visit.date).toLocaleDateString('de-AT')}` + (visit.note ? `\n${visit.note}` : '') };
  const acc = ['floor', 'lift', 'carry', 'noParking', 'access'];
  if (typeById(type).fields.some(([k]) => k === 'fromAddress')) {
    p.fromAddress = visit.address;
    acc.forEach(k => p['from' + k[0].toUpperCase() + k.slice(1)] = visit[k]);
  } else {
    p.address = visit.address;
    acc.forEach(k => p[k] = visit[k]);
  }
  if (type === 'angebot') { // nächster Werktag, 30 Minuten
    let d = addDays(parseDate(visit.date), 1);
    while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1);
    Object.assign(p, { date: isoDate(d), start: '09:00', end: '09:30' });
  }
  return p;
}
$('#detailBody').addEventListener('click', async e => {
  if (e.target.closest('#btnConfirm')) {
    const ev = events.find(x => x.id === detailId); if (!ev) return;
    try {
      const saved = (await api('PUT', '/api/events/' + encodeURIComponent(ev.id), { ...ev, status: '' })).event;
      events[events.findIndex(x => x.id === ev.id)] = saved; cacheData(); render(); openDetail(ev.id);
    } catch (err) { alert('Bestätigen hat nicht geklappt: ' + err.message); }
    return;
  }
  const img = e.target.closest('[data-photo]');
  if (img) return showPhoto(img);
  const vid = e.target.closest('[data-video]');
  if (vid) return playVideo(vid.dataset.video);
  const link = e.target.closest('.ev-link');
  if (link) { e.preventDefault(); return openDetail(link.dataset.id); }
  const btn = e.target.closest('[data-new]');
  if (btn) {
    const visit = events.find(x => x.id === detailId);
    const preset = followUpPreset(visit, btn.dataset.new);
    // Entladeadresse aus der Kalkulation der Besichtigung übernehmen
    if (btn.dataset.new === 'uebersiedlung' && me?.role === 'admin') {
      try { const c = await getCalc(visit.id); if (c?.toAddress) Object.assign(preset, { toAddress: c.toAddress, toFloor: c.toFloor || '', toLift: c.toLift || '' }); } catch {}
    }
    $('#dlgDetail').close();
    openForm(null, preset);
    $('#formTitle').textContent = `${typeById(btn.dataset.new).name} aus Besichtigung anlegen`;
  }
});
/* ---------- Termin per WhatsApp an externe Personen ---------- */
// Die App schreibt nur den Text; gesendet wird in WhatsApp selbst. Nichts wird am Server gespeichert.
// Preise, Kalkulation, Angebote, Rechnungen, Fotos und Dateien kommen nie in den Text.
let waEv = null, waEdited = false;
function waOptions(ev) {
  const days = seriesOf(ev);
  const hasAccess = ['', 'from', 'to'].some(pre => { const k = n => pre ? pre + n[0].toUpperCase() + n.slice(1) : n; return ev[k('floor')] || ev[k('lift')] || ev[k('access')]; });
  return [
    ['when', 'Datum und Uhrzeit', true, true],
    ['allDays', `Alle ${days.length} Tage`, false, days.length > 1],
    ['type', 'Terminart', true, true],
    ['place', ev.fromAddress || ev.toAddress ? 'Adressen' : 'Adresse', true, !!(ev.address || ev.fromAddress || ev.toAddress)],
    ['customer', 'Kundenname', false, !!ev.customer],
    ['phone', 'Telefonnummer', false, !!ev.phone],
    ['access', 'Stockwerk, Lift und Zugang', false, hasAccess],
    ['staff', 'Eingeteilte Mitarbeiter', false, staff(ev).length > 0],
    ['note', 'Notiz', false, !!ev.note],
  ].filter(o => o[3]);
}
function waBuild(ev, on) {
  const t = typeById(ev.type), L = [];
  const fmtD = x => { const d = parseDate(x.date); return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()] + ' ' + d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
  L.push(firmOf(ev).name ? `*Termin ${firmOf(ev).name}*` : '*Termin*');
  if (isReserved(ev)) L.push('⚠️ Reserviert, noch nicht fix');
  if (on.when) {
    if (on.allDays) { L.push(`📅 ${seriesOf(ev).length} Tage:`); for (const x of seriesOf(ev)) L.push(`• ${fmtD(x)}, ${x.start} – ${x.end} Uhr${isReserved(x) && !isReserved(ev) ? ' (reserviert)' : ''}`); }
    else { L.push(`📅 ${fmtLong(parseDate(ev.date))}`); L.push(`🕒 ${ev.start} – ${ev.end} Uhr`); }
  } else if (on.allDays) L.push(`📅 ${seriesOf(ev).map(fmtD).join(', ')}`);
  if (on.type) L.push(`🚚 ${t.name}`);
  const acc = pre => {
    const k = n => pre ? pre + n[0].toUpperCase() + n.slice(1) : n;
    if (!on.access) return [];
    const out = [];
    const short = accessShort(ev[k('floor')], ev[k('lift')]); if (short) out.push(`   ${short}`);
    if (ev[k('carry')]) out.push(`   Trageweg: ${ev[k('carry')]}`);
    if (ev[k('noParking')] === 'Ja') out.push('   Halteverbotszone nötig');
    if (ev[k('access')]) out.push(`   ${ev[k('access')]}`);
    return out;
  };
  if (on.place) {
    if (ev.fromAddress || ev.toAddress) {
      if (ev.fromAddress) { L.push(`📍 Von: ${ev.fromAddress}`); L.push(...acc('from')); }
      if (ev.toAddress) { L.push(`📍 Nach: ${ev.toAddress}`); L.push(...acc('to')); }
      if (ev.fromAddress && ev.toAddress) L.push(`Route: ${routeUrl(ev.fromAddress, ev.toAddress)}`);
      else L.push(`Karte: ${mapUrl(ev.fromAddress || ev.toAddress)}`);
    } else if (ev.address) { L.push(`📍 ${ev.address}`); L.push(...acc('')); L.push(`Karte: ${mapUrl(ev.address)}`); }
  } else if (on.access) { L.push(...['', 'from', 'to'].flatMap(acc).map(x => x.trim())); }
  if (on.customer) L.push(`👤 ${ev.customer}`);
  if (on.phone) L.push(`📞 ${ev.phone}`);
  if (on.staff) L.push(`👷 ${staff(ev).join(', ')}`);
  if (on.note) L.push(`📝 ${ev.note}`);
  L.push('', 'Bitte kurz bestätigen. Danke!');
  return L.join('\n');
}
const waOn = () => Object.fromEntries([...document.querySelectorAll('#waChecks input')].map(i => [i.value, i.checked]));
function waRefresh() { $('#waText').value = waBuild(waEv, waOn()); waEdited = false; }
function openWa(ev) {
  waEv = ev; $('#waInfo').textContent = '';
  $('#waChecks').innerHTML = waOptions(ev).map(([k, label, def]) =>
    `<label class="wa-check"><input type="checkbox" value="${k}"${def ? ' checked' : ''}><span>${esc(label)}</span></label>`).join('');
  waRefresh();
  $('#dlgWa').showModal();
}
$('#detailBody').addEventListener('click', e => { if (!e.target.closest('#btnDetailWa')) return; const ev = events.find(x => x.id === detailId); if (ev) openWa(ev); });
$('#waText').addEventListener('input', () => { waEdited = true; });
$('#waChecks').addEventListener('change', e => {
  if (waEdited && !confirm('Du hast den Text von Hand geändert. Soll er neu erstellt werden? Deine Änderungen gehen dabei verloren.')) { e.target.checked = !e.target.checked; return; }
  waRefresh();
});
$('#btnWaOpen').onclick = () => {
  const text = $('#waText').value.trim(); if (!text) return;
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  $('#waInfo').textContent = 'WhatsApp wird geöffnet. Dort Kontakt wählen und senden.';
};
$('#btnWaCopy').onclick = async () => {
  const ta = $('#waText');
  try { await navigator.clipboard.writeText(ta.value); }
  catch { ta.select(); document.execCommand('copy'); }
  $('#waInfo').textContent = 'Text kopiert. Du kannst ihn jetzt in WhatsApp einfügen.';
};
$('#btnWaClose').onclick = () => $('#dlgWa').close();
/* ---------- Kopieren auf weitere Tage ---------- */
const fmtDay = x => { const d = parseDate(x.date); return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'; };
// Alle Tage einer mehrtägigen Arbeit (Original + Kopien), nach Datum
function seriesOf(ev) {
  const root = ev.series || ev.id;
  return events.filter(x => x.id === root || x.series === root).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
const copyForm = $('#formCopy');
function copyDates() {
  const from = copyForm.from.value, to = copyForm.to.value;
  if (!from || !to || to < from) return [];
  const out = [];
  for (let d = parseDate(from); isoDate(d) <= to && out.length < 60; d = addDays(d, 1)) {
    if ((copyForm.skipSat.checked && d.getDay() === 6) || (copyForm.skipSun.checked && d.getDay() === 0)) continue;
    out.push(isoDate(d));
  }
  return out;
}
// Wer fehlt an den Tagen, auf die kopiert wird?
function copyAbsences(list) {
  const src = events.find(x => x.id === detailId); if (!src) return [];
  return list.flatMap(d => staff(src).map(n => absOf(n, d)).filter(Boolean).map(a => `${fmtDay({ date: d })}: ${absLabel(a)}`));
}
function updateCopyPreview() {
  const list = copyDates();
  const away = copyAbsences(list);
  $('#copyPreview').innerHTML = list.length
    ? esc(`${list.length} ${list.length === 1 ? 'neuer Termin' : 'neue Termine'}: ` + list.map(d => fmtDay({ date: d })).join(', ')) +
      (away.length ? `<div class="abs-line">Nicht da: ${esc(away.join(' · '))}</div>` : '')
    : 'Keine Tage ausgewählt.';
  $('#btnCopyGo').disabled = !list.length;
}
$('#btnDetailCopy').onclick = () => {
  const ev = events.find(x => x.id === detailId); if (!ev) return;
  const last = seriesOf(ev).at(-1) || ev;
  let d = addDays(parseDate(last.date), 1);
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1);
  copyForm.reset();
  copyForm.from.value = copyForm.to.value = isoDate(d);
  $('#copyWhat').textContent = `${typeById(ev.type).name}: ${eventTitle(ev)}, ${ev.start}–${ev.end} Uhr`;
  $('#copyError').hidden = true;
  updateCopyPreview();
  $('#dlgDetail').close();
  $('#dlgCopy').showModal();
};
copyForm.addEventListener('input', () => {
  if (copyForm.to.value < copyForm.from.value) copyForm.to.value = copyForm.from.value;
  updateCopyPreview();
});
$('#btnCopyCancel').onclick = () => { $('#dlgCopy').close(); if (detailId) openDetail(detailId); };
copyForm.addEventListener('submit', async e => {
  e.preventDefault();
  const src = events.find(x => x.id === detailId); const list = copyDates();
  if (!src || !list.length) return;
  const away = copyAbsences(list);
  if (away.length && !confirm(`An diesen Tagen ist jemand aus dem Team nicht da:\n\n${away.join('\n')}\n\nTrotzdem alle Tage so anlegen?`)) return;
  const root = src.series || src.id;
  const btn = $('#btnCopyGo'); btn.disabled = true;
  try {
    // Original als ersten Tag kennzeichnen
    if (!src.series) {
      const orig = events.find(x => x.id === root);
      if (orig && !orig.series) {
        const saved = (await api('PUT', '/api/events/' + encodeURIComponent(root), { ...orig, series: root })).event;
        events[events.findIndex(x => x.id === root)] = saved;
      }
    }
    const skip = ['id', 'created', 'createdBy', 'updated', 'updatedBy', 'photos', 'files', 'videos', 'noOrder'];
    const base = Object.fromEntries(Object.entries(src).filter(([k]) => !skip.includes(k)));
    for (const date of list) {
      const id = newId();
      const saved = (await api('PUT', '/api/events/' + encodeURIComponent(id), { ...base, date, series: root })).event;
      events.push(saved);
    }
  } catch (err) {
    $('#copyError').textContent = 'Kopieren hat nicht ganz geklappt: ' + err.message; $('#copyError').hidden = false;
    btn.disabled = false; cacheData(); render(); return;
  }
  btn.disabled = false;
  cacheData();
  $('#dlgCopy').close();
  render();
  openDetail(detailId);
});

/* ---------- Löschen aus der Termin-Ansicht ---------- */
$('#btnDetailDelete').onclick = async () => {
  const ev = events.find(x => x.id === detailId); if (!ev) return;
  const days = seriesOf(ev);
  if (days.length > 1) {
    const others = ev.series === ev.id ? days.length - 1 : 0;
    $('#deleteText').textContent = `Dieser Termin geht über ${days.length} Tage (${days.map(fmtDay).join(', ')}). Was soll gelöscht werden?` + rootWarning(ev.id, others).replace(' Die', ' Hinweis: Die').replace('verschwinden dann auch', 'verschwinden beim Löschen dieses Tages auch');
    $('#btnDelAll').textContent = `Alle ${days.length} Tage`;
    $('#dlgDetail').close(); $('#dlgDelete').showModal();
    return;
  }
  if (!confirm(`Diesen Termin wirklich löschen?\n${typeById(ev.type).name}: ${eventTitle(ev)}, ${parseDate(ev.date).toLocaleDateString('de-AT')}` + visitWarning(ev.id) + followWarning(ev.id) + protoWarning(ev.id))) return;
  try { await deleteEvents([ev.id]); $('#dlgDetail').close(); }
  catch (err) { alert('Löschen hat nicht geklappt: ' + err.message); }
};
async function deleteFromDialog(all) {
  const ev = events.find(x => x.id === detailId); if (!ev) return;
  const ids = all ? seriesOf(ev).map(x => x.id) : [ev.id];
  try { await deleteEvents(ids); }
  catch (err) { alert('Löschen hat nicht ganz geklappt: ' + err.message); }
  $('#dlgDelete').close();
}
$('#btnDelOne').onclick = () => deleteFromDialog(false);
$('#btnDelAll').onclick = () => deleteFromDialog(true);
$('#btnDelCancel').onclick = () => { $('#dlgDelete').close(); openDetail(detailId); };

$('#btnDetailEdit').onclick = () => { $('#dlgDetail').close(); openForm(events.find(x => x.id === detailId)); };

/* ---------- Einstellungen ---------- */
const sForm = $('#formSettings');
async function openSettings() {
  sForm.remindDay.checked = settings.remindDay;
  sForm.remindDayTime.value = settings.remindDayTime;
  sForm.remindBefore.checked = settings.remindBefore;
  sForm.remindMinutes.value = settings.remindMinutes;
  sForm.onlyMine.checked = settings.onlyMine;
  $('#firmAccess').hidden = !tenant || me?.role !== 'admin'; $('#firmCode').textContent = tenant?.code || '';
  $('#meInfo').innerHTML = me ? `<b>${esc(me.name)}</b> <span class="role-pill">${me.role === 'admin' ? 'Admin' : 'Mitarbeiter'}</span><br><small>${me.role === 'admin' ? 'Du siehst alle Termine.' : 'Du siehst die Termine, bei denen du eingeteilt bist.'}</small>` : '';
  $('#meAvatar').textContent = (me?.name || '?').trim().charAt(0).toUpperCase();
  for (const el of document.querySelectorAll('#dlgSettings [data-admin]')) el.hidden = me?.role !== 'admin';
  $('#absPaneHint').textContent = me?.role === 'admin' ? 'Urlaub, Krankenstand und andere Abwesenheiten aller Mitarbeiter eintragen. Die App zeigt sie im Kalender und warnt beim Einteilen.'
    : 'Trag hier deinen Urlaub ein. Die anderen sehen nur, dass du an diesen Tagen nicht da bist.';
  retentionReady = renderRetention();
  invoiceCfgReady = renderInvoiceCfg();
  $('#btnExport').hidden = me?.role !== 'admin';
  const local = store.get('events', []);
  const lp = await localPhotos();
  $('#uploadBox').hidden = !(local.length || lp.length) || store.get('uploaded', false);
  $('#exportBox').hidden = me?.role !== 'admin';
  $('#backupCard').hidden = me?.role !== 'admin' && $('#uploadBox').hidden;
  renderCompanyPreview(); renderProtoList(); renderPartners();
  syncSetNav(); showPane(setPane);  $('#uploadInfo').textContent = `Auf diesem Gerät liegen noch ${local.length} Termine und ${lp.length} Fotos aus der Zeit vor dem Login.`;
  updateNotifyButton();
  $('#dlgSettings').showModal();
  // später geladene Bereiche (Rechnungen, Löschen) in der Leiste nachziehen
  Promise.allSettled([retentionReady, invoiceCfgReady]).then(() => { syncSetNav(); showPane(setPane); });
}
// Einstellungen am PC: Leiste links, rechts nur der gewählte Bereich (am Handy alles untereinander)
let setPane = 'paneAccount', retentionReady = null, invoiceCfgReady = null;
function syncSetNav() {
  for (const b of document.querySelectorAll('#setNav [data-pane]')) b.hidden = !!$('#' + b.dataset.pane)?.hidden;
}
function showPane(id) {
  if ($('#' + id)?.hidden) id = 'paneAccount';
  setPane = id;
  for (const sec of document.querySelectorAll('.set-panes > .set-card')) sec.classList.toggle('active', sec.id === id);
  for (const b of document.querySelectorAll('#setNav [data-pane]')) {
    const on = b.dataset.pane === id; b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}
$('#setNav').addEventListener('click', e => { const b = e.target.closest('[data-pane]'); if (b) showPane(b.dataset.pane); });
async function renderCompanyPreview() {
  const box = $('#companyPreview'); if (me?.role !== 'admin') return;
  try {
    companies = null; await getCompany();
    box.innerHTML = companies.map(f => { const co = f.company; return `<button type="button" class="set-company firm-item" data-firm="${esc(f.id)}">
      <img src="${esc(logoUrl(f))}" alt=""><span>${co.name ? `<b>${esc(co.name)}</b>` : '<b class="miss">Firmenname fehlt noch</b>'}<br>${esc([co.street, co.city].filter(Boolean).join(', '))}<br>
      <span class="${co.uid ? '' : 'miss'}">UID: ${esc(co.uid || 'fehlt noch')}</span> · <span class="${QR.ibanOk(co.iban) ? '' : 'miss'}">IBAN: ${esc(co.iban || 'fehlt noch')}</span></span><span class="firm-edit">Bearbeiten ›</span></button>`; }).join('');
  } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}
$('#companyPreview').addEventListener('click', e => { const b = e.target.closest('[data-firm]'); if (b) openCompany(b.dataset.firm); });
$('#btnFirmNew').onclick = () => openCompany(null);
// Enter im Feld „Nächste Rechnungsnummer“ speichert nur die Nummer
$('#invoiceNext').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#btnInvoiceNext').click(); } });
sForm.addEventListener('submit', () => {
  Object.assign(settings, {
    remindDay: sForm.remindDay.checked, remindDayTime: sForm.remindDayTime.value || '18:00',
    remindBefore: sForm.remindBefore.checked, remindMinutes: Math.max(5, Number(sForm.remindMinutes.value) || 60),
    onlyMine: sForm.onlyMine.checked,
  });
  saveSettings(); render(); syncPushPrefs();
});
$('#btnSettingsCancel').onclick = () => $('#dlgSettings').close();
$('#btnLogout').onclick = async () => {
  await pushUnsubscribe(); // dieses Gerät bekommt nach dem Abmelden keine Nachrichten mehr
  try { await api('POST', '/api/logout', {}); } catch {}
  me = null; for (const el of document.querySelectorAll('.has-news')) el.classList.remove('has-news');
  events = []; absences = []; partnerData = { partners: [], days: [] }; customers = []; $('#custList').innerHTML = ''; timesList = []; $('#timesBody').innerHTML = ''; $('#btnCustSide').hidden = $('#btnStatsSide').hidden = true; $('#statsBody').innerHTML = ''; $('#dlgStats').close(); store.set('cache', {}); $('#dlgSettings').close(); render(); showLogin('login');
};
// Noch keine Firma gewählt: neutrale Anmeldeseite ohne Logo
function firmStep(msg = '') {
  firms = []; showBrand(); showLogin('firm', msg);
}
$('#btnChangePw').onclick = () => { $('#dlgSettings').close(); showLogin('change'); };

// Termine und Fotos von vor dem Login einmalig auf den Server laden
$('#btnUpload').onclick = async () => {
  const b = $('#btnUpload'); b.disabled = true; b.textContent = 'Wird hochgeladen …';
  try {
    const local = store.get('events', []);
    const res = await api('POST', '/api/import', { events: local });
    let n = 0;
    for (const ph of await localPhotos()) { await putPhoto(ph.eventId, ph.blob); n++; }
    store.set('uploaded', true);
    alert(`Fertig: ${res.added} Termine und ${n} Fotos hochgeladen.`);
    $('#dlgSettings').close(); loadAll();
  } catch (err) { alert('Hochladen hat nicht geklappt: ' + err.message); }
  b.disabled = false; b.textContent = 'Jetzt hochladen';
};

// Sicherung aller Termine als Datei (nur Admins)
$('#btnExport').onclick = () => {
  const blob = new Blob([JSON.stringify({ version: 3, events }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `gewerkplan-sicherung-${todayIso()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/* ---------- Partnerfirmen verwalten (Admins) ---------- */
let partners = [], partnerReqs = [], partnerCur = null, partnerReq = null; // partnerReq: Anfrage, die gerade angenommen wird
const pForm = $('#formPartner'), PARTNER_COLORS = ['#0f766e', '#7c3aed', '#b45309', '#be185d', '#0369a1', '#4d7c0f'];
const partnerErr = m => { $('#partnerError').textContent = m; $('#partnerError').hidden = !m; };
const partnerLinkOf = p => location.origin + p.link;
const whenText = ms => new Date(ms).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
async function loadPartnerDays() {
  partnerData = await api('GET', '/api/partner-days'); cacheData(); render();
  for (const el of [$('#btnSettings'), $('#setNav [data-pane=panePartners]')]) el.classList.toggle('has-news', partnerData.requests > 0);
}
const partnerFeeds = p => !!p.feedUrl || p.peer?.state === 'active'; // sehen wir Tage des Partners?
function partnerState(p) {
  if (p.peer?.state === 'sent') return ['warn', 'Anfrage gesendet'];
  if (p.peer?.state === 'ended') return ['warn', 'nicht verknüpft'];
  if (p.peer) return p.error ? ['warn', 'keine Daten'] : ['ok', p.level === 'off' ? 'nur wir sehen' : 'verknüpft'];
  if (p.feedUrl && p.error) return ['warn', 'Fehler beim Abrufen'];
  if (p.feedUrl && p.level !== 'off') return ['ok', p.seen ? 'verbunden' : 'wir sehen den Partner'];
  if (p.feedUrl) return ['ok', 'nur wir sehen'];
  return p.level === 'off' ? ['warn', 'nicht verbunden'] : p.seen ? ['ok', 'nur Partner sieht'] : ['warn', 'Einladung offen'];
}
async function renderPartners() {
  if (me?.role !== 'admin') return;
  try { const r = await api('GET', '/api/partners'); partners = r.partners; partnerReqs = r.requests || []; } catch (err) { $('#partnerList').innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  $('#partnerRequests').innerHTML = partnerReqs.map(q => `<div class="partner-box partner-req"><span><b>${esc(q.name)}</b> möchte sich mit euch verknüpfen.<small>Kennung: ${esc(q.code)} · ${whenText(q.created)}</small></span>
    <button type="button" class="primary" data-req-ok="${esc(q.from)}">Annehmen …</button><button type="button" data-req-no="${esc(q.from)}">Ablehnen</button></div>`).join('');
  $('#partnerList').innerHTML = partners.map(p => {
    const [cls, txt] = partnerState(p), sees = { type: 'Tag + Art', busy: 'nur „belegt“', off: 'nichts' }[p.level];
    return `<button type="button" class="partner-item" data-partner="${esc(p.id)}"><i style="--c:${esc(p.color)}"></i><span class="p-name"><b>${esc(p.name)}</b><small>sieht: ${sees} · ihr seht: ${partnerFeeds(p) ? `${p.count} ${p.count === 1 ? 'Eintrag' : 'Einträge'} ab heute` : 'noch nichts'}</small>${p.feedUrl && p.error ? `<small class="warn">${esc(p.error)}</small>` : ''}</span><span class="p-state ${cls}">${txt}</span></button>`;
  }).join('') || '<p class="hint">Noch keine Partner verbunden.</p>';
}
function openPartner(p, req = null) {
  partnerCur = p; partnerReq = req; partnerErr('');
  $('#partnerTitle').textContent = req ? 'Anfrage annehmen' : p ? p.name : 'Partner hinzufügen';
  $('#partnerAsk').hidden = !(req || p?.peer);
  $('#partnerAsk').textContent = req ? `${req.name} sieht danach eure belegten Tage, und ihr seht ihre. Was genau, legst du hier fest.` : { sent: 'Die Anfrage ist gesendet. Sobald der Partner sie annimmt, seht ihr gegenseitig eure belegten Tage. Stimmt die Kennung nicht, passiert nichts.', active: `Verknüpft über Gewerkplan.${p?.error ? ' ' + p.error : ''}`, ended: 'Der Partner hat abgelehnt oder die Verknüpfung beendet. Zum Neuverknüpfen diesen Eintrag entfernen und neu anfragen.' }[p?.peer?.state] || '';
  $('#partnerPeer').hidden = !tenant || !!p || !!req; pForm.peerCode.value = '';
  $('#partnerFeed').hidden = !!(req || p?.peer); pForm.querySelector('[type=submit]').textContent = req ? 'Annehmen' : 'Speichern';
  pForm.name.value = p?.name || req?.name || ''; pForm.color.value = p?.color || PARTNER_COLORS.find(c => !partners.some(x => x.color === c)) || PARTNER_COLORS[0];
  fillFirmSelect(pForm.firm, 'Alle meine Firmen'); pForm.firm.value = p?.firm || ''; $('#partnerFirmWrap').hidden = !multiFirm();
  pForm.level.value = p?.level || 'type'; pForm.feedUrl.value = p?.feedUrl || ''; pForm.showTitle.checked = !!p?.showTitle;
  $('#partnerShare').hidden = !p || !!p.peer; $('#btnPartnerDel').hidden = !p; $('#partnerFeedHead').textContent = (p ? '2. ' : '') + (p || !tenant ? 'Link vom Partner' + (p ? '' : ' (falls schon da)') : 'Oder: Kalender aus Outlook, Google oder einer anderen App');
  if (p && !p.peer) {
    $('#partnerLink').value = partnerLinkOf(p);
    $('#partnerInfo').textContent = [p.level === 'off' ? 'Der Link ist gesperrt.' : p.seen ? `Zuletzt abgerufen: ${whenText(p.seen)}` : 'Noch nicht abgerufen.', p.fetched ? `Kalender des Partners zuletzt geladen: ${whenText(p.fetched)}` : ''].filter(Boolean).join(' ');
  }
  if (!$('#dlgPartner').open) $('#dlgPartner').showModal();
}
$('#btnPartnerNew').onclick = () => openPartner(null);
$('#partnerList').addEventListener('click', e => { const b = e.target.closest('[data-partner]'); if (b) openPartner(partners.find(p => p.id === b.dataset.partner)); });
$('#partnerRequests').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const q = partnerReqs.find(x => x.from === (b.dataset.reqOk || b.dataset.reqNo)); if (!q) return;
  if (b.dataset.reqOk) return openPartner(null, q);
  if (!confirm(`Anfrage von ${q.name} ablehnen?`)) return;
  try { await api('DELETE', '/api/partner-requests/' + q.from); } catch (err) { alert(err.message); }
  renderPartners(); loadPartnerDays().catch(() => {});
});
$('#btnPartnerCancel').onclick = () => $('#dlgPartner').close();
async function afterPartner(p) { await renderPartners(); loadPartnerDays().catch(() => {}); if (p) openPartner(p); else $('#dlgPartner').close(); }
pForm.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = pForm.querySelector('[type=submit]'), isNew = !partnerCur, label = btn.textContent; btn.disabled = true; partnerErr('');
  if (pForm.feedUrl.value.trim()) btn.textContent = 'Lädt …'; // der Server holt gleich den Kalender des Partners, das kann bis zu 15 s dauern
  try {
    const { partner: p } = await api(isNew ? 'POST' : 'PATCH', partnerReq ? '/api/partner-requests/' + partnerReq.from : '/api/partners' + (isNew ? '' : '/' + partnerCur.id), { peerCode: isNew && !partnerReq ? pForm.peerCode.value.trim() : '', name: pForm.name.value, color: pForm.color.value, level: pForm.level.value, firm: pForm.firm.value, feedUrl: pForm.feedUrl.value.trim(), showTitle: pForm.showTitle.checked });
    await afterPartner(!p.peer && (isNew || p.error) ? p : null); // neu: offen lassen, damit man den Link gleich verschicken kann
    if (p.feedUrl && p.error) partnerErr('Gespeichert, aber der Kalender des Partners lässt sich nicht laden: ' + p.error);
  } catch (err) { partnerErr(err.message); } finally { btn.disabled = false; btn.textContent = label; }
});
async function copyText(btn, text) {
  try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = '✓ Kopiert'; setTimeout(() => { btn.textContent = t; }, 1500); }
  catch { $('#partnerLink').select(); partnerErr('Kopieren geht hier nicht. Bitte den Link markieren und von Hand kopieren.'); }
}
$('#btnPartnerCopy').onclick = e => copyText(e.target, partnerLinkOf(partnerCur));
$('#btnPartnerInvite').onclick = e => copyText(e.target, [`Hallo! Mit diesem Link seht ihr, an welchen Tagen ${(partnerCur.firm ? [firmOf(partnerCur)] : firms).map(f => f.name).filter(Boolean).join(' und ') || 'unsere Firma'} belegt ist:`, partnerLinkOf(partnerCur), '',
  'In Gewerkplan: ⚙︎ → Partnerfirmen → Partner hinzufügen → Link vom Partner.', 'In Outlook: Kalender hinzufügen → Aus dem Internet abonnieren.', 'In Google Kalender (am PC): Weitere Kalender + → Per URL.', '',
  'Schickt uns bitte auch euren Link, dann sehen wir eure belegten Tage. Bitte gebt den Link nicht weiter.'].join('\n'));
$('#btnPartnerNewLink').onclick = async () => {
  if (!confirm('Neuen Link erzeugen? Der bisherige gilt dann sofort nicht mehr, und der Partner braucht den neuen.')) return;
  try { await afterPartner((await api('POST', `/api/partners/${partnerCur.id}/new-link`, {})).partner); } catch (err) { partnerErr(err.message); }
};
$('#btnPartnerDel').onclick = async () => {
  if (!confirm(`${partnerCur.name} entfernen? Der Partner sieht dann nichts mehr von euch, und seine Tage verschwinden aus eurem Kalender.`)) return;
  try { await api('DELETE', '/api/partners/' + partnerCur.id); await afterPartner(null); } catch (err) { partnerErr(err.message); }
};

/* ---------- Mitarbeiter verwalten (Admins) ---------- */
/* ---------- Kundenkartei (nur Admins) ---------- */
let customers = [], custCur = null;
const cf = $('#formCustomer');
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
async function loadCustomers() {
  customers = (await api('GET', '/api/customers')).customers || [];
  $('#custList').innerHTML = customers.map(c => `<option value="${esc(c.name)}">${esc([c.phone, c.addresses.at(-1)].filter(Boolean).join(' · '))}</option>`).join('');
  $('#btnCustSide').hidden = false;
}
// Bekannten Kunden gewählt: Telefon und letzte Adresse übernehmen, wenn die Felder noch leer sind.
// Mehrere Kunden mit diesem Namen: nicht raten, sondern zur Auswahl anbieten.
function fillFromCustomer(c) {
  if (form.phone && !form.phone.value && c.phone) form.phone.value = c.phone;
  const last = c.addresses.at(-1);
  if (last && form.address && !form.address.value) form.address.value = last;
  else if (last && form.fromAddress && !form.fromAddress.value) form.fromAddress.value = last;
}
form.addEventListener('change', e => {
  if (e.target.name !== 'customer' || me?.role !== 'admin') return;
  delete form.dataset.custPick;
  form.querySelector('.cust-pick')?.remove();
  const n = normName(e.target.value);
  const hits = customers.filter(x => [x.name, ...(x.aliases || [])].some(a => normName(a) === n));
  if (hits.length === 1) return fillFromCustomer(hits[0]);
  if (hits.length > 1) e.target.closest('label').insertAdjacentHTML('afterend', `<div class="cust-pick"><small>Mehrere Kunden mit diesem Namen. Welcher ist es?</small>
    ${hits.map(c => `<button type="button" data-pick="${esc(c.id)}">${esc([c.name, c.phone, c.addresses.at(-1)].filter(Boolean).join(' · '))}</button>`).join('')}
    <button type="button" data-pick="">Neuer Kunde</button></div>`);
});
form.addEventListener('click', e => {
  const b = e.target.closest('[data-pick]'); if (!b) return;
  const c = customers.find(x => x.id === b.dataset.pick);
  if (c) fillFromCustomer(c);
  form.dataset.custPick = b.dataset.pick || 'new';
  b.closest('.cust-pick').remove();
});
async function openCustomers() {
  $('#dlgSettings').close();
  try { await loadCustomers(); } catch (err) { alert(err.message); return; }
  $('#custSearch').value = ''; showCustList();
  $('#dlgCustomers').showModal();
}
function showCustList() {
  cf.hidden = true; $('#custListView').hidden = false; custCur = null;
  const q = normName($('#custSearch').value), qd = q.replace(/\D/g, '');
  const list = customers.filter(c => !q || normName(c.name).includes(q) || (qd.length > 2 && String(c.phone).replace(/\D/g, '').includes(qd))
    || c.addresses.some(a => normName(a).includes(q))).sort((a, b) => (b.last || '').localeCompare(a.last || '') || a.name.localeCompare(b.name));
  $('#custCount').textContent = `${list.length} von ${customers.length} Kunden`;
  $('#custRows').innerHTML = list.slice(0, 300).map(c => `<button type="button" class="cust-row" data-cid="${esc(c.id)}">
    <b>${esc(c.name)}</b><small>${esc([c.phone, c.addresses.at(-1)].filter(Boolean).join(' · '))}</small>
    <span class="cust-meta">${c.events} ${c.events === 1 ? 'Termin' : 'Termine'}${c.last ? ' · zuletzt ' + esc(parseDate(c.last).toLocaleDateString('de-AT')) : ''}</span></button>`).join('')
    || '<p class="hint">Keine Kunden gefunden.</p>';
}
function showCustomer(c) {
  custCur = c; $('#custListView').hidden = true; cf.hidden = false; $('#custError').hidden = true;
  cf.name.value = c.name; cf.phone.value = c.phone || ''; cf.email.value = c.email || ''; cf.note.value = c.note || ''; cf.addresses.value = c.addresses.join('\n');
  const evs = events.filter(e => e.customerId === c.id).sort((a, b) => b.date.localeCompare(a.date));
  $('#custEvents').innerHTML = evs.map(ev => { const t = typeById(ev.type); return `<button type="button" class="cust-ev" data-eid="${esc(ev.id)}" style="--c:${t.color}">
    <span class="dot"></span>${esc(parseDate(ev.date).toLocaleDateString('de-AT'))} ${esc(ev.start)} · ${esc(t.name)}${ev.address || ev.fromAddress ? ' · ' + esc(ev.address || ev.fromAddress) : ''}</button>`; }).join('') || '<p class="hint">Keine Termine.</p>';
  $('#custInvoices').innerHTML = c.invoices.map(i => `<button type="button" class="cust-ev" data-inv="${esc(i.id)}">${i.kind === 'storno' ? 'Storno ' : ''}Nr. ${esc(i.no)} · ${esc(cents(i.grossC))} · ${i.cancelled ? 'storniert' : i.paidAt ? 'bezahlt' : 'offen'}</button>`).join('') || '<p class="hint">Keine Rechnungen.</p>';
}
$('#custSearch').addEventListener('input', showCustList);
$('#custRows').addEventListener('click', e => { const b = e.target.closest('[data-cid]'); if (b) showCustomer(customers.find(c => c.id === b.dataset.cid)); });
$('#btnCustBack').onclick = showCustList;
$('#custEvents').addEventListener('click', e => { const b = e.target.closest('[data-eid]'); if (b) { $('#dlgCustomers').close(); openDetail(b.dataset.eid); } });
$('#custInvoices').addEventListener('click', async e => {
  const b = e.target.closest('[data-inv]'); if (!b) return;
  try { const inv = (await invApi('GET', b.dataset.inv)).invoice; $('#dlgCustomers').close(); openInvoice(inv, null, 'list'); } catch (err) { alert(err.message); }
});
cf.addEventListener('submit', async e => {
  e.preventDefault(); if (!custCur) return;
  try {
    const r = await api('PUT', '/api/customers/' + encodeURIComponent(custCur.id), { name: cf.name.value, phone: cf.phone.value, email: cf.email.value, note: cf.note.value, addresses: cf.addresses.value.split('\n') });
    Object.assign(custCur, r.customer); await loadCustomers(); showCustomer(customers.find(c => c.id === custCur.id) || custCur);
  } catch (err) { $('#custError').textContent = err.message; $('#custError').hidden = false; }
});
$('#btnCustDelete').onclick = async () => {
  if (!custCur || !confirm(`${custCur.name} aus der Kartei löschen? Termine und Rechnungen bleiben unverändert. Beim nächsten Speichern eines Termins mit diesem Kunden wird er wieder angelegt.`)) return;
  try { await api('DELETE', '/api/customers/' + encodeURIComponent(custCur.id)); await loadCustomers(); showCustList(); }
  catch (err) { $('#custError').textContent = err.message; $('#custError').hidden = false; }
};
$('#btnCustNewEvent').onclick = () => {
  if (!custCur) return; const c = custCur;
  $('#dlgCustomers').close();
  openForm(null, { customer: c.name, phone: c.phone, address: c.addresses.at(-1) || '', fromAddress: c.addresses.at(-1) || '' });
};
$('#btnCustomers').onclick = openCustomers;
$('#btnCustSide').onclick = openCustomers;
$('#btnCustClose').onclick = () => $('#dlgCustomers').close();
/* ---------- Übergabeprotokoll mit Unterschrift ---------- */
let protoEv = null, protoCur = null, sigDirty = false, sigLen = 0;
const pf = $('#formProto'), sig = $('#sigPad'), sg = sig.getContext('2d');
// Warnung beim Löschen: das unterschriebene Protokoll bleibt am Server, ist danach aber nur noch für Admins abrufbar
const protoWarning = id => protoEv?.id === id && protoCur ? '\n\nAchtung: Zu diesem Termin gibt es ein unterschriebenes Übergabeprotokoll. Lade es vorher als PDF herunter.' : '';
async function renderProtoBox(ev) {
  protoEv = ev;
  let loadErr = '';
  try { protoCur = (await api('GET', `/api/events/${encodeURIComponent(ev.id)}/protocol`)).protocol; } catch (err) { protoCur = null; loadErr = err.message; }
  const box = $('#protoBox'); if (!box || detailId !== ev.id) return;
  // ohne sichere Auskunft keinen Knopf, sonst unterschreibt der Kunde vielleicht ein zweites Mal umsonst
  if (loadErr) { box.innerHTML = `<div class="d-title">✍️ Übergabeprotokoll</div><p class="error">Protokoll konnte nicht geladen werden: ${esc(loadErr)}</p>`; return; }
  const at = t => new Date(t).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' });
  box.innerHTML = `<div class="d-title">✍️ Übergabeprotokoll</div>` + (protoCur
    ? `<p class="proto-ok">✅ Unterschrieben von <b>${esc(protoCur.customerName)}</b>, ${esc(at(protoCur.signedAt))}${protoCur.noDamage ? '' : ' · <b class="warn">Schäden vermerkt</b>'}</p>${protoCur.workFrom ? `<p class="hint">Arbeitszeit ${esc(protoCur.workFrom)} – ${esc(protoCur.workTo)} Uhr · ${esc(String(protoCur.workers || ''))} Mitarbeiter</p>` : ''}
       <div class="set-row"><button type="button" data-proto="pdf">📄 Protokoll als PDF</button>${me?.role === 'admin' ? '<button type="button" class="danger" data-proto="del">Löschen</button>' : ''}</div>`
    : `<p class="hint">Nach der Arbeit vom Kunden am Handy unterschreiben lassen.</p><button type="button" class="primary" data-proto="new">✍️ Protokoll ausfüllen und unterschreiben</button>`);
}
$('#detailBody').addEventListener('click', async e => {
  const b = e.target.closest('[data-proto]'); if (!b || !protoEv) return;
  if (b.dataset.proto === 'new') return openProto(protoEv);
  if (b.dataset.proto === 'pdf') { try { await deliverPdf(new File([await buildProtocolPdf(protoCur)], `Übergabeprotokoll ${protoCur.event.date} ${(protoCur.event.customer || '').replace(/[\\/:*?"<>|]/g, '')}.pdf`.trim(), { type: 'application/pdf' }), matchMedia('(pointer: coarse)').matches); } catch (err) { alert(err.message); } return; }
  if (b.dataset.proto === 'del' && confirm('Unterschriebenes Protokoll wirklich löschen? Es kann danach neu ausgefüllt werden.')) {
    try { await api('DELETE', `/api/events/${encodeURIComponent(protoEv.id)}/protocol`); renderProtoBox(protoEv); } catch (err) { alert(err.message); }
  }
});
// Am Handy ist das Feld im Formular nur eine Vorschau: Antippen öffnet die Unterschrift im Vollbild
const sigTouch = () => matchMedia('(pointer: coarse)').matches;
function sigReset() {
  sg.fillStyle = '#fff'; sg.fillRect(0, 0, sig.width, sig.height); sg.strokeStyle = '#1b1f24'; sg.lineWidth = 4; sg.lineCap = sg.lineJoin = 'round'; sigDirty = false; sigLen = 0;
  if (sigTouch()) { sg.fillStyle = '#8a939b'; sg.font = '600 44px system-ui, sans-serif'; sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillText('✍️ Hier tippen zum Unterschreiben', sig.width / 2, sig.height / 2); }
}
function openProto(ev) {
  pf.reset(); $('#protoDamWrap').hidden = true; $('#protoError').hidden = true; sigReset(); syncProtoLabels();
  pf.customerName.value = ev.customer || '';
  $('#protoWhat').textContent = `${typeById(ev.type).name}, ${fmtLong(parseDate(ev.date))}${ev.customer ? ', ' + ev.customer : ''}`;
  // Arbeitszeit und Anzahl vorschlagen (eingetragene Zeiten, sonst Termin); alles bleibt änderbar,
  // weil nicht jeder Mitarbeiter in der App ist
  pf.workFrom.value = ev.start || ''; pf.workTo.value = ev.end || ''; pf.workers.value = Math.max(1, staff(ev).length);
  for (const f of ['workFrom', 'workTo', 'workers']) delete pf[f].dataset.touched;
  api('GET', `/api/events/${encodeURIComponent(ev.id)}/times`).then(r => {
    const ts = Object.values(r.times || {}).filter(t => t.start); if (!ts.length || protoEv?.id !== ev.id) return;
    const from = ts.map(t => t.start).sort()[0], ends = ts.map(t => t.end).filter(Boolean).sort();
    const to = ends.length === ts.length ? ends.at(-1) : ev.date === todayIso() ? nowHm() : (ends.at(-1) || ev.end);
    if (!pf.workFrom.dataset.touched) pf.workFrom.value = from;
    if (!pf.workTo.dataset.touched && to > from) pf.workTo.value = to;
  }).catch(() => {});
  $('#dlgDetail').close(); $('#dlgProto').showModal();
}
for (const f of ['workFrom', 'workTo', 'workers']) pf[f].addEventListener('input', () => { pf[f].dataset.touched = '1'; });
function syncProtoLabels() { $('#protoRemLabel').textContent = pf.complete.checked ? 'Anmerkungen (freiwillig)' : 'Welche Arbeiten sind noch offen? (Pflicht)'; }
pf.noDamage.addEventListener('change', () => { $('#protoDamWrap').hidden = pf.noDamage.checked; if (pf.noDamage.checked) pf.damages.value = ''; });
pf.complete.addEventListener('change', syncProtoLabels);
{ // Unterschrift mit Finger, Stift oder Maus
  let drawing = false, last = null;
  const pos = e => { const r = sig.getBoundingClientRect(); return [(e.clientX - r.left) * sig.width / r.width, (e.clientY - r.top) * sig.height / r.height]; };
  sig.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && sigTouch()) { e.preventDefault(); openSigBig(); return; } drawing = true; sig.setPointerCapture(e.pointerId); const [x, y] = pos(e); last = [x, y]; sg.beginPath(); sg.moveTo(x, y); sg.lineTo(x + 0.1, y); sg.stroke(); sigDirty = true; e.preventDefault(); });
  sig.addEventListener('pointermove', e => { if (!drawing) return; const [x, y] = pos(e); sigLen += Math.hypot(x - last[0], y - last[1]); last = [x, y]; sg.lineTo(x, y); sg.stroke(); e.preventDefault(); });
  const up = () => { drawing = false; };
  sig.addEventListener('pointerup', up); sig.addEventListener('pointercancel', up);
}
$('#btnSigClear').onclick = () => { sigReset(); if (sigTouch()) openSigBig(); };
{ // Großes Unterschriftenfeld: Striche merken, damit Drehen des Handys nichts löscht; bei „Fertig“ zugeschnitten ins Formular
  const big = $('#sigBig'), bg = big.getContext('2d'), dlg = $('#dlgSig');
  let strokes = [], ref = null, drawing = false;
  const size = () => {
    const r = big.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    big.width = Math.round(r.width * dpr); big.height = Math.round(r.height * dpr);
    bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!ref) ref = [r.width, r.height];
    draw();
  };
  const k = () => { if (!ref) return 1; const r = big.getBoundingClientRect(); return Math.min(r.width / ref[0], r.height / ref[1]); };
  function draw() {
    const r = big.getBoundingClientRect(), s = ref ? k() : 1;
    bg.fillStyle = '#fff'; bg.fillRect(0, 0, r.width, r.height);
    bg.strokeStyle = '#d5dae1'; bg.lineWidth = 2; bg.beginPath(); bg.moveTo(24, r.height * 0.75); bg.lineTo(r.width - 24, r.height * 0.75); bg.stroke();
    bg.strokeStyle = '#1b1f24'; bg.lineWidth = 3.5; bg.lineCap = bg.lineJoin = 'round';
    for (const st of strokes) { bg.beginPath(); st.forEach(([x, y], i) => i ? bg.lineTo(x * s, y * s) : (bg.moveTo(x * s, y * s), bg.lineTo(x * s + 0.1, y * s))); bg.stroke(); }
  }
  const pos = e => { const r = big.getBoundingClientRect(), s = k(); return [(e.clientX - r.left) / s, (e.clientY - r.top) / s]; };
  big.addEventListener('pointerdown', e => { drawing = true; try { big.setPointerCapture(e.pointerId); } catch {} strokes.push([pos(e)]); draw(); e.preventDefault(); });
  big.addEventListener('pointermove', e => { if (!drawing || !strokes.length) return; strokes.at(-1).push(pos(e)); draw(); e.preventDefault(); });
  const up = () => { drawing = false; };
  big.addEventListener('pointerup', up); big.addEventListener('pointercancel', up);
  addEventListener('resize', () => { if (dlg.open) { size(); $('#sigFullHint').hidden = innerWidth > innerHeight; } });
  window.openSigBig = () => { strokes = []; ref = null; dlg.showModal(); size(); requestAnimationFrame(size); $('#sigFullHint').hidden = innerWidth > innerHeight; };
  $('#btnSigBigClear').onclick = () => { strokes = []; draw(); };
  $('#btnSigBigCancel').onclick = () => dlg.close();
  $('#btnSigBigOk').onclick = () => {
    const pts = strokes.flat();
    if (!pts.length) { dlg.close(); return; }
    // Unterschrift zuschneiden und mittig ins Formularfeld (900 × 300) einpassen
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const s = Math.min((sig.width - 60) / Math.max(1, x1 - x0), (sig.height - 50) / Math.max(1, y1 - y0), 4);
    const ox = (sig.width - (x1 - x0) * s) / 2 - x0 * s, oy = (sig.height - (y1 - y0) * s) / 2 - y0 * s;
    sigReset(); sg.fillStyle = '#fff'; sg.fillRect(0, 0, sig.width, sig.height);
    let len = 0;
    for (const st of strokes) {
      sg.beginPath();
      st.forEach(([x, y], i) => { const X = x * s + ox, Y = y * s + oy; if (i) { len += Math.hypot(X - (st[i - 1][0] * s + ox), Y - (st[i - 1][1] * s + oy)); sg.lineTo(X, Y); } else { sg.moveTo(X, Y); sg.lineTo(X + 0.1, Y); } });
      sg.stroke();
    }
    sigDirty = true; sigLen = len; dlg.close();
  };
  // Esc oder Zurück schließt nur das große Feld
  dlg.addEventListener('cancel', e => { e.preventDefault(); dlg.close(); });
}
// Abbrechen, Esc oder Zurück: eine schon geleistete Unterschrift nicht ohne Rückfrage verwerfen
const protoLeaveOk = () => !sigDirty || confirm('Die Unterschrift ist noch nicht gespeichert. Wirklich abbrechen?');
$('#btnProtoCancel').onclick = () => { if (!protoLeaveOk()) return; $('#dlgProto').close(); if (protoEv) openDetail(protoEv.id); };
$('#dlgProto').addEventListener('cancel', e => { if (!protoLeaveOk()) e.preventDefault(); });
// hält der Browser ein Pflichtfeld an, keine alte Fehlermeldung stehen lassen
pf.addEventListener('invalid', () => { $('#protoError').hidden = true; }, true);
pf.addEventListener('submit', async e => {
  e.preventDefault();
  const err = m => { $('#protoError').textContent = m; $('#protoError').hidden = false; };
  if (!pf.noDamage.checked && !pf.damages.value.trim()) return err('Bitte die Schäden beschreiben oder „keine Schäden“ ankreuzen.');
  if (!pf.complete.checked && !pf.remarks.value.trim()) return err('Bitte eintragen, welche Arbeiten noch offen sind.');
  if (!pf.workFrom.value || !pf.workTo.value) return err('Bitte die Arbeitszeit (von, bis) eintragen.');
  if (pf.workTo.value <= pf.workFrom.value) return err('Das Ende der Arbeitszeit muss nach dem Beginn liegen.');
  if (!(+pf.workers.value >= 1 && +pf.workers.value <= 99 && Number.isInteger(+pf.workers.value))) return err('Bitte die Anzahl der Mitarbeiter vor Ort eintragen.');
  if (!sigDirty || sigLen < 120) return err('Bitte richtig unterschreiben lassen (ein Punkt oder kurzer Strich reicht nicht).');
  const btn = pf.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await api('POST', `/api/events/${encodeURIComponent(protoEv.id)}/protocol`, { complete: pf.complete.checked, noDamage: pf.noDamage.checked,
      damages: pf.damages.value, remarks: pf.remarks.value, customerName: pf.customerName.value, workFrom: pf.workFrom.value, workTo: pf.workTo.value, workers: +pf.workers.value, signature: sig.toDataURL('image/jpeg', 0.8) });
    sigDirty = false; $('#dlgProto').close(); openDetail(protoEv.id);
  } catch (ex) { err(ex.message); }
  finally { btn.disabled = false; }
});
// Admin-Liste aller Protokolle in den Einstellungen (auch gelöschte Termine)
async function renderProtoList() {
  const box = $('#protoList'); if (me?.role !== 'admin') { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="hint">Lädt …</p>';
  let list;
  try { list = (await api('GET', '/api/protocols')).protocols; } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  if (!list.length) { box.innerHTML = '<p class="hint">Noch keine Protokolle.</p>'; return; }
  box.innerHTML = list.map(x => `<div class="proto-row">
    <span class="proto-date">${x.date ? esc(parseDate(x.date).toLocaleDateString('de-AT')) : ''}</span>
    <span class="proto-who"><b>${esc(x.customer || x.customerName)}</b>${x.customer && x.customerName !== x.customer ? ` · unterschrieben von ${esc(x.customerName)}` : ''}${x.noDamage ? '' : ' · <b class="warn">Schäden</b>'}${x.deleted ? ' · <i>Termin gelöscht</i>' : ''}</span>
    <button type="button" data-proto-pdf="${esc(x.id)}">📄 PDF</button></div>`).join('');
}
$('#protoList').addEventListener('click', async e => {
  const b = e.target.closest('[data-proto-pdf]'); if (!b) return;
  b.disabled = true;
  try {
    const pr = (await api('GET', `/api/events/${encodeURIComponent(b.dataset.protoPdf)}/protocol`)).protocol;
    if (!pr) throw new Error('Protokoll nicht gefunden');
    await deliverPdf(new File([await buildProtocolPdf(pr)], `Übergabeprotokoll ${pr.event.date} ${(pr.event.customer || '').replace(/[\\/:*?"<>|]/g, '')}.pdf`.trim(), { type: 'application/pdf' }), matchMedia('(pointer: coarse)').matches);
  } catch (err) { alert(err.message); }
  finally { b.disabled = false; }
});
async function buildProtocolPdf(pr) {
  const co = { ...withDefaults({}), ...Object.fromEntries(Object.entries(pr.company || {}).filter(([, v]) => v)) };
  const d = new SimplePdf(), k = d.W / 789, L = 57 * k, R = 732 * k, grey = '#5b6670', green = '#73a04b';
  { const hd = await getHeaderJpeg(co); d.image(hd.bytes, hd.w, hd.h, 0, 0, d.W, 239 * k); }
  d.text(R, 60 * k, co.name, { font: 'F2', size: 9, color: '#2e3329', align: 'right' });
  d.text(R, 80 * k, [co.street, co.city].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  d.text(R, 98 * k, [co.phone, co.email, co.web].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  let y = 205;
  const foot = () => { d.line(L, 790, R, 790); d.text(d.W / 2, 803, [co.name, co.street, co.city, co.phone && `Tel. ${co.phone}`, co.email, co.web].filter(Boolean).join(' · '), { size: 7.5, color: grey, align: 'center' }); };
  // Seitenumbruch: lange Texte laufen auf Folgeseiten weiter
  const need = h => { if (y + h > 770) { foot(); d.addPage(); y = 60; d.text(L, 40, 'Übergabeprotokoll · Fortsetzung', { size: 9, color: grey }); } };
  d.text(L, y, 'Übergabeprotokoll', { font: 'F2', size: 18 }); y += 28;
  const ev = pr.event, row = (label, value) => { if (!value) return; need(15); d.text(L, y, label, { size: 9, color: grey }); for (const s of d.wrap(value, R - L - 120, 'F1', 10.5)) { need(15); d.text(L + 120, y, s, { size: 10.5 }); y += 15; } y += 3; };
  row('Leistung', typeById(ev.type).name);
  row('Datum', pr.workFrom ? fmtLong(parseDate(ev.date)) : `${fmtLong(parseDate(ev.date))}, ${ev.start} – ${ev.end} Uhr`); // geplante Zeit nur bei alten Protokollen ohne Arbeitszeit
  row('Kunde', ev.customer);
  row(ev.fromAddress ? 'Von' : 'Adresse', ev.fromAddress || ev.address);
  row('Nach', ev.toAddress);
  if (pr.workFrom && pr.workTo) row('Arbeitszeit', `${pr.workFrom} – ${pr.workTo} Uhr${pr.workers ? ` · ${pr.workers} Mitarbeiter` : ''}`);
  row('Team', (pr.team || []).join(', '));
  y += 8; d.line(L, y, R, y); y += 22;
  // klare Aussage statt leerem Kästchen: grün = in Ordnung, rot = Hinweis
  const check = (ok, okText, badText) => { need(20); d.rect(L, y - 10, 12, 12, ok ? green : '#c0392b'); d.text(L + 6, y - 0.5, ok ? 'x' : '!', { font: 'F2', size: 9, color: '#ffffff', align: 'center' }); for (const s of d.wrap(ok ? okText : badText, R - L - 24, 'F1', 10.5)) { d.text(L + 22, y, s, { size: 10.5 }); y += 15; } y += 6; };
  check(pr.complete, 'Alle Arbeiten sind erledigt und alles wurde ordnungsgemäß übergeben.', 'Es sind noch Arbeiten offen, siehe unten.');
  check(pr.noDamage, 'Es sind keine Schäden entstanden.', 'Es sind Schäden entstanden, siehe unten.');
  const block = (title, text) => { if (!text) return; need(36); y += 4; d.text(L, y, title, { font: 'F2', size: 10.5 }); y += 16; for (const s of d.wrap(text, R - L, 'F1', 10.5)) { need(15); d.text(L, y, s, { size: 10.5 }); y += 15; } y += 6; };
  if (!pr.noDamage) block('Schäden', pr.damages);
  block(pr.complete ? 'Anmerkungen' : 'Offene Arbeiten und Anmerkungen', pr.remarks);
  y = Math.max(y + 20, d.pages.length > 1 ? y + 20 : 560);
  need(130); // Unterschriftsblock zusammenhalten
  d.text(L, y - 6, 'Unterschrift', { size: 9, color: grey });
  if (pr.signature) {
    const raw = atob(pr.signature.split(',')[1]), bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    d.image(bytes, 900, 300, L, y, 240, 80);
  }
  y += 84; d.line(L, y, L + 240, y, '#1b1f24', 0.8); y += 14;
  d.text(L, y, `${pr.customerName}, ${new Date(pr.signedAt).toLocaleString('de-AT', { dateStyle: 'medium', timeStyle: 'short' })}`, { size: 9, color: grey });
  d.text(R, y, `Aufgenommen von ${pr.by}`, { size: 9, color: grey, align: 'right' });
  foot();
  if (d.pages.length > 1) d.pages.forEach((pg, i) => { d.cur = pg; d.text(R, 826, `Seite ${i + 1} von ${d.pages.length}`, { size: 7.5, color: grey, align: 'right' }); });
  return d.bytes();
}
/* ---------- Arbeitszeiten ---------- */
const hmMin = t => t ? +t.slice(0, 2) * 60 + +t.slice(3) : 0;
const workMin = t => t.start && t.end ? Math.max(0, hmMin(t.end) - hmMin(t.start) - (t.pause || 0)) : 0;
const fmtH = min => (min / 60).toLocaleString('de-AT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' h';
const nowHm = () => { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
let timesEv = null, timesCur = {}, timesEdit = null;
async function renderTimesBox(ev) {
  if (timesEv?.id !== ev.id) timesEdit = null;
  timesEv = ev;
  try { timesCur = (await api('GET', `/api/events/${encodeURIComponent(ev.id)}/times`)).times || {}; }
  catch (err) {
    // ohne geladene Zeiten keine Knöpfe, sonst könnte man einen vorhandenen Beginn überschreiben
    if (detailId === ev.id && $('#timesBox')) $('#timesBox').innerHTML = `<div class="d-title">⏱ Arbeitszeit</div><p class="error">Arbeitszeiten konnten nicht geladen werden: ${esc(err.message)}</p>`;
    return;
  }
  if (detailId !== ev.id || !$('#timesBox')) return;
  drawTimes();
}
function drawTimes() {
  const ev = timesEv, box = $('#timesBox'); if (!box) return;
  const may = n => me?.role === 'admin' || n === me?.name;
  const isToday = ev.date === todayIso();
  // auch Personen mit Zeiten, die nicht mehr eingeteilt sind (Admins können sie ändern)
  const names = [...staff(ev), ...Object.keys(timesCur).filter(n => !staff(ev).includes(n))];
  const rows = names.map(n => {
    const t = timesCur[n], gone = !staff(ev).includes(n);
    if (gone && me?.role !== 'admin' && n !== me?.name) return '';
    if (timesEdit === n) return `<div class="tm-row edit" data-person="${esc(n)}"><b>${esc(n)}</b>
      <label>Beginn<input type="time" name="tmStart" value="${esc(t?.start || '')}"></label>
      <label>Ende<input type="time" name="tmEnd" value="${esc(t?.end || '')}"></label>
      <label>Pause (Min.)<input type="number" name="tmPause" min="0" max="600" step="5" value="${t?.pause ?? 30}"></label>
      <span class="tm-btns"><button type="button" class="primary" data-tm="save">Speichern</button><button type="button" data-tm="cancel">Abbrechen</button>${t ? '<button type="button" class="danger" data-tm="clear">Löschen</button>' : ''}</span>
      <p class="error tm-err" hidden></p></div>`;
    const txt = t ? `${esc(t.start)} – ${t.end ? esc(t.end) : '<i>läuft</i>'}${t.pause ? `, ${t.pause} Min. Pause` : ''}${t.end ? ` = <b>${fmtH(workMin(t))}</b>` : ''}` : '<span class="muted">noch nicht eingetragen</span>';
    const quick = !gone && may(n) && isToday && n === me?.name
      ? (!t ? '<button type="button" class="primary" data-tm="go">▶ Jetzt beginnen</button>' : !t.end ? '<button type="button" class="primary" data-tm="stop">■ Jetzt beenden</button>' : '') : '';
    const canEdit = gone ? me?.role === 'admin' : may(n);
    return `<div class="tm-row" data-person="${esc(n)}"><b>${esc(n)}${gone ? '<br><small class="muted">nicht mehr eingeteilt</small>' : ''}</b><span class="tm-txt">${txt}</span>
      <span class="tm-btns">${quick}${canEdit ? '<button type="button" data-tm="edit">Bearbeiten</button>' : ''}</span></div>`;
  }).join('');
  const total = Object.values(timesCur).reduce((a, t) => a + workMin(t), 0);
  box.innerHTML = `<div class="d-title">⏱ Arbeitszeit</div>${rows}${total && me?.role === 'admin' ? `<div class="tm-sum">Zusammen: <b>${fmtH(total)}</b></div>` : ''}`;
}
async function saveTime(person, body, row) {
  try {
    timesCur = (await api('PUT', `/api/events/${encodeURIComponent(timesEv.id)}/times`, { person, ...body })).times || {};
    timesEdit = null; drawTimes();
  } catch (err) {
    const e = row?.querySelector('.tm-err');
    if (e) { e.textContent = err.message; e.hidden = false; } else alert(err.message);
  }
}
$('#detailBody').addEventListener('click', e => {
  const b = e.target.closest('[data-tm]'); if (!b || !timesEv) return;
  const row = b.closest('[data-person]'), n = row.dataset.person, t = timesCur[n], act = b.dataset.tm;
  if (act === 'edit') { timesEdit = n; drawTimes(); return; }
  if (act === 'cancel') { timesEdit = null; drawTimes(); return; }
  if (act === 'go') return saveTime(n, { start: nowHm(), end: '', pause: 0, onlyNew: true });
  if (act === 'stop') {
    const end = nowHm();
    if (hmMin(end) <= hmMin(t.start)) return alert('Das Ende muss nach dem Beginn liegen. Bitte über „Bearbeiten“ eintragen.');
    let p = String(t.pause || (hmMin(end) - hmMin(t.start) > 360 ? 30 : 0)), msg = 'Wie viele Minuten Pause hattest du? (nur die Zahl, z. B. 30)';
    for (;;) {
      p = prompt(msg, p); if (p === null) return;
      if (/^\s*\d{1,3}\s*$/.test(p)) break;
      msg = 'Bitte nur eine Zahl in Minuten eintragen, z. B. 30 für eine halbe Stunde.';
    }
    return saveTime(n, { start: t.start, end, pause: parseInt(p, 10) });
  }
  if (act === 'clear') { if (confirm(`Arbeitszeit von ${n} löschen?`)) saveTime(n, { start: '', end: '' }, row); return; }
  if (act === 'save') saveTime(n, { start: row.querySelector('[name=tmStart]').value, end: row.querySelector('[name=tmEnd]').value,
    pause: parseInt(row.querySelector('[name=tmPause]').value || '0', 10) }, row);
});
// Stundenliste pro Monat
let timesList = [];
async function openTimes() {
  $('#dlgSettings').close();
  const admin = me?.role === 'admin';
  $('#timesPersonWrap').hidden = !admin;
  fillSelect($('#timesPerson'), settings.people.map(p => [p, p]), 'Alle Mitarbeiter');
  if (!$('#timesMonth').value) $('#timesMonth').value = todayIso().slice(0, 7);
  await loadTimes();
  $('#dlgTimes').showModal();
}
async function loadTimes() {
  try { timesList = (await api('GET', '/api/times?month=' + encodeURIComponent($('#timesMonth').value))).times || []; }
  catch (err) { $('#timesBody').innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  drawTimesList();
}
function timesRows() {
  const p = me?.role === 'admin' ? $('#timesPerson').value : '';
  return timesList.filter(t => !p || t.person === p);
}
function drawTimesList() {
  const rows = timesRows();
  const by = {};
  for (const t of rows) (by[t.person] ||= []).push(t);
  const d = iso => parseDate(iso).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit' });
  $('#timesBody').innerHTML = Object.entries(by).map(([person, list]) => `<h4 class="abs-h">${esc(person)} <span class="muted">· ${fmtH(list.reduce((a, t) => a + workMin(t), 0))}</span></h4>
    <table class="tm-table"><thead><tr><th>Tag</th><th>Termin</th><th>Beginn</th><th>Ende</th><th>Pause</th><th>Stunden</th>${me?.role === 'admin' ? '<th></th>' : ''}</tr></thead><tbody>
    ${list.map(t => `<tr><td>${esc(d(t.date))}</td><td>${esc(typeById(t.type).name)}${t.customer ? ' · ' + esc(t.customer) : ''}${t.deleted ? ' <small class="muted">(gelöscht)</small>' : ''}</td>
      <td>${esc(t.start)}</td><td>${t.end ? esc(t.end) : '<i>läuft</i>'}</td><td>${t.pause || 0} Min.</td><td>${t.end ? fmtH(workMin(t)) : ''}</td>
      ${me?.role === 'admin' ? `<td class="tm-act"><button type="button" data-tl="edit" data-eid="${esc(t.eventId)}" data-person="${esc(t.person)}" title="Ändern">✎</button><button type="button" class="danger" data-tl="del" data-eid="${esc(t.eventId)}" data-person="${esc(t.person)}" title="Löschen">✕</button></td>` : ''}</tr>`).join('')}</tbody></table>`).join('')
    || '<p class="hint">In diesem Monat sind keine Arbeitszeiten eingetragen.</p>';
}
// Admins: Einträge direkt in der Liste ändern oder löschen (auch bei gelöschten Terminen oder ausgeteilten Personen)
$('#timesBody').addEventListener('click', async e => {
  const b = e.target.closest('[data-tl]'); if (!b) return;
  const t = timesList.find(x => x.eventId === b.dataset.eid && x.person === b.dataset.person); if (!t) return;
  let body;
  if (b.dataset.tl === 'del') { if (!confirm(`Arbeitszeit von ${t.person} am ${parseDate(t.date).toLocaleDateString('de-AT')} löschen?`)) return; body = { start: '', end: '' }; }
  else {
    const v = prompt(`Arbeitszeit von ${t.person} am ${parseDate(t.date).toLocaleDateString('de-AT')}\nBeginn-Ende Pause, z. B. 07:00-15:30 30`, `${t.start}-${t.end || ''} ${t.pause || 0}`);
    if (v === null) return;
    const m = v.trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})?\s*(\d{1,3})?$/);
    if (!m) return alert('Bitte so eintragen: 07:00-15:30 30');
    const hm = x => x ? x.padStart(5, '0') : '';
    body = { start: hm(m[1]), end: hm(m[2]), pause: parseInt(m[3] || '0', 10) };
  }
  try { await api('PUT', `/api/events/${encodeURIComponent(t.eventId)}/times`, { person: t.person, ...body }); await loadTimes(); }
  catch (err) { alert(err.message); }
});
$('#timesMonth').addEventListener('change', loadTimes);
$('#timesPerson').addEventListener('change', drawTimesList);
$('#btnTimesCsv').onclick = () => {
  // Text, der mit = + - @ beginnt, würde Excel als Formel lesen: mit ' entschärfen
  const q = v => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return `"${x.replace(/"/g, '""')}"`; };
  const lines = [['Mitarbeiter', 'Datum', 'Terminart', 'Kunde', 'Beginn', 'Ende', 'Pause (Min.)', 'Stunden'].map(q).join(';'),
    ...timesRows().map(t => [t.person, t.date, typeById(t.type).name, t.customer, t.start, t.end, t.pause || 0, t.end ? (workMin(t) / 60).toFixed(2).replace('.', ',') : ''].map(q).join(';'))];
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Stunden-${$('#timesMonth').value}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#btnTimes').onclick = openTimes;
$('#btnTimesSide').onclick = openTimes;
$('#btnTimesClose').onclick = () => $('#dlgTimes').close();
/* ---------- Urlaub und Krankenstand ---------- */
const af = $('#formAbsence');
async function openAbsences() {
  $('#dlgSettings').close();
  const admin = me?.role === 'admin';
  $('#absPersonWrap').hidden = !admin;
  fillSelect(af.person, settings.people.map(p => [p, p]));
  af.person.value = settings.me || settings.people[0] || '';
  af.from.value = af.to.value = isoDate(cursor); af.kind.value = 'urlaub'; af.note.value = '';
  $('#absError').hidden = true;
  try { absences = (await api('GET', '/api/absences')).absences; cacheData(); } catch {}
  renderAbsences();
  $('#dlgAbsences').showModal();
}
function renderAbsences() {
  const from = isoDate(addDays(new Date(), -30));
  const list = absences.filter(a => typeof a.to === 'string' && typeof a.from === 'string' && a.to >= from).sort((a, b) => a.from.localeCompare(b.from) || a.person.localeCompare(b.person));
  const d = iso => parseDate(iso).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  const today = todayIso();
  $('#absList').innerHTML = list.map(a => `<div class="abs-item${a.to < today ? ' past' : ''}">
    <span class="abs-ico">${esc(absKind(a)[0])}</span>
    <span class="abs-txt"><b>${esc(a.person)}</b> · ${esc(absKind(a)[1])}<br><small>${esc(a.from === a.to ? d(a.from) : `${d(a.from)} bis ${d(a.to)}`)}${a.note ? ' · ' + esc(a.note) : ''}</small></span>
    ${me?.role === 'admin' || a.person === me?.name ? `<button type="button" class="danger" data-del="${esc(a.id)}">Löschen</button>` : ''}
  </div>`).join('') || '<p class="hint">Keine Abwesenheiten eingetragen.</p>';
}
af.from.addEventListener('change', () => { if (!af.to.value || af.to.value < af.from.value) af.to.value = af.from.value; });
af.addEventListener('submit', async e => {
  e.preventDefault();
  const btn = af.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    const r = await api('POST', '/api/absences', { person: af.person.value, from: af.from.value, to: af.to.value, kind: af.kind.value, note: af.note.value.trim() });
    absences.push(r.absence); cacheData(); renderAbsences(); render();
    af.note.value = ''; $('#absError').hidden = true;
    // eingeteilte Termine in diesem Zeitraum melden
    const clash = events.filter(ev => ev.date >= r.absence.from && ev.date <= r.absence.to && staff(ev).includes(r.absence.person));
    if (clash.length) alert(`Achtung: ${r.absence.person} ist in diesem Zeitraum bei ${clash.length} ${clash.length === 1 ? 'Termin' : 'Terminen'} eingeteilt:\n\n` +
      clash.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10).map(ev => `${fmtDay(ev)} ${ev.start} ${typeById(ev.type).name}: ${eventTitle(ev)}`).join('\n'));
  } catch (err) { $('#absError').textContent = err.message; $('#absError').hidden = false; }
  finally { btn.disabled = false; }
});
$('#absList').addEventListener('click', async e => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (!confirm('Diese Abwesenheit löschen?')) return;
  try { await api('DELETE', '/api/absences/' + encodeURIComponent(b.dataset.del)); absences = absences.filter(a => a.id !== b.dataset.del); cacheData(); renderAbsences(); render(); }
  catch (err) { $('#absError').textContent = err.message; $('#absError').hidden = false; }
});
$('#btnAbsences').onclick = openAbsences;
$('#btnAbsSide').onclick = openAbsences;
$('#btnAbsClose').onclick = () => $('#dlgAbsences').close();
/* ---------- Terminarten verwalten (nur Admins) ---------- */
let typeCounts = {}, typeEditId = null;
const tf = $('#formType');
async function openTypes() {
  $('#dlgSettings').close();
  $('#typeError').hidden = true; tf.hidden = true;
  try { await reloadTypes(); } catch (err) { alert(err.message); return; }
  $('#dlgTypes').showModal();
}
async function reloadTypes(r) {
  r = r || await api('GET', '/api/types');
  typeCfg = { items: r.items || {} }; typeCounts = r.counts || {};
  buildTypes(); cacheData(); refreshSelects(); render(); renderTypes();
}
function renderTypes() {
  const cnt = id => typeCounts[id] ? `${typeCounts[id]} ${typeCounts[id] === 1 ? 'Termin' : 'Termine'}` : 'keine Termine';
  const row = (t, i, list) => `<div class="type-row${t.deleted ? ' deleted' : ''}" data-tid="${esc(t.id)}">
    <span class="dot" style="--c:${esc(t.color)}"></span>
    <span class="type-name">${esc(t.name)}<small>${cnt(t.id)}${t.custom ? '' : ' · Vorschlag'}</small></span>
    <span class="type-actions">${t.deleted ? '<button type="button" data-act="restore">Wiederherstellen</button>' : `
      <button type="button" data-act="up" title="Nach oben" aria-label="Nach oben"${i ? '' : ' disabled'}>▲</button>
      <button type="button" data-act="down" title="Nach unten" aria-label="Nach unten"${i < list.length - 1 ? '' : ' disabled'}>▼</button>
      <button type="button" data-act="edit">Bearbeiten</button>
      <button type="button" data-act="delete" class="danger">Löschen</button>`}</span>
  </div>`;
  const gone = ALL_TYPES.filter(t => t.deleted);
  $('#typeList').innerHTML = TYPES.map(row).join('') || '<p class="hint">Noch keine Terminart. Leg oben deine erste an. Bis dahin heißen neue Termine „Sonstiges“.</p>';
  $('#btnTypesClear').hidden = !TYPES.some(t => !t.custom);
  $('#typeGoneBox').hidden = !gone.length; $('#typeGoneBox summary').textContent = `Gelöschte Terminarten (${gone.length})`; $('#typeGone').innerHTML = gone.map(row).join('');
}
function typeErr(msg) { $('#typeError').textContent = msg; $('#typeError').hidden = !msg; }
function syncTypeForm() {
  const place = tf.place.value;
  $('#typePlaceReqWrap').hidden = $('#typeAccessWrap').hidden = !place;
}
function editType(t) {
  typeEditId = t?.id || null;
  const fixed = t && FIXED_FIELD_TYPES.includes(t.id);
  $('#typeEditTitle').textContent = t ? `${t.name} bearbeiten` : 'Neue Terminart';
  tf.name.value = t?.name || ''; tf.color.value = t?.color || '#1f5fa8'; tf.invoiceName.value = t?.invoiceName || '';
  const sp = t ? (t.spec || fieldsSpec(t.fields)) : { customer: 'req', place: 'address', placeReq: true, phone: 'opt', access: false };
  tf.customer.value = sp.customer; tf.place.value = sp.place; tf.placeReq.checked = !!sp.placeReq; tf.phone.value = sp.phone; tf.access.checked = !!sp.access;
  $('#typeFields').hidden = fixed; $('#typeFixedHint').hidden = !fixed;
  syncTypeForm(); typeErr('');
  tf.hidden = false; tf.scrollIntoView({ block: 'nearest' }); tf.name.focus({ preventScroll: true });
}
tf.place.addEventListener('change', syncTypeForm);
$('#btnTypeNew').onclick = () => editType(null);
$('#btnTypeCancel').onclick = () => { tf.hidden = true; typeErr(''); };
tf.addEventListener('submit', async e => {
  e.preventDefault();
  const body = { name: tf.name.value.trim(), color: tf.color.value };
  if (!$('#typeInvWrap').hidden) body.invoiceName = tf.invoiceName.value.trim();
  if (!$('#typeFields').hidden) body.spec = { customer: tf.customer.value, place: tf.place.value, placeReq: tf.placeReq.checked, phone: tf.phone.value, access: tf.access.checked };
  const btn = tf.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await reloadTypes(typeEditId ? await api('PUT', '/api/types/' + encodeURIComponent(typeEditId), body) : await api('POST', '/api/types', body));
    tf.hidden = true; typeErr('');
  } catch (err) { typeErr(err.message); }
  finally { btn.disabled = false; }
});
$('#btnTypesClear').onclick = async () => {
  if (!confirm('Alle vorgeschlagenen Terminarten löschen?\n\nDeine eigenen Terminarten und alle Termine bleiben erhalten. Einzelne Vorschläge kannst du später wiederherstellen.')) return;
  try { await reloadTypes(await api('POST', '/api/types/delete-suggested', {})); typeErr(''); } catch (err) { typeErr(err.message); }
};
$('#typeGone').addEventListener('click', e => typeClick(e));
$('#typeList').addEventListener('click', e => typeClick(e));
async function typeClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('[data-tid]').dataset.tid, t = typeById(id), act = b.dataset.act;
  if (act === 'edit') return editType(t);
  const put = body => api('PUT', '/api/types/' + encodeURIComponent(id), body);
  try {
    if (act === 'delete') {
      const r = await api('GET', '/api/types'); const n = (r.counts || {})[id] || 0;
      if (!confirm(`Terminart „${t.name}“ löschen?\n\n${n ? `Es gibt ${n} ${n === 1 ? 'Termin' : 'Termine'} mit dieser Art. Sie bleiben mit allen Daten erhalten.` : 'Es gibt keine Termine mit dieser Art.'} Für neue Termine ist sie dann nicht mehr wählbar. Du kannst sie später wiederherstellen.${id === 'besichtigung' ? '\n\nHinweis: Folgetermine mit übernommenen Kundendaten gibt es nur bei der Besichtigung. Du kannst sie stattdessen auch umbenennen.' : ''}`)) return;
      await reloadTypes(await put({ deleted: true }));
    } else if (act === 'restore') {
      await reloadTypes(await put({ deleted: false }));
    } else if (act === 'up' || act === 'down') {
      const i = TYPES.findIndex(x => x.id === id), j = act === 'up' ? i - 1 : i + 1, o = TYPES[j]; if (!o) return;
      // Reihenfolge neu durchnummerieren, falls zwei Arten dieselbe Zahl haben
      const orders = TYPES.map(x => x.order);
      let a = t.order, c = o.order;
      if (a === c || new Set(orders).size !== orders.length) {
        const list = TYPES.map(x => x.id); [list[i], list[j]] = [list[j], list[i]];
        let last = null; for (const [k, tid] of list.entries()) last = await api('PUT', '/api/types/' + encodeURIComponent(tid), { order: k * 10 });
        await reloadTypes(last);
      } else {
        await put({ order: c }); await reloadTypes(await api('PUT', '/api/types/' + encodeURIComponent(o.id), { order: a }));
      }
    }
    typeErr('');
  } catch (err) { typeErr(err.message); }
}
$('#btnTypes').onclick = openTypes;
$('#btnTypesClose').onclick = () => $('#dlgTypes').close();
async function openUsers() {
  $('#dlgSettings').close();
  $('#userError').hidden = true;
  await renderUsers();
  $('#dlgUsers').showModal();
}
async function renderUsers() {
  users = (await api('GET', '/api/users')).users;
  $('#userList').innerHTML = users.map(u => `<div class="user-row ${u.active ? '' : 'inactive'}" data-uid="${u.id}">
    <span class="avatar">${esc(u.name.slice(0, 1).toUpperCase())}</span>
    <span class="user-name">${esc(u.name)}${u.role === 'admin' ? ' <span class="badge" style="--c:#1f5fa8">Admin</span>' : ''}${u.active ? '' : ' <span class="badge" style="--c:#98a2b3">gesperrt</span>'}${u.mustChange ? '<br><small>muss Passwort noch festlegen</small>' : ''}</span>
    ${u.id === me.id ? '<small>du</small>' : `<span class="user-actions">
      <button type="button" data-act="pw">Passwort</button>
      <button type="button" data-act="role">${u.role === 'admin' ? 'Kein Admin' : 'Admin'}</button>
      <button type="button" data-act="active">${u.active ? 'Sperren' : 'Entsperren'}</button>
      <button type="button" data-act="delete" class="danger">Löschen</button></span>`}
  </div>`).join('');
}
$('#userList').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const u = users.find(x => x.id === b.closest('[data-uid]').dataset.uid);
  let body;
  if (b.dataset.act === 'delete') {
    if (!confirm(`${u.name} wirklich löschen? ${u.name} kann sich dann nicht mehr anmelden. In bisherigen Terminen bleibt der Name stehen.`)) return;
    try { await api('DELETE', '/api/users/' + u.id); $('#userError').hidden = true; await renderUsers(); loadAll(); }
    catch (err) { $('#userError').textContent = err.message; $('#userError').hidden = false; }
    return;
  }
  if (b.dataset.act === 'pw') {
    const pw = prompt(`Neues Startpasswort für ${u.name} (mind. 8 Zeichen). ${u.name} legt danach ein eigenes fest.`);
    if (!pw) return; body = { password: pw };
  } else if (b.dataset.act === 'role') body = { role: u.role === 'admin' ? 'user' : 'admin' };
  else body = { active: !u.active };
  try { await api('PATCH', '/api/users/' + u.id, body); $('#userError').hidden = true; await renderUsers(); loadAll(); }
  catch (err) { $('#userError').textContent = err.message; $('#userError').hidden = false; }
});
$('#formNewUser').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('POST', '/api/users', { name: f.name.value.trim(), password: f.password.value, role: f.admin.checked ? 'admin' : 'user' });
    f.reset(); $('#userError').hidden = true; await renderUsers(); loadAll();
  } catch (err) { $('#userError').textContent = err.message; $('#userError').hidden = false; }
});
$('#btnUsers').onclick = openUsers;
$('#btnUsersClose').onclick = () => $('#dlgUsers').close();

/* ---------- Anmelden ---------- */
// mode: 'login' | 'setup' (erster Admin) | 'change' (eigenes Passwort festlegen)
function showLogin(mode, msg = '') {
  const v = $('#loginView');
  v.dataset.mode = mode;
  v.querySelectorAll('[data-for]').forEach(el => el.hidden = !el.dataset.for.split(' ').includes(mode));
  $('#btnOtherFirm').hidden = !tenant;
  $('#loginTitle').textContent = { firm: 'Welche Firma?', login: 'Anmelden', setup: 'Zugang einrichten', change: 'Passwort festlegen' }[mode];
  $('#loginMsg').textContent = msg; $('#loginMsg').hidden = !msg;
  $('#loginError').hidden = true;
  $('#formLogin').reset();
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  v.hidden = false;
  setTimeout(() => v.querySelector('input:not([hidden] input)')?.focus(), 50);
}
$('#formLogin').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, mode = $('#loginView').dataset.mode;
  const err = m => { $('#loginError').textContent = m; $('#loginError').hidden = false; };
  try {
    if (mode !== 'login' && mode !== 'firm' && f.password.value !== f.password2.value) return err('Die beiden Passwörter sind nicht gleich.');
    if (mode === 'firm') return await chooseFirm(f.firm.value);
    let r;
    if (mode === 'login') r = await api('POST', '/api/login', { name: f.name.value, password: f.password.value });
    else if (mode === 'setup') r = await api('POST', '/api/setup', { code: f.code.value, name: f.name.value, password: f.password.value });
    else r = await api('POST', '/api/me/password', { old: f.old.value, password: f.password.value });
    me = r.user;
    if (me.mustChange) return showLogin('change', `Hallo ${me.name}, bitte lege jetzt dein eigenes Passwort fest.`);
    $('#loginView').hidden = true;
    await loadAll();
  } catch (x) { err(x.message); }
});
/* ---------- Mehrere Firmen auf einer Adresse ---------- */
// Firma wählen: Alles, was dieses Gerät von einer anderen Firma gespeichert hat, wird vorher gelöscht
function switchTenant(t) {
  if (store.get('tenant', null)) for (const k of Object.keys(localStorage)) if (k.startsWith('gewerkplan.')) localStorage.removeItem(k);
  store.set('tenant', t); location.reload();
}
async function chooseFirm(code, setup = '') {
  if (!code.trim()) throw new Error('Bitte die Firmenkennung eintragen.');
  const { firm } = await api('POST', '/api/firm', { code });
  if (tenant && tenant.id !== firm.id) await pushUnsubscribe().catch(() => {});
  if (setup) history.replaceState(null, '', `#firma=${firm.code}&code=${encodeURIComponent(setup)}`);
  switchTenant(firm);
  await new Promise(() => {}); // Seite lädt neu
}
$('#btnOtherFirm').onclick = async () => {
  try { await pushUnsubscribe().catch(() => {}); await api('DELETE', '/api/firm'); switchTenant(null); } catch (x) { $('#loginError').textContent = x.message; $('#loginError').hidden = false; }
};
$('#btnFirmLink').onclick = e => copyText(e.target, `${location.origin}/#firma=${tenant.code}`);
// Einladung im Link: #firma=<Kennung> und beim ersten Admin zusätzlich &code=<Code>
let invite = null;
async function readInvite() {
  const h = new URLSearchParams(location.hash.slice(1)); if (!h.get('firma')) return;
  const code = h.get('firma').toLowerCase(), setup = h.get('code') || '';
  history.replaceState(null, '', location.pathname); // Code nicht in der Adresszeile stehen lassen
  if (tenant?.code !== code) {
    if (tenant && !confirm('Dieses Gerät ist schon bei einer anderen Firma angemeldet. Zur Firma aus der Einladung wechseln?')) return;
    await chooseFirm(code, setup); // lädt die Seite neu
  }
  if (setup) invite = setup;
}
async function start() {
  try {
    const r = await api('GET', '/api/firm');
    if (r.single) { if (tenant) { store.set('tenant', null); tenant = null; } }
    else {
      if (r.firm && !tenant) { tenant = r.firm; store.set('tenant', tenant); }
      else if (r.firm && r.firm.id !== tenant.id) return switchTenant(r.firm);
      else if (r.firm) { tenant = r.firm; store.set('tenant', tenant); }
      try { await readInvite(); } catch (x) { if (!r.firm) return firmStep(x.message); alert(x.message); }
      if (!r.firm) return firmStep(r.message);
    }
  } catch { /* offline: weiter mit den gespeicherten Daten */ }
  showBrand(); loadBrand();
  if (invite) { showLogin('setup', 'Lege hier Name und Passwort für den Admin fest.'); $('#formLogin').code.value = invite; $('#setupCodeWrap').hidden = $('#setupHint').hidden = true; invite = null; return; }
  try {
    me = (await api('GET', '/api/me')).user;
  } catch (x) {
    if (x.status === 401) {
      const st = await api('GET', '/api/status').catch(() => ({}));
      return showLogin(st.setupNeeded ? 'setup' : 'login');
    }
    // offline: zuletzt geladene Termine anzeigen
    render(); return;
  }
  if (me.mustChange) return showLogin('change', `Hallo ${me.name}, bitte lege jetzt dein eigenes Passwort fest.`);
  $('#loginView').hidden = true;
  loadAll().catch(() => {});
}

/* ---------- Erinnerungen ---------- */
/* Benachrichtigungen per Web Push: Abo je Gerät, Erinnerungen laufen am Server */
const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushOn = store.get('pushOn', false), pushChecked = '';
// Beim Start und in den Einstellungen am Server nachfragen, ob dieses Gerät noch angemeldet ist (z. B. nach Ablauf beim Push-Dienst
// oder wenn vorher eine andere Person hier angemeldet war)
async function pushCheck() {
  if (!me || !pushSupported() || Notification.permission === 'denied') return pushOn;
  let active = false;
  try { const sub = await pushSub(); if (sub) active = (await api('POST', '/api/push/status', { endpoint: sub.endpoint })).active; } catch { return pushOn; }
  pushOn = active; store.set('pushOn', active);
  return active;
}
async function pushSub() { const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('Service Worker nicht bereit')), 3000))]); return reg.pushManager.getSubscription(); }
async function updateNotifyButton() {
  const b = $('#btnNotify');
  $('#pushIos').hidden = !(isIos && !isStandalone);
  $('#btnPushTest').hidden = $('#btnPushOff').hidden = true;
  if (!pushSupported()) { b.disabled = true; b.textContent = isIos && !isStandalone ? 'Zuerst zum Home-Bildschirm hinzufügen' : 'Benachrichtigungen werden hier nicht unterstützt'; return; }
  if (Notification.permission === 'denied') { b.disabled = true; b.textContent = 'Benachrichtigungen sind blockiert (in den Browser-Einstellungen erlauben)'; return; }
  const active = await pushCheck();
  b.disabled = active; b.textContent = active ? '✓ Benachrichtigungen auf diesem Gerät aktiv' : 'Benachrichtigungen erlauben';
  $('#btnPushTest').hidden = $('#btnPushOff').hidden = !active;
}
const keyBytes = b64 => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); };
$('#btnNotify').onclick = async () => {
  const b = $('#btnNotify'); b.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') return;
    const { key } = await api('GET', '/api/push/key');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
    pushOn = true; store.set('pushOn', true);
    await syncPushPrefs();
  } catch (err) { alert('Benachrichtigungen konnten nicht eingeschaltet werden: ' + err.message); }
  finally { updateNotifyButton(); }
};
$('#btnPushTest').onclick = async () => {
  try { const sub = await pushSub(); await api('POST', '/api/push/test', { endpoint: sub?.endpoint }); alert('Testnachricht gesendet. Sie sollte in wenigen Sekunden erscheinen.'); }
  catch (err) { alert(err.message); }
};
$('#btnPushOff').onclick = async () => { await pushUnsubscribe(); updateNotifyButton(); };
async function pushUnsubscribe() {
  try { const sub = pushSupported() ? await pushSub() : null; if (sub) { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); } } catch {}
  pushOn = false; store.set('pushOn', false);
}
// nur von Geräten mit aktiver Benachrichtigung, sonst überschreibt ein altes Gerät die Einstellungen
const syncPushPrefs = () => !pushOn ? Promise.resolve() : api('PUT', '/api/push/prefs', { remindDay: settings.remindDay, remindDayTime: settings.remindDayTime, remindBefore: settings.remindBefore, remindMinutes: settings.remindMinutes, onlyMine: settings.onlyMine }).catch(() => {});
// Tippen auf eine Benachrichtigung: Termin öffnen
// fresh: Termine wurden gerade neu geladen. Sonst bei unbekanntem Termin (z. B. eben erst eingeteilt) zuerst neu laden.
function openFromHash(fresh) {
  const m = location.hash.match(/^#ev=([\w-]{1,80})$/); if (!m || !me) return;
  if (!events.some(x => x.id === m[1]) && !fresh) { loadAll().catch(() => {}); return; }
  history.replaceState(null, '', location.pathname + location.search);
  if (events.some(x => x.id === m[1])) { anyDialogOpen() && document.querySelectorAll('dialog[open]').forEach(d => d.close()); openDetail(m[1]); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => {
  if (e.data?.open) { const u = new URL(e.data.open); location.hash = u.hash; openFromHash(); }
});

async function notify(title, body, tag) {
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
  if (reg) reg.showNotification(title, { body, tag, icon: 'icon-192.png' });
  else new Notification(title, { body, tag });
}
function checkReminders() {
  if (pushOn) return; // Erinnerungen kommen dann vom Server, sonst doppelt
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const sent = store.get('sent', {});
  const now = new Date();
  for (const ev of events) {
    if (settings.onlyMine && settings.me && !staff(ev).includes(settings.me)) continue;
    const start = eventStart(ev);
    if (start < now) continue;
    const t = typeById(ev.type);
    const what = `${t.name}: ${eventTitle(ev)}`;
    const stamp = `${ev.date}T${ev.start}`;
    if (settings.remindDay) {
      const [h, m] = settings.remindDayTime.split(':').map(Number);
      const at = addDays(parseDate(ev.date), -1); at.setHours(h, m, 0, 0);
      const key = `${ev.id}|day|${stamp}`;
      if (now >= at && !sent[key]) { notify('Morgen: ' + what, `${ev.start} Uhr · ${staff(ev).join(', ')}`, key); sent[key] = 1; }
    }
    if (settings.remindBefore) {
      const at = new Date(start.getTime() - settings.remindMinutes * 60000);
      const key = `${ev.id}|before|${stamp}`;
      if (now >= at && !sent[key]) { notify(`In ${Math.round((start - now) / 60000)} Min.: ${what}`, `${ev.start} Uhr · ${staff(ev).join(', ')}${eventPlace(ev) ? ' · ' + eventPlace(ev) : ''}`, key); sent[key] = 1; }
    }
  }
  store.set('sent', sent);
}


/* ---------- PC-Ansicht: Zeitraster, Mini-Kalender, Legende ---------- */
const DESK = matchMedia('(min-width: 900px)');
const H_START = 6, H_END = 22, H_PX = 52; // sichtbare Stunden und Höhe pro Stunde
const toMin = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fromMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// Überlappende Termine nebeneinander legen
function layoutColumn(evs) {
  const items = evs.map(ev => ({ ev, s: toMin(ev.start), e: Math.max(toMin(ev.end), toMin(ev.start) + 15) }))
    .sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], clusterEnd = -1;
  const flush = () => { const n = Math.max(...cluster.map(i => i.lane)) + 1; cluster.forEach(i => i.lanes = n); cluster = []; };
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) flush();
    const used = new Set(cluster.filter(c => c.e > it.s).map(c => c.lane));
    it.lane = 0; while (used.has(it.lane)) it.lane++;
    cluster.push(it); clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return items;
}

function timeGridHtml(columns, list) {
  const hours = [];
  for (let h = H_START; h < H_END; h++) hours.push(h);
  const height = (H_END - H_START) * H_PX;
  const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  const head = columns.map(c => `<div class="tg-head ${c.today ? 'today' : ''}">${c.label}</div>`).join('');
  const cols = columns.map(c => {
    const evs = layoutColumn(list.filter(c.match)).map(({ ev, s, e, lane, lanes }) => {
      const t = typeById(ev.type);
      const top = Math.max(0, (s - H_START * 60) / 60 * H_PX);
      const bottom = Math.min(height, (e - H_START * 60) / 60 * H_PX);
      if (bottom <= 0 || top >= height) return '';
      const w = 100 / lanes;
      const place = eventPlace(ev);
      const h = Math.max(bottom - top - 2, 20);
      return `<button class="tg-ev event-tile ${h < 60 ? 'short' : ''}${resCls(ev)}" data-id="${esc(ev.id)}" style="--c:${t.color};top:${top}px;height:${h}px;left:calc(${lane * w}% + 2px);width:calc(${w}% - 4px)" title="${esc(t.name)} · ${esc(eventTitle(ev))}">
        <span class="tg-time">${esc(ev.start)}–${esc(ev.end)}</span>
        <span class="tg-title">${firmTag(ev)}${isReserved(ev) ? '<span class="res-badge">Reserviert</span> ' : ''}${esc(eventTitle(ev))}</span>
        <span class="tg-meta">${esc(t.name)}${c.showPerson ? ' · ' + esc(staff(ev).join(', ')) : staff(ev).length > 1 ? ' · mit ' + esc(staff(ev).filter(n => n !== c.person).join(', ')) : ''}</span>
        ${place ? `<span class="tg-meta">${esc(place)}</span>` : ''}
      </button>`;
    }).join('');
    const nowLine = c.today && nowMin >= H_START * 60 && nowMin <= H_END * 60
      ? `<div class="tg-now" style="top:${(nowMin - H_START * 60) / 60 * H_PX}px"></div>` : '';
    return `<div class="tg-col ${c.today ? 'today' : ''}${c.absent ? ' absent' : ''}" data-date="${c.date}" data-person="${esc(c.person || '')}" style="height:${height}px">${evs}${nowLine}</div>`;
  }).join('');
  const axis = hours.map(h => `<div class="tg-hour" style="height:${H_PX}px">${pad(h)}:00</div>`).join('');
  return `<div class="tg" style="--cols:${columns.length};--hpx:${H_PX}px">
    <div class="tg-corner"></div>${head}
    <div class="tg-axis">${axis}</div>${cols}
  </div>`;
}

function renderDesktopGrid(list) {
  if (view === 'day') {
    const iso = isoDate(cursor);
    const p = $('#filterPerson').value;
    const people = p ? [p] : settings.people;
    const cols = people.map(person => ({ label: esc(person) + (absOf(person, iso) ? `<small class="abs-tag">${esc(absKind(absOf(person, iso)).join(' '))}</small>` : ''), absent: !!absOf(person, iso), date: iso, person, today: iso === todayIso(),
      match: e => e.date === iso && staff(e).includes(person) }));
    const others = list.filter(e => e.date === iso && !staff(e).some(x => people.includes(x)));
    if (others.length) cols.push({ label: 'Andere', date: iso, today: iso === todayIso(), showPerson: true,
      match: e => e.date === iso && !staff(e).some(x => people.includes(x)) });
    return timeGridHtml(cols, list);
  }
  const s = startOfWeek(cursor);
  const cols = [...Array(7)].map((_, i) => {
    const d = addDays(s, i), iso = isoDate(d);
    const abs = absOn(iso);
    return { label: `${d.toLocaleDateString('de-AT', { weekday: 'short' })} <b>${d.getDate()}.${d.getMonth() + 1}.</b>` +
      (abs.length ? `<small class="abs-tag" title="${esc(abs.map(absLabel).join(', '))}">${esc(abs.map(a => absKind(a)[0] + ' ' + a.person).join(', '))}</small>` : '') + partnersOn(iso).map(partnerChip).join(''),
      date: iso, today: iso === todayIso(), showPerson: true, match: e => e.date === iso };
  });
  return timeGridHtml(cols, list);
}

function renderSidebar() {
  if (!DESK.matches) return;
  // Mini-Kalender
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const s = startOfWeek(first);
  const busy = new Set(filtered().map(e => e.date));
  let html = `<div class="mini-title">${esc(fmtMonth(cursor))}</div><div class="mini-grid">` +
    ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(d => `<span class="mini-wd">${d}</span>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = addDays(s, i), iso = isoDate(d);
    if (i >= 35 && d.getMonth() !== cursor.getMonth()) break;
    const cls = [d.getMonth() !== cursor.getMonth() ? 'other' : '', iso === todayIso() ? 'today' : '',
      iso === isoDate(cursor) ? 'sel' : '', busy.has(iso) ? 'busy' : ''].join(' ');
    html += `<button class="mini-day ${cls}" data-date="${iso}">${d.getDate()}</button>`;
  }
  $('#mini').innerHTML = html + '</div>';
  // Legende Terminarten (klickbar = Filter)
  const ft = $('#filterType').value;
  const counts = {};
  events.forEach(e => counts[e.type] = (counts[e.type] || 0) + 1);
  $('#legend').innerHTML = ALL_TYPES.filter(t => !t.deleted || counts[t.id]).map(t => `<button class="leg ${ft === t.id ? 'on' : ''} ${ft && ft !== t.id ? 'off' : ''}" data-type="${t.id}">
    <span class="dot" style="--c:${t.color}"></span>${esc(t.name)}${t.deleted ? ' <small>(gelöscht)</small>' : ''}<span class="cnt">${counts[t.id] || ''}</span></button>`).join('');
  const fp = $('#filterPerson').value;
  $('#peopleLegend').innerHTML = settings.people.map(p => `<button class="leg ${fp === p ? 'on' : ''} ${fp && fp !== p ? 'off' : ''}" data-person="${esc(p)}">
    <span class="avatar">${esc(p.slice(0, 1).toUpperCase())}</span>${esc(p)}</button>`).join('');
}

$('#sidebar').addEventListener('click', e => {
  const day = e.target.closest('.mini-day');
  if (day) { cursor = parseDate(day.dataset.date); if (view === 'month') view = 'day'; return render(); }
  const ty = e.target.closest('[data-type]');
  if (ty) { const f = $('#filterType'); f.value = f.value === ty.dataset.type ? '' : ty.dataset.type; return render(); }
  const pe = e.target.closest('[data-person]');
  if (pe) { const f = $('#filterPerson'); f.value = f.value === pe.dataset.person ? '' : pe.dataset.person; return render(); }
});
$('#btnAddSide').onclick = () => openForm(null);
DESK.addEventListener('change', () => render());

/* ---------- Ereignisse ---------- */
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => { view = b.dataset.view; render(); });
$('#btnPrev').onclick = () => move(-1);
$('#btnNext').onclick = () => move(1);
$('#btnToday').onclick = () => { cursor = new Date(); cursor.setHours(0, 0, 0, 0); render(); };
$('#filterFirm').onchange = () => { store.set('firmFilter', $('#filterFirm').value); showBrand(); render(); };
$('#filterPerson').onchange = render;
$('#filterType').onchange = render;
$('#btnAdd').onclick = () => openForm(null);
$('#btnSettings').onclick = openSettings;
$('#view').addEventListener('click', e => {
  const ev = e.target.closest('.event, .event-tile');
  if (ev) return openDetail(ev.dataset.id);
  const col = e.target.closest('.tg-col');
  if (col) { // Klick in eine freie Stelle im Raster: neuer Termin zu dieser Zeit
    const y = e.clientY - col.getBoundingClientRect().top;
    const m = Math.min(Math.max(H_START * 60 + Math.floor(y / H_PX * 2) * 30, 0), 23 * 60);
    cursor = parseDate(col.dataset.date);
    return openForm(null, { date: col.dataset.date, start: fromMin(m), end: fromMin(Math.min(m + 60, 23 * 60 + 59)),
      ...(col.dataset.person ? { people: [col.dataset.person] } : {}) });
  }
  const cell = e.target.closest('.cell');
  if (cell) { cursor = parseDate(cell.dataset.date); view = 'day'; render(); }
});

/* ---------- Start ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => reg.update()).catch(() => {});
  // Neue Version aktiv geworden: Seite einmal neu laden
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
refreshSelects();
render();
checkReminders();
setInterval(checkReminders, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) loadAll().catch(() => render()); });
start();

/* ---------- Passwort anzeigen / verbergen ---------- */
document.querySelectorAll('input[type=password]').forEach(inp => {
  const wrap = document.createElement('span'); wrap.className = 'pw-wrap';
  inp.replaceWith(wrap); wrap.append(inp);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'pw-toggle'; btn.textContent = '👁';
  btn.title = 'Passwort anzeigen'; btn.setAttribute('aria-label', 'Passwort anzeigen');
  btn.onclick = () => {
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.textContent = show ? '🙈' : '👁';
    btn.title = show ? 'Passwort verbergen' : 'Passwort anzeigen';
    btn.setAttribute('aria-label', btn.title);
    inp.focus();
  };
  wrap.append(btn);
  // nach dem Absenden wieder verbergen
  inp.form?.addEventListener('submit', () => { inp.type = 'password'; btn.textContent = '👁'; btn.title = 'Passwort anzeigen'; btn.setAttribute('aria-label', btn.title); });
});


/* ---------- Kalkulation (nur Admins, der Server gibt sie Mitarbeitern nicht heraus) ---------- */
const VAT = 0.2;
const RATE_FIELDS = {
  sell: [['rateSell', 'Arbeitsstunde pro Mitarbeiter', '€/Std.'], ['truckSell', 'LKW pro Tag', '€'], ['kmSell', 'Kilometer', '€/km'],
    ['hvSell', 'Halteverbot (Pauschale)', '€'], ['surchargeRate', 'Zuschlag Tragen ohne Lift ab 1. Stock, pro Mitarbeiter und Stunde', '€/Std.'], ['disposalSell', 'Entsorgung pro Tonne', '€/t']],
  cost: [['rateCost', 'Lohn pro Stunde (mit Nebenkosten)', '€/Std.'], ['truckCost', 'LKW und Sprit pro Tag', '€'],
    ['hvCost', 'Halteverbot-Gebühr', '€'], ['disposalCost', 'Deponie pro Tonne', '€/t']],
};
let calcRates = null;
const getRates = async () => calcRates || (calcRates = (await api('GET', '/api/calc-rates')).rates || {});
const getCalc = async id => (await api('GET', `/api/events/${encodeURIComponent(id)}/calc`)).calc;
const putCalc = (id, c) => { const { updated, updatedBy, ...v } = c; return api('PUT', `/api/events/${encodeURIComponent(id)}/calc`, v); };
const eur = n => (Math.round((n || 0) * 100) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
// Zahl aus Eingabe: „1.500,50“, „1500,5“, „2.000“ und „1500.5“ werden richtig gelesen
const num = v => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let t = String(v ?? '').replace(/[\s€]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = parseFloat(t); return Number.isFinite(n) ? n : 0;
};
// Zuschlag Tragen: irgendeine Adresse ab dem 1. Stock ohne (großen) Lift
const needsCarry = pairs => pairs.some(([f, l]) => f && floorLevel(f) >= 1 && (l === 'Nein' || (l || '').startsWith('Ja, aber klein')));
const TRUCK_TYPES = ['uebersiedlung', 'transport', 'raeumung', 'hv'];
// Vorschlag aus dem Termin und den Standardsätzen
function calcDefaults(ev, r) {
  const hours = Math.max(0, (toMin(ev.end) - toMin(ev.start)) / 60);
  const hv = ev.type === 'hv' || [ev.noParking, ev.fromNoParking, ev.toNoParking].includes('Ja');
  const carry = needsCarry([[ev.floor, ev.lift], [ev.fromFloor, ev.fromLift], [ev.toFloor, ev.toLift]]);
  return {
    // Besichtigung: Leute und Dauer der Besichtigung sagen nichts über den Auftrag, daher neutraler Vorschlag
    workers: ev.type === 'besichtigung' ? 2 : staff(ev).length || 1, hours: ev.type === 'besichtigung' ? 4 : Math.round(hours * 100) / 100, rateSell: num(r.rateSell),
    truckCount: TRUCK_TYPES.includes(ev.type) || typeById(ev.type).custom || ev.type === 'besichtigung' ? 1 : 0, truckSell: num(r.truckSell), km: 0, kmSell: num(r.kmSell),
    hvSell: hv ? num(r.hvSell) : 0, surchargeRate: carry ? num(r.surchargeRate) : 0, materialSell: 0,
    disposalM3: 0, disposalSell: num(r.disposalSell), extraSell: 0, agreedNet: 0,
    rateCost: num(r.rateCost), truckCost: num(r.truckCost), hvCost: hv ? num(r.hvCost) : 0, disposalCost: num(r.disposalCost),
    otherCost: 0, subs: [],
  };
}
function calcTotals(c) {
  const sell = [
    ['Arbeit', `${c.workers} Mitarbeiter × ${String(c.hours).replace('.', ',')} Std. × ${eur(c.rateSell)}`, c.workers * c.hours * c.rateSell],
    ['LKW', `${c.truckCount} × ${eur(c.truckSell)}`, c.truckCount * c.truckSell],
    ['Fahrt', `${c.km} km × ${eur(c.kmSell)}`, c.km * c.kmSell],
    ['Halteverbot', '', c.hvSell],
    ['Zuschlag Tragen ohne Lift', `${c.workers} Mitarbeiter × ${String(c.hours).replace('.', ',')} Std. × ${eur(c.surchargeRate)}`, c.workers * c.hours * c.surchargeRate],
    ['Material', 'Kartons, Folie usw.', c.materialSell],
    ['Entsorgung', `${String(c.disposalM3).replace('.', ',')} t × ${eur(c.disposalSell)}`, c.disposalM3 * c.disposalSell],
    ['Sonstiges', '', c.extraSell],
  ].filter(x => x[2]);
  const cost = [
    ['Lohn', `${c.workers} × ${String(c.hours).replace('.', ',')} Std. × ${eur(c.rateCost)}`, c.workers * c.hours * c.rateCost],
    ['LKW und Sprit', `${c.truckCount} × ${eur(c.truckCost)}`, c.truckCount * c.truckCost],
    ['Halteverbot-Gebühr', '', c.hvCost],
    ['Deponie', `${String(c.disposalM3).replace('.', ',')} t × ${eur(c.disposalCost)}`, c.disposalM3 * c.disposalCost],
    ...(c.subs || []).filter(x => num(x.cost)).map(x => ['Subunternehmen', x.name || '', num(x.cost)]),
    ['Sonstige Kosten', '', c.otherCost],
  ].filter(x => x[2]);
  const netCalc = sell.reduce((a, x) => a + x[2], 0);
  const net = c.agreedNet > 0 ? c.agreedNet : netCalc;
  const costSum = cost.reduce((a, x) => a + x[2], 0);
  return { sell, cost, netCalc, net, vat: net * VAT, gross: net * (1 + VAT), costSum, profit: net - costSum };
}
const kRow = ([label, sub, v]) => `<div class="k-row"><span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><b>${eur(v)}</b></div>`;
// Besichtigung: nur der Preis für den Kunden, kein Gewinn und keine Kosten
const priceOnly = ev => ev?.type === 'besichtigung';
function calcHtml(c, saved, onlyPrice, offerBtn = '') {
  const t = calcTotals(c);
  const pct = t.net > 0 ? Math.round(t.profit / t.net * 100) : 0;
  const costPct = t.net > 0 ? Math.min(100, Math.max(0, Math.round(t.costSum / t.net * 100))) : 100;
  const head = onlyPrice
    ? `<div class="k-price"><div class="d-title">Zu verrechnender Gesamtpreis <span class="lock">🔒 nur Admins</span></div>
        <div class="v">${eur(t.gross)}</div><div>brutto, davon netto ${eur(t.net)} + 20 % MwSt ${eur(t.vat)}</div></div>`
    : '';
  return (onlyPrice ? head : `<div class="k-profit ${t.profit < 0 ? 'neg' : ''}"><div class="d-title">${t.profit < 0 ? 'Verlust' : 'Gewinn'} <span class="lock">🔒 nur Admins</span></div>
      <div class="v">${eur(t.profit)}</div><div>${t.net > 0 ? `${pct} % vom Nettopreis` : 'Noch kein Preis'}</div>
      <div class="k-bar"><i style="width:${costPct}%"></i><u style="width:${100 - costPct}%"></u></div>
      <div class="k-leg"><span>Kosten ${eur(t.costSum)}</span><span>Netto ${eur(t.net)}</span></div></div>`) + `
    <section class="d-sec"><div class="d-title">Preis für den Kunden</div>
      ${t.sell.map(kRow).join('') || '<div class="hint">Noch keine Preise eingetragen.</div>'}
      ${c.agreedNet > 0 ? `<div class="k-sum k-mut"><span>Berechnet</span><span>${eur(t.netCalc)}</span></div><div class="k-sum"><span>Vereinbarter Preis netto</span><span>${eur(t.net)}</span></div>`
        : `<div class="k-sum"><span>Netto</span><span>${eur(t.net)}</span></div>`}
      <div class="k-sum k-mut"><span>+ 20 % MwSt</span><span>${eur(t.vat)}</span></div>
      <div class="k-sum big"><span>${onlyPrice ? 'Gesamtpreis brutto' : 'Brutto'}</span><span>${eur(t.gross)}</span></div></section>
    ${onlyPrice ? '' : `<section class="d-sec"><div class="d-title">Unsere Kosten</div>
      ${t.cost.map(kRow).join('') || '<div class="hint">Noch keine Kosten eingetragen.</div>'}
      <div class="k-sum big"><span>Kosten gesamt</span><span>${eur(t.costSum)}</span></div></section>`}
    ${onlyPrice && saved ? `<button type="button" class="price-btn" id="btnShowPrice"><span>${c.agreedNet > 0 ? 'Pauschalpreis' : 'Gesamtpreis'}</span>${eur(t.gross)}<small>inkl. 20 % MwSt · zum Herzeigen antippen</small></button>` : ''}
    <div class="calc-actions">${onlyPrice ? '<button type="button" class="primary" id="btnWizard">🧮 Schritt für Schritt kalkulieren</button>' : ''}
      ${offerBtn}
      <button type="button" class="${onlyPrice ? '' : 'primary'}" id="btnCalcEdit">✏️ ${onlyPrice ? 'Alle Werte bearbeiten' : 'Kalkulation anpassen'}</button></div>
    <div class="d-foot">${saved ? `Kalkulation gespeichert von ${esc(saved.updatedBy || '')}, ${esc(new Date(saved.updated).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }))}`
      : 'Vorschlag aus Termin und Standardsätzen, noch nicht gespeichert.'}</div>`;
}
let calcEvent = null, calcSaved = null, calcBase = null, calcBaseFrom = '';
// Kalkulation, die gerade gilt: eigene, sonst die der Besichtigung bzw. des ersten Tags
const calcNow = () => calcSaved || calcBase;
const getOffer = async id => (await api('GET', `/api/events/${encodeURIComponent(id)}/offer`)).offer;
// Woher Kalkulation und Angebot eines Folgetermins kommen: Besichtigung, sonst erster Tag einer Serie
const parentIds = ev => [ev.fromVisit, ev.series && ev.series !== ev.id ? ev.series : null].filter(Boolean);
async function renderCalcBox(ev) {
  const box = $('#calcBox'); if (!box) return;
  try {
    const [r, saved, own] = await Promise.all([getRates(), getCalc(ev.id), getOffer(ev.id).catch(() => null)]);
    // Folgetermin ohne eigene Kalkulation bzw. ohne eigenes Angebot: die der Besichtigung (oder des ersten Tags) nehmen
    let base = null, baseFrom = '', parentOffer = null, parentId = null;
    for (const pid of parentIds(ev)) {
      const label = pid === ev.fromVisit ? 'aus der Besichtigung' : 'vom ersten Tag';
      if (!saved && !base) { const pc = await getCalc(pid).catch(() => null); if (pc) { base = pc; baseFrom = label; } }
      if (!own && !parentOffer) { const po = await getOffer(pid).catch(() => null); if (po) { parentOffer = po; parentId = pid; } }
    }
    if (detailId !== ev.id) return;
    calcEvent = ev; calcSaved = saved; calcBase = base; calcBaseFrom = baseFrom;
    const cur = saved || base;
    const c = { ...calcDefaults(ev, r), ...(cur || {}) };
    const empty = !Object.values(r).some(v => num(v));
    const only = priceOnly(ev);
    const sum = !cur ? '(Vorschlag)' : (only ? `· Gesamtpreis ${eur(calcTotals(c).gross)}` : `· Gewinn ${eur(calcTotals(c).profit)}`) + (base ? ` (${baseFrom})` : '');
    const offerBtn = own ? `<button type="button" class="offer-btn" id="btnOffer">📄 Angebot ${esc(own.no)} öffnen</button>`
      : parentOffer ? `<button type="button" class="offer-btn" id="btnOfferPdf" data-parent="${esc(parentId)}">📄 Angebot ${esc(parentOffer.no)} als PDF</button>
        <p class="hint offer-note">Das Angebot wurde ${parentId === ev.fromVisit ? 'in der Besichtigung' : 'am ersten Tag'} erstellt und kann nur dort geändert werden.</p>`
      : cur ? '<button type="button" class="offer-btn" id="btnOffer">📄 Angebot erstellen</button>' : '';
    box.innerHTML = `<details class="calc" ${cur ? 'open' : ''}><summary>💶 Kalkulation ${sum}</summary>
      ${empty ? '<p class="hint">Tipp: Trag zuerst unter ⚙︎ → „Kalkulation: Standardsätze“ eure Sätze ein, dann rechnet die App alles vor.</p>' : ''}
      ${base ? `<p class="hint">Diese Kalkulation kommt ${baseFrom}. Passt du sie hier an, bekommt dieser Termin eine eigene.</p>` : ''}
      ${calcHtml(c, cur, only, offerBtn)}</details>`;
  } catch (err) { box.innerHTML = ''; }
}
// Bearbeiten
const CALC_SELL = [['workers', 'Mitarbeiter', ''], ['hours', 'Stunden', 'Std.'], ['rateSell', 'Stundensatz pro Mitarbeiter', '€'],
  ['truckCount', 'Anzahl LKW', ''], ['truckSell', 'LKW pro Tag', '€'], ['km', 'Kilometer', 'km'], ['kmSell', 'pro km', '€'],
  ['hvSell', 'Halteverbot', '€'], ['surchargeRate', 'Zuschlag Tragen ohne Lift pro Std.', '€'], ['materialSell', 'Material', '€'],
  ['disposalM3', 'Entsorgung Menge', 't'], ['disposalSell', 'Entsorgung pro Tonne', '€/t'], ['extraSell', 'Sonstiges', '€'],
  ['agreedNet', 'Vereinbarter Preis netto (leer = berechnet)', '€', true]];
const CALC_COST = [['rateCost', 'Lohn pro Stunde', '€'], ['truckCost', 'LKW und Sprit pro LKW', '€'], ['hvCost', 'Halteverbot-Gebühr', '€'],
  ['disposalCost', 'Deponie pro Tonne', '€/t'], ['otherCost', 'Sonstige Kosten', '€']];
const calcInput = ([k, label, unit, wide], v) => `<label class="${wide ? 'wide' : ''}">${esc(label)}<span class="unit-wrap"><input type="text" inputmode="decimal" name="${esc(k)}" value="${v ? esc(String(v).replace('.', ',')) : ''}" placeholder="0">${unit ? `<span class="unit">${unit}</span>` : ''}</span></label>`;
const subRow = (x = {}) => `<div class="sub-row"><input type="text" class="sub-name" placeholder="Firma" value="${esc(x.name || '')}">
  <span class="unit-wrap"><input type="text" inputmode="decimal" class="sub-cost" placeholder="0" value="${x.cost ? String(x.cost).replace('.', ',') : ''}"><span class="unit">€</span></span>
  <button type="button" class="sub-del" aria-label="Entfernen">×</button></div>`;
// Ändert sich die Entladestelle, wird der Tragezuschlag neu vorgeschlagen
function wzSetAccess(key, val) {
  if (wz.c[key] !== val && ['toAddress', 'toFloor', 'toLift'].includes(key)) wz.carryTouched = false;
  wz.c[key] = val;
  if (key === 'toAddress' && !val) { wz.c.toFloor = ''; wz.c.toLift = ''; }
}
function readCalcForm() {
  const f = $('#formCalc'), c = {};
  for (const [k] of [...CALC_SELL, ...CALC_COST]) c[k] = num(f.elements[k].value);
  c.subs = [...document.querySelectorAll('#calcSubs .sub-row')].map(r => ({ name: r.querySelector('.sub-name').value.trim(), cost: num(r.querySelector('.sub-cost').value) }))
    .filter(x => x.name || x.cost);
  return c;
}
function updateCalcLive() {
  const t = calcTotals(readCalcForm());
  if (priceOnly(calcEvent)) { $('#calcLive').innerHTML = `<span>Netto <b>${eur(t.net)}</b></span><span>Gesamtpreis brutto <b>${eur(t.gross)}</b></span>`; return; }
  $('#calcLive').innerHTML = `<span>Netto <b>${eur(t.net)}</b></span><span>Kosten <b>${eur(t.costSum)}</b></span><span class="${t.profit < 0 ? 'neg' : 'pos'}">${t.profit < 0 ? 'Verlust' : 'Gewinn'} <b>${eur(t.profit)}</b></span>`;
}
async function openCalcEdit() {
  const ev = calcEvent; if (!ev) return;
  const c = { ...calcDefaults(ev, await getRates()), ...(calcNow() || {}) };
  $('#calcFor').textContent = `${typeById(ev.type).name}: ${eventTitle(ev)}, ${parseDate(ev.date).toLocaleDateString('de-AT')}`;
  $('#calcSell').innerHTML = CALC_SELL.map(d => calcInput(d, c[d[0]])).join('');
  $('#calcCost').innerHTML = CALC_COST.map(d => calcInput(d, c[d[0]])).join('');
  $('#calcSubs').innerHTML = (c.subs || []).map(subRow).join('');
  $('#calcCost').closest('fieldset').hidden = priceOnly(ev); // Besichtigung: keine Kosten
  $('#calcError').hidden = true;
  updateCalcLive();
  $('#dlgDetail').close();
  $('#dlgCalc').showModal();
}
$('#detailBody').addEventListener('click', e => { if (e.target.closest('#btnCalcEdit')) openCalcEdit(); });
$('#formCalc').addEventListener('input', updateCalcLive);
$('#btnAddSub').onclick = () => { $('#calcSubs').insertAdjacentHTML('beforeend', subRow()); $('#calcSubs .sub-row:last-child .sub-name').focus(); };
$('#calcSubs').addEventListener('click', e => { const d = e.target.closest('.sub-del'); if (d) { d.closest('.sub-row').remove(); updateCalcLive(); } });
const backToDetail = () => { if (calcEvent) openDetail(calcEvent.id); };
$('#btnCalcCancel').onclick = () => { $('#dlgCalc').close(); backToDetail(); };
$('#btnCalcReset').onclick = async () => {
  if (!confirm('Kalkulation dieses Termins löschen? Danach zeigt die App wieder den Vorschlag aus den Standardsätzen.')) return;
  try { await api('DELETE', `/api/events/${encodeURIComponent(calcEvent.id)}/calc`); $('#dlgCalc').close(); backToDetail(); }
  catch (err) { $('#calcError').textContent = err.message; $('#calcError').hidden = false; }
};
$('#formCalc').addEventListener('submit', async e => {
  e.preventDefault();
  // Entladeadresse kommt nur aus dem Assistenten und darf hier nicht verloren gehen
  const keep = {}; for (const k of ['toAddress', 'toFloor', 'toLift']) if (calcNow()?.[k]) keep[k] = calcNow()[k];
  try { await putCalc(calcEvent.id, { ...readCalcForm(), ...keep }); $('#dlgCalc').close(); backToDetail(); }
  catch (err) { $('#calcError').textContent = 'Speichern hat nicht geklappt: ' + err.message; $('#calcError').hidden = false; }
});
// Standardsätze
$('#btnRates').onclick = async () => {
  calcRates = null;
  let r = {};
  try { r = await getRates(); } catch (err) { return alert(err.message); }
  $('#ratesSell').innerHTML = RATE_FIELDS.sell.map(d => calcInput(d, r[d[0]])).join('');
  $('#ratesCost').innerHTML = RATE_FIELDS.cost.map(d => calcInput(d, r[d[0]])).join('');
  $('#ratesError').hidden = true;
  $('#dlgRates').showModal();
};
$('#btnRatesCancel').onclick = () => $('#dlgRates').close();
$('#formRates').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, r = {};
  for (const [k] of [...RATE_FIELDS.sell, ...RATE_FIELDS.cost]) r[k] = num(f.elements[k].value);
  try { calcRates = (await api('PUT', '/api/calc-rates', r)).rates; $('#dlgRates').close(); }
  catch (err) { $('#ratesError').textContent = 'Speichern hat nicht geklappt: ' + err.message; $('#ratesError').hidden = false; }
});


/* ---------- Kalkulation Schritt für Schritt (Besichtigung) ---------- */
let wz = null; // { c, rates, i }
const fmtN = v => String(Math.round(v * 100) / 100).replace('.', ',');
const WZ_STEPS = [
  { q: 'Wie viele Mitarbeiter werden benötigt?', type: 'stepper', key: 'workers', min: 1, step: 1, chips: [2, 3, 4, 5, 6], unit: 'Mitarbeiter' },
  { q: 'Wie viele Stunden dauert die Arbeit?', type: 'stepper', key: 'hours', min: 0.5, step: 0.5, chips: [2, 4, 6, 8, 10], unit: 'Stunden' },
  { q: 'Wird ein LKW gebraucht?', type: 'choice', key: 'truckCount', options: [['Kein LKW', 0], ['1 LKW', 1], ['2 LKW', 2], ['3 LKW', 3]] },
  { q: 'Wie viele Kilometer Fahrt?', hint: 'Hin und zurück, für die Fahrtkosten.', type: 'amount', key: 'km', unit: 'km', chips: [0, 10, 20, 30, 50, 100] },
  { q: 'Wo wird entladen?', hint: 'Adresse der Entladestelle. Leer lassen, wenn es keine gibt (z. B. nur Räumung).', type: 'text', key: 'toAddress', placeholder: 'Straße Nr./Tür, PLZ Ort' },
  { q: 'In welchem Stock wird entladen?', type: 'pickStr', key: 'toFloor', options: FLOORS, skip: c => !c.toAddress },
  { q: 'Gibt es an der Entladeadresse einen Lift?', type: 'pickStr', key: 'toLift', options: LIFTS, skip: c => !c.toAddress },
  { q: 'Muss ein Halteverbot aufgestellt werden?', type: 'yesno', key: 'hvSell', rate: 'hvSell' },
  { q: 'Muss ohne Lift getragen werden (ab dem 1. Stock)?', hint: 'Zuschlag pro Mitarbeiter und Stunde. Vorausgewählt aus Belade- und Entladeadresse.', type: 'yesno', key: 'surchargeRate', rate: 'surchargeRate',
    info: (ev, c) => [ev.floor || ev.lift ? `Beladen: ${accessShort(ev.floor, ev.lift)}` : '', c.toAddress && (c.toFloor || c.toLift) ? `Entladen: ${accessShort(c.toFloor, c.toLift)}` : ''].filter(Boolean).join(' · '),
    enter: (ev, c, rates) => { if (!wz.carryTouched) c.surchargeRate = needsCarry([[ev.floor, ev.lift], [c.toFloor, c.toLift]]) ? num(rates.surchargeRate) : 0; } },
  { q: 'Wird Material gebraucht (Kartons, Folie)?', hint: 'Betrag netto, 0 = kein Material.', type: 'amount', key: 'materialSell', unit: '€', chips: [0, 30, 60, 100, 150] },
  { q: 'Gibt es etwas zu entsorgen?', hint: 'Menge in Tonnen, 0 = nichts.', type: 'amount', key: 'disposalM3', unit: 't', chips: [0, 0.5, 1, 2, 3, 5] },
  { q: 'Sonst noch etwas zu verrechnen?', hint: 'z. B. Klavier, Montage. Betrag netto, 0 = nichts.', type: 'amount', key: 'extraSell', unit: '€', chips: [0, 50, 100, 200] },
  { q: 'Gesamtpreis', type: 'summary' },
];
async function openWizard() {
  const ev = calcEvent; if (!ev) return;
  const rates = await getRates();
  wz = { c: { ...calcDefaults(ev, rates), ...(calcNow() || {}) }, rates, i: 0, ev, carryTouched: !!calcNow() };
  $('#dlgDetail').close();
  renderWizard();
  $('#dlgWizard').showModal();
}
function renderWizard() {
  const st = WZ_STEPS[wz.i], c = wz.c, n = WZ_STEPS.length;
  $('#wzBar').style.width = `${(wz.i + 1) / n * 100}%`;
  $('#wzStep').textContent = st.type === 'summary' ? 'Ergebnis' : `Schritt ${wz.i + 1} von ${n - 1}`;
  $('#wzBack').disabled = wz.i === 0;
  $('#wzNext').textContent = st.type === 'summary' ? '✓ Speichern' : 'Weiter ›';
  let body = `<h3 class="wz-q">${esc(st.q)}</h3>${st.hint ? `<p class="hint">${esc(st.hint)}</p>` : ''}`;
  const info = st.info?.(wz.ev, c); if (info) body += `<p class="wz-info">${esc(info)}</p>`;
  if (st.type === 'stepper') {
    body += `<div class="wz-stepper"><button type="button" data-d="-1">−</button><output>${fmtN(c[st.key])}</output><button type="button" data-d="1">+</button></div>
      <div class="wz-unit">${esc(st.unit)}</div>
      <div class="wz-chips">${st.chips.map(v => `<button type="button" class="${c[st.key] === v ? 'on' : ''}" data-set="${v}">${fmtN(v)}</button>`).join('')}</div>`;
  } else if (st.type === 'text') {
    body += `<input type="text" id="wzText" class="wz-text" value="${esc(c[st.key] || '')}" placeholder="${esc(st.placeholder || '')}" autocomplete="off">`;
  } else if (st.type === 'pickStr') {
    body += `<div class="wz-options ${st.options.length > 4 ? 'many' : ''}">${st.options.map(v => `<button type="button" class="${c[st.key] === v ? 'on' : ''}" data-str="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
  } else if (st.type === 'choice') {
    body += `<div class="wz-options">${st.options.map(([l, v]) => `<button type="button" class="${c[st.key] === v ? 'on' : ''}" data-pick="${v}">${esc(l)}</button>`).join('')}</div>`;
  } else if (st.type === 'yesno') {
    const rate = num(wz.rates[st.rate]);
    const yes = c[st.key] > 0;
    body += `<div class="wz-options two"><button type="button" class="${yes ? 'on' : ''}" data-yes="1">Ja</button><button type="button" class="${!yes ? 'on' : ''}" data-yes="0">Nein</button></div>
      ${rate ? '' : '<p class="hint">Für diesen Punkt ist noch kein Standardsatz eingetragen (⚙︎ → Kalkulation: Standardsätze).</p>'}`;
  } else if (st.type === 'amount') {
    body += `<div class="wz-amount"><input type="text" inputmode="decimal" id="wzInput" value="${c[st.key] ? fmtN(c[st.key]) : ''}" placeholder="0"><span>${esc(st.unit)}</span></div>
      <div class="wz-chips">${st.chips.map(v => `<button type="button" class="${c[st.key] === v ? 'on' : ''}" data-set="${v}">${fmtN(v)}</button>`).join('')}</div>`;
  } else {
    const t = calcTotals(c);
    body = `<div class="k-price"><div class="d-title">Zu verrechnender Gesamtpreis</div><div class="v">${eur(t.gross)}</div>
        <div>brutto, davon netto ${eur(t.net)} + 20 % MwSt ${eur(t.vat)}</div></div>
      <section class="d-sec">${t.sell.map(kRow).join('') || '<div class="hint">Noch nichts zu verrechnen.</div>'}</section>
      <label class="wz-agreed">Anderer Preis vereinbart? (netto, leer = berechneter Preis)
        <span class="unit-wrap"><input type="text" inputmode="decimal" id="wzAgreed" value="${c.agreedNet ? fmtN(c.agreedNet) : ''}" placeholder="${fmtN(t.netCalc)}"><span class="unit">€</span></span></label>`;
  }
  $('#wzBody').innerHTML = body;
  updateWizardRunning();
  ($('#wzInput') || $('#wzText'))?.focus();
}
function updateWizardRunning() {
  const t = calcTotals(wz.c);
  $('#wzRunning').innerHTML = WZ_STEPS[wz.i].type === 'summary' ? '' : `Bisher: <b>${eur(t.gross)}</b> brutto`;
}
function wizardApplyInput() {
  const st = WZ_STEPS[wz.i];
  if (st.type === 'amount') wz.c[st.key] = Math.max(0, num($('#wzInput').value));
  if (st.type === 'text') wzSetAccess(st.key, $('#wzText').value.trim());
  if (st.type === 'summary') wz.c.agreedNet = Math.max(0, num($('#wzAgreed').value));
}
$('#wzBody').addEventListener('click', e => {
  const st = WZ_STEPS[wz.i], b = e.target.closest('button'); if (!b) return;
  if (b.dataset.d) { wz.c[st.key] = Math.max(st.min, Math.round((num(wz.c[st.key]) + Number(b.dataset.d) * st.step) * 100) / 100); return renderWizard(); }
  if (b.dataset.set !== undefined) { wz.c[st.key] = Number(b.dataset.set); renderWizard(); if (st.type !== 'stepper') wizardNext(); return; }
  if (b.dataset.pick !== undefined) { wz.c[st.key] = Number(b.dataset.pick); renderWizard(); return wizardNext(); }
  if (b.dataset.str !== undefined) { wzSetAccess(st.key, b.dataset.str); renderWizard(); return wizardNext(); }
  if (b.dataset.yes !== undefined) { if (st.key === 'surchargeRate') wz.carryTouched = true; wz.c[st.key] = b.dataset.yes === '1' ? num(wz.rates[st.rate]) : 0; renderWizard(); return wizardNext(); }
});
$('#wzBody').addEventListener('input', () => { wizardApplyInput(); updateWizardRunning(); });
$('#wzBody').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); wizardNext(); } });
async function wizardNext() {
  wizardApplyInput();
  if (WZ_STEPS[wz.i].type === 'summary') {
    try { await putCalc(wz.ev.id, wz.c); calcSaved = wz.c; $('#dlgWizard').close(); showCustomerPrice(wz.ev, wz.c); }
    catch (err) { alert('Speichern hat nicht geklappt: ' + err.message); }
    return;
  }
  gotoStep(1);
}
function gotoStep(dir) {
  let i = wz.i + dir;
  while (WZ_STEPS[i]?.skip?.(wz.c)) i += dir;
  if (i < 0 || i >= WZ_STEPS.length) return;
  wz.i = i;
  WZ_STEPS[i].enter?.(wz.ev, wz.c, wz.rates);
  renderWizard();
}
// Große grüne Preisanzeige zum Herzeigen beim Kunden
function showCustomerPrice(ev, c) {
  const t = calcTotals(c);
  $('#cpName').textContent = eventTitle(ev);
  $('#cpPrice').textContent = eur(t.gross);
  $('#cpLabel').textContent = c.agreedNet > 0 ? 'Pauschalpreis' : 'Gesamtpreis';
  $('#dlgCustomerPrice').dataset.id = ev.id;
  $('#dlgCustomerPrice').showModal();
}
$('#dlgCustomerPrice').onclick = () => { $('#dlgCustomerPrice').close(); openDetail($('#dlgCustomerPrice').dataset.id); };
$('#wzNext').onclick = wizardNext;
$('#wzBack').onclick = () => { wizardApplyInput(); gotoStep(-1); };
$('#wzClose').onclick = () => { $('#dlgWizard').close(); openDetail(wz.ev.id); };
$('#detailBody').addEventListener('click', e => {
  if (e.target.closest('#btnWizard')) openWizard();
  if (e.target.closest('#btnShowPrice')) { $('#dlgDetail').close(); showCustomerPrice(calcEvent, { ...calcDefaults(calcEvent, calcRates || {}), ...(calcNow() || {}) }); }
});

/* ---------- Angebot als PDF (nur Admins) ---------- */
const OFFER_INTRO = 'vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen folgende Leistungen an:';
const OFFER_CLOSING = 'Alle Preise in Euro. Zahlbar nach Rechnungserhalt ohne Abzug.\nWir freuen uns auf Ihren Auftrag und stehen Ihnen für Fragen gerne zur Verfügung.';
let companies = null, offerCo = {}, offerEv = null, offerCalc = null, offerSaved = null;
// Firmendaten einer Firma; x: Termin oder Rechnung (ohne Angabe die erste Firma)
const getCompany = async x => { companies = companies || (await api('GET', '/api/firms')).firms; const f = companies.find(c => c.id === x?.firm) || companies[0]; return { ...f.company, firm: f.id }; };
const plainAccess = (floor, lift) => [floor, lift === 'Ja' ? 'mit Lift' : lift === 'Nein' ? 'ohne Lift' : lift ? 'nur kleiner Lift' : ''].filter(Boolean).join(', ');
const hrs = v => String(Math.round(v * 100) / 100).replace('.', ',');
// Geplanter Termin: nach Vereinbarung, ein Tag, von–bis oder mehrere zur Auswahl
const jobDateRow = v => `<div class="job-choice"><input type="date" class="job-date" value="${esc(v || '')}"><button type="button" class="sub-del" aria-label="Entfernen">×</button></div>`;
function readJob() {
  const f = $('#formOffer');
  const dates = [...document.querySelectorAll('#jobChoices .job-date')].map(x => x.value).filter(Boolean).sort().filter((v, i, a) => v !== a[i - 1]);
  const j = { jobMode: f.jobMode.value, jobFrom: f.jobFrom.value, jobTo: f.jobTo.value, jobDates: dates.join(','), jobTime: f.jobTime.value };
  j.jobDate = jobPlaces(j).map(x => x[1]).join(' / ').slice(0, 2000); // lesbarer Text, z. B. für später
  return j;
}
function updateJobUi() {
  const m = $('#formOffer').jobMode.value;
  $('#jobRange').hidden = !(m === 'one' || m === 'range');
  $('#jobToWrap').hidden = m !== 'range';
  $('#jobRange').querySelector('label').firstChild.textContent = m === 'range' ? 'Von' : 'Datum';
  $('#jobChoiceWrap').hidden = m !== 'choice';
  $('#jobTimeWrap').hidden = !m;
}
const dShort = s => parseDate(s).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
// Zeilen für das PDF: [Bezeichnung, Text, Zusatz]
function jobPlaces(o) {
  const time = o.jobTime ? `, Beginn ${o.jobTime} Uhr` : '';
  if (o.jobMode === 'one' && o.jobFrom) return [['Geplanter Termin', fmtLong(parseDate(o.jobFrom)) + time, '']];
  if (o.jobMode === 'range' && o.jobFrom) {
    if (!o.jobTo || o.jobTo <= o.jobFrom) return [['Geplanter Termin', fmtLong(parseDate(o.jobFrom)) + time, '']];
    const days = Math.round((parseDate(o.jobTo) - parseDate(o.jobFrom)) / 864e5) + 1;
    return [['Geplanter Zeitraum', `${dShort(o.jobFrom)} bis ${dShort(o.jobTo)} (${days} Tage)${time}`, '']];
  }
  if (o.jobMode === 'choice' && o.jobDates) {
    const ds = o.jobDates.split(',').filter(Boolean);
    if (ds.length === 1) return [['Geplanter Termin', fmtLong(parseDate(ds[0])) + time, '']];
    return ds.map((d, i) => [i ? '' : 'Terminvorschläge', `${i + 1}. ${fmtLong(parseDate(d))}${time}`, ''])
      .concat([['', 'Bitte teilen Sie uns mit, welcher Termin Ihnen am besten passt.', '']]);
  }
  return [['Geplanter Termin', 'nach Vereinbarung', '']];
}
// Leistungen aus der Kalkulation, in Worten für den Kunden
function offerItemsFromCalc(ev, c, pauschal = c.agreedNet > 0) {
  const t = calcTotals(c), price = label => t.sell.find(x => x[0] === label)?.[2] || 0;
  const items = [];
  if (c.workers && c.hours) items.push({ text: `${c.workers} Mitarbeiter, ca. ${hrs(c.hours)} Stunden`, price: price('Arbeit') });
  if (c.truckCount) items.push({ text: c.truckCount > 1 ? `${c.truckCount} LKW` : 'LKW', price: price('LKW') });
  if (c.km) items.push({ text: `Fahrt, ca. ${hrs(c.km)} km`, price: price('Fahrt') });
  if (c.hvSell) items.push({ text: 'Halteverbotszone beantragen und aufstellen', price: price('Halteverbot') });
  if (c.surchargeRate) items.push({ text: 'Zuschlag für Tragen ohne Lift', price: price('Zuschlag Tragen ohne Lift') });
  if (c.materialSell) items.push({ text: 'Verpackungsmaterial (Kartons, Folie usw.)', price: price('Material') });
  if (c.disposalM3) items.push({ text: `Entsorgung inkl. Deponiegebühren, ca. ${hrs(c.disposalM3)} t`, price: price('Entsorgung') });
  if (c.extraSell) items.push({ text: 'Sonstige Leistungen', price: price('Sonstiges') });
  // Vereinbarter Betrag: nur Pauschale, die Leistungen ohne Einzelpreise
  if (pauschal) return items.filter(x => !x.text.startsWith('Zuschlag')).map(x => ({ ...x, price: 0 }));
  const diff = Math.round((t.net - t.netCalc) * 100) / 100;
  if (diff) items.push({ text: diff < 0 ? 'Nachlass' : 'Pauschale Anpassung', price: diff });
  return items;
}
function offerDefaults(ev, c, co) {
  const t = calcTotals(c);
  const typeName = ev.type === 'besichtigung' ? (c.toAddress ? 'Übersiedlung' : 'Räumung / Übersiedlung') : typeById(ev.type).name;
  const from = ev.fromAddress || ev.address || '';
  return {
    subject: `Angebot ${typeName}`, customer: ev.customer || '', addressLines: '', salutation: 'Sehr geehrte Damen und Herren,',
    jobMode: ev.type === 'besichtigung' ? '' : 'one', jobFrom: ev.type === 'besichtigung' ? '' : ev.date, jobTo: '', jobDates: '', jobTime: ev.type === 'besichtigung' ? '' : (ev.start || ''),
    intro: co.intro || OFFER_INTRO, closing: co.closing || OFFER_CLOSING,
    items: offerItemsFromCalc(ev, c), showItems: 0, pauschal: c.agreedNet > 0 ? 1 : 0, net: Math.round(t.net * 100) / 100, validDays: num(co.validDays) || 14,
  };
}
const offerItemRow = (x = {}) => `<div class="sub-row offer-row"><input type="text" class="oi-text" placeholder="Leistung" value="${esc(x.text || '')}">
  <span class="unit-wrap oi-price-wrap"><input type="text" inputmode="decimal" class="oi-price" placeholder="0" value="${x.price ? String(x.price).replace('.', ',') : ''}"><span class="unit">€</span></span>
  <button type="button" class="sub-del" aria-label="Entfernen">×</button></div>`;
const offerPlaces = (ev, c) => [[ev.fromAddress ? 'Beladeadresse' : 'Einsatzort', ev.fromAddress || ev.address, plainAccess(ev.fromFloor || ev.floor, ev.fromLift || ev.lift)],
  ['Entladeadresse', ev.toAddress || c.toAddress, plainAccess(ev.toFloor || c.toFloor, ev.toLift || c.toLift)]].filter(x => x[1]);
function readOffer() {
  const f = $('#formOffer');
  const o = { subject: f.subject.value.trim(), customer: f.customer.value.trim(), addressLines: f.addressLines.value.trim(), ...readJob(), salutation: f.salutation.value.trim(),
    intro: f.intro.value.trim(), closing: f.closing.value.trim(), pauschal: f.pauschal.checked ? 1 : 0, showItems: f.showItems.checked && !f.pauschal.checked ? 1 : 0, validDays: Math.max(1, Math.round(num(f.validDays.value)) || 14),
    items: [...document.querySelectorAll('#offerItems .offer-row')].map(r => ({ text: r.querySelector('.oi-text').value.trim(), price: num(r.querySelector('.oi-price').value) })).filter(x => x.text) };
  o.places = JSON.stringify(offerPlaces(offerEv, offerCalc)).slice(0, 2000);
  o.calcNet = Math.round(calcTotals(offerCalc).net * 100) / 100;
  o.net = o.showItems ? Math.round(o.items.reduce((a, x) => a + x.price, 0) * 100) / 100 : num(f.net.value);
  return o;
}
function updateOfferLive() {
  const o = readOffer(), show = !!o.showItems;
  $('#showItemsWrap').hidden = !!o.pauschal;
  $('#offerNetLabel').textContent = o.pauschal ? 'Pauschalpreis netto' : 'Gesamtpreis netto';
  $('#offerItems').classList.toggle('no-prices', !show);
  $('#offerNetWrap').hidden = show;
  $('#offerLive').innerHTML = `<div class="k-sum"><span>Netto</span><span>${eur(o.net)}</span></div><div class="k-sum k-mut"><span>+ 20 % MwSt</span><span>${eur(o.net * VAT)}</span></div>
    <div class="k-sum big"><span>${o.pauschal ? 'Pauschalpreis' : 'Gesamtpreis'}</span><span>${eur(o.net * (1 + VAT))}</span></div>`;
}
let offerReturnId = null, offerTargetId = null;
async function openOffer() {
  // Ändern nur in dem Termin, in dem das Angebot erstellt wurde
  const ev = calcEvent; if (!ev) return;
  offerReturnId = ev.id; offerTargetId = ev.id;
  try {
    const [r, co, saved] = await Promise.all([getRates(), getCompany(ev), getOffer(offerTargetId)]);
    offerCo = co;
    offerEv = ev; offerCalc = { ...calcDefaults(ev, r), ...(calcNow() || {}) }; offerSaved = saved;
    const o = saved || offerDefaults(ev, offerCalc, co);
    const f = $('#formOffer');
    for (const k of ['subject', 'customer', 'addressLines', 'salutation', 'intro', 'closing', 'jobMode', 'jobFrom', 'jobTo', 'jobTime']) f[k].value = o[k] || '';
    renderAddrChoices($('#offerAddrChoices'), saved?.addressLines ? [] : uniqAddr([[['uebersiedlung', 'transport'].includes(ev.type) || ev.fromAddress ? 'Beladeadresse' : 'Einsatzort', ev.fromAddress || ev.address], ['Entladeadresse', ev.toAddress || offerCalc.toAddress]]), 'An welche Adresse geht das Angebot?');
    $('#jobChoices').innerHTML = (o.jobDates ? o.jobDates.split(',') : ['', '']).map(jobDateRow).join('');
    updateJobUi();
    f.showItems.checked = !!o.showItems; f.pauschal.checked = !!o.pauschal; f.validDays.value = o.validDays || 14;
    f.net.value = o.net ? String(o.net).replace('.', ',') : '';
    $('#offerItems').innerHTML = (o.items || []).map(offerItemRow).join('');
    $('#offerTitle').textContent = saved ? `Angebot ${saved.no}` : 'Angebot erstellen';
    $('#offerFor').textContent = `${typeById(ev.type).name}: ${eventTitle(ev)}, ${parseDate(ev.date).toLocaleDateString('de-AT')}`
      + (saved ? ` · zuletzt gespeichert von ${saved.by || ''}` : ' · Vorschlag aus der Kalkulation');
    $('#offerNoCompany').hidden = !!(co.uid && co.iban);
    // Kalkulation seit dem Speichern geändert? Dann Hinweis und Knopf zum Übernehmen
    const calcNet = calcTotals(offerCalc).net, was = saved ? num(saved.calcNet ?? saved.net) : calcNet;
    const pauschalChanged = !!saved && !!saved.pauschal !== offerCalc.agreedNet > 0;
    $('#offerStale').hidden = Math.abs(calcNet - was) < 0.01 && !pauschalChanged;
    $('#offerStaleText').textContent = pauschalChanged && Math.abs(calcNet - was) < 0.01
      ? (offerCalc.agreedNet > 0 ? 'In der Kalkulation ist jetzt ein vereinbarter Pauschalpreis eingetragen. ' : 'In der Kalkulation ist kein Pauschalpreis mehr eingetragen. ')
      : `Die Kalkulation hat sich geändert: jetzt ${eur(calcNet)} netto, im Angebot ${eur(was)}. `;
    $('#offerError').hidden = true;
    $('#btnOfferShare').hidden = !(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] }));
    updateOfferLive();
    $('#dlgDetail').close();
    $('#dlgOffer').showModal();
  } catch (err) { alert('Angebot konnte nicht geöffnet werden: ' + err.message); }
}
// Briefkopf: Verlauf, Kreise und Logo als ein Bild; Texte kommen als echter PDF-Text darüber
const DEFAULT_COLOR = '#1f5fa8';
const withDefaults = co => { const out = { color: DEFAULT_COLOR }; for (const [k, v] of Object.entries(co || {})) if (v) out[k] = v; return out; };
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const tint = (h, part) => `rgb(${hexRgb(h).map(v => Math.round(255 - (255 - v) * part)).join(',')})`;
// Schrift auf der Firmenfarbe: weiß, bei hellen Farben dunkel
const inkOn = h => { const [r, g, b] = hexRgb(h); return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#1b1f24' : '#ffffff'; };
let headJpeg = null, headKey = '';
async function getHeaderJpeg(co) {
  const color = co.color, firm = firmOf(co), key = `${color}|${firm.id}|${firm.logo}`;
  if (headJpeg && headKey === key) return headJpeg;
  let img = null;
  if (firm.logo) { img = new Image(); img.src = logoUrl(firm); try { await img.decode(); } catch { throw new Error('Das Logo konnte nicht geladen werden. Bitte nochmal versuchen.'); } }
  const S = 3, cv = document.createElement('canvas'); cv.width = 789 * S; cv.height = 239 * S;
  const g = cv.getContext('2d'); g.scale(S, S);
  const bg = g.createLinearGradient(0, 0, 789, 239); bg.addColorStop(0, tint(color, 0.07)); bg.addColorStop(1, tint(color, 0.24));
  g.fillStyle = bg; g.fillRect(0, 0, 789, 239);
  g.globalAlpha = 0.08; g.fillStyle = color;
  for (const [x, y, r] of [[534, -6, 114], [770, 310, 318]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
  g.globalAlpha = 1;
  if (img) {
    // Logo ohne weißen Kasten: fast weiße Pixel durchsichtig machen
    const lc = document.createElement('canvas'); lc.width = img.naturalWidth; lc.height = img.naturalHeight;
    const lg = lc.getContext('2d'); lg.drawImage(img, 0, 0);
    const px = lg.getImageData(0, 0, lc.width, lc.height), a = px.data;
    for (let i = 0; i < a.length; i += 4) { const l = Math.min(a[i], a[i + 1], a[i + 2]); if (l > 200) a[i + 3] = Math.min(a[i + 3], Math.max(0, 255 - (l - 200) * 255 / 55)); }
    lg.putImageData(px, 0, 0);
    const f = Math.min(240 / lc.width, 122 / lc.height); // passt in 240 × 122, links über dem Titelbalken
    g.drawImage(lc, 57, 40 + (122 - lc.height * f) / 2, lc.width * f, lc.height * f);
  }
  const bin = atob(cv.toDataURL('image/jpeg', 0.9).split(',')[1]);
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  headKey = key;
  return (headJpeg = { bytes, w: cv.width, h: cv.height });
}
const eurPdf = v => eur(v).replace(/\s/g, ' ');
async function buildOfferPdf(o, coRaw, ev, c, tight = false) {
  const G = tight ? { top: 14, subj: 22, intro: 3, places: 6, head: 20, item: 2, total: 44, greet: 12 } : { top: 24, subj: 26, intro: 8, places: 12, head: 24, item: 5, total: 56, greet: 18 };
  const co = withDefaults(coRaw);
  const d = new SimplePdf(), k = d.W / 789, L = 57 * k, R = 732 * k, accent = co.color, ink = inkOn(co.color), grey = '#5b6670', dark = '#1b1f24';
  const footer = () => {
    d.line(L, 790, R, 790);
    const l1 = [co.name, co.street, co.city, co.phone && `Tel. ${co.phone}`, co.email, co.web].filter(Boolean).join(' · ');
    const l2 = [co.uid && `UID ${co.uid}`, co.fn, co.bank, co.iban && `IBAN ${co.iban}`, co.bic && `BIC ${co.bic}`].filter(Boolean).join(' · ');
    d.text(d.W / 2, 803, l1, { size: 7.5, color: grey, align: 'center' });
    d.text(d.W / 2, 814, l2, { size: 7.5, color: grey, align: 'center' });
  };
  let y = 0;
  const need = h => { if (y + h > 770) { footer(); d.addPage(); y = 60; } };
  // Briefkopf über die ganze Breite
  { const hd = await getHeaderJpeg(co); d.image(hd.bytes, hd.w, hd.h, 0, 0, d.W, 239 * k); }
  d.text(R, 60 * k, co.name, { font: 'F2', size: 9, color: '#2e3329', align: 'right' });
  d.text(R, 80 * k, [co.street, co.city].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  d.text(R, 98 * k, [co.phone, co.email, co.web].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  d.rect(57 * k, 184 * k, 315 * k, 35 * k, accent);
  d.text((57 + 372) / 2 * k, 206.5 * k, 'UNVERBINDLICHES ANGEBOT', { font: 'F2', size: 9, color: ink, align: 'center', spacing: 2.6 });
  // Empfänger
  y = 222;
  if (co.name) { d.text(L, y - 14, [co.name, co.street, co.city].filter(Boolean).join(', '), { size: 7, color: grey }); }
  d.text(L, y, o.customer || '', { font: 'F2', size: 11 }); y += 15;
  for (const s of d.wrap(o.addressLines || '', 250, 'F1', 10)) { d.text(L, y, s, { size: 10 }); y += 13; }
  // Angebotsdaten rechts
  const date = new Date(o.updated || Date.now()), valid = new Date(date.getTime() + (o.validDays || 14) * 864e5);
  const meta = [['Angebot Nr.', o.no || '–'], ['Datum', date.toLocaleDateString('de-AT')], ['Gültig bis', valid.toLocaleDateString('de-AT')]];
  meta.forEach(([key, v], i) => { d.text(R - 95, 222 + i * 14, key, { size: 9, color: grey }); d.text(R, 222 + i * 14, v, { font: 'F2', size: 9, align: 'right' }); });
  y = Math.max(y, 262) + G.top;
  d.text(L, y, o.subject || 'Angebot', { font: 'F2', size: 16 }); y += G.subj;
  if (o.salutation) { d.text(L, y, o.salutation, { size: 10 }); y += 18; }
  for (const s of d.wrap(o.intro, R - L)) { need(14); d.text(L, y, s, { size: 10 }); y += 14; }
  y += G.intro;
  // Einsatzorte
  // Orte so, wie sie beim Speichern im Angebot standen (ältere Angebote: aus Termin und Kalkulation)
  let saved = null; try { saved = o.places ? JSON.parse(o.places) : null; } catch {}
  const places = [...(Array.isArray(saved) ? saved : offerPlaces(ev, c)), ...jobPlaces(o)].filter(x => x[1]);
  for (const [k, v, sub] of places) {
    const lines = d.wrap(v + (sub ? ` (${sub})` : ''), R - L - 110);
    need(lines.length * 13 + 3); d.text(L, y, k, { size: 9, color: grey });
    lines.forEach((s, i) => d.text(L + 110, y + i * 13, s, { size: 10 })); y += lines.length * 13 + 3;
  }
  y += G.places;
  // Leistungen
  need(40);
  d.rect(L, y - 12, R - L, 20, '#eef2f5');
  d.text(L + 8, y + 2, o.pauschal ? 'Im Pauschalpreis enthalten' : 'Leistungen', { font: 'F2', size: 10 });
  if (o.showItems) d.text(R - 8, y + 2, 'Betrag netto', { font: 'F2', size: 10, align: 'right' });
  y += G.head;
  for (const it of o.items || []) {
    const lines = d.wrap(it.text, R - L - (o.showItems ? 120 : 30));
    need(lines.length * 13 + 6);
    d.text(L + 8, y, '•', { size: 10, color: accent });
    lines.forEach((s, i) => d.text(L + 20, y + i * 13, s, { size: 10 }));
    if (o.showItems) d.text(R - 8, y, eurPdf(it.price), { size: 10, align: 'right' });
    y += lines.length * 13 + G.item;
  }
  y += 6; need(90);
  d.line(L, y, R, y); y += 16;
  const sumRow = (k, v, bold) => { d.text(R - 170, y, k, { size: 10, font: bold ? 'F2' : 'F1', color: bold ? dark : grey }); d.text(R - 8, y, v, { size: 10, font: bold ? 'F2' : 'F1', align: 'right' }); y += 15; };
  sumRow(o.pauschal ? 'Pauschalpreis netto' : 'Summe netto', eurPdf(o.net)); sumRow('+ 20 % MwSt', eurPdf(o.net * VAT));
  y += 4;
  d.rect(R - 250, y - 4, 250, 34, accent);
  d.text(R - 240, y + 17, o.pauschal ? 'Pauschalpreis inkl. MwSt' : 'Gesamtpreis inkl. MwSt', { font: 'F2', size: 11, color: ink });
  d.text(R - 10, y + 18, eurPdf(o.net * (1 + VAT)), { font: 'F2', size: 15, color: ink, align: 'right' });
  y += G.total;
  const closing = d.wrap(o.closing, R - L); need(closing.length * 14 + 16 + G.greet); // Schluss und Gruß zusammenhalten
  for (const s of closing) { need(14); d.text(L, y, s, { size: 10 }); y += 14; }
  y += G.greet;
  d.text(L, y, 'Mit freundlichen Grüßen', { size: 10 }); y += 16;
  if (co.name) d.text(L, y, co.name, { font: 'F2', size: 10 });
  footer();
  return { bytes: d.bytes(), pages: d.pages.length };
}
async function makeOfferFile(o, ev, c) {
  const co = await getCompany(ev);
  let pdf = await buildOfferPdf(o, co, ev, c);
  // Passt es knapp nicht auf eine Seite, mit engeren Abständen noch einmal versuchen
  if (pdf.pages > 1) { const t = await buildOfferPdf(o, co, ev, c, true); if (t.pages < pdf.pages) pdf = t; }
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '').trim();
  return new File([pdf.bytes], `Angebot ${o.no} ${safe(o.customer)}.pdf`.replace(/\s+/g, ' ').trim(), { type: 'application/pdf' });
}
// Am Handy teilen (WhatsApp, Mail, PDF-Ansicht), sonst herunterladen
async function deliverPdf(file, preferShare) {
  if (preferShare && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Folgetermin: fertiges Angebot der Besichtigung nur als PDF, unverändert
async function parentOfferPdf(parentId) {
  try {
    const pev = events.find(x => x.id === parentId); if (!pev) throw new Error('Besichtigung nicht gefunden');
    const [r, o, pc] = await Promise.all([getRates(), getOffer(parentId), getCalc(parentId)]);
    if (!o) throw new Error('Kein Angebot gefunden');
    await deliverPdf(await makeOfferFile(o, pev, { ...calcDefaults(pev, r), ...(pc || {}) }), matchMedia('(pointer: coarse)').matches);
  } catch (err) { alert('Das Angebot konnte nicht erstellt werden: ' + err.message); }
}
async function offerPdfFile() {
  $('#offerError').hidden = true;
  const o = readOffer();
  const fo = $('#formOffer');
  if (!(await getCompany(offerEv)).name) throw new Error('Bitte zuerst unter ⚙︎ → Meine Firmen den Firmennamen eintragen.');
  if (!o.customer) { markField(fo.customer, true); throw new Error('Bitte den Namen des Kunden eintragen.'); }
  if (!addrOk(o.addressLines)) { markField(fo.addressLines, true); throw new Error(ADDR_MSG); }
  if (!(o.net > 0)) throw new Error('Der Preis ist 0 €. Bitte einen Preis oder Einzelpreise eintragen.');
  if ((o.jobMode === 'one' || o.jobMode === 'range') && !o.jobFrom) throw new Error('Bitte beim geplanten Termin ein Datum eintragen.');
  if (o.jobMode === 'range' && !o.jobTo) throw new Error('Bitte beim geplanten Termin auch „Bis“ eintragen.');
  if (o.jobMode === 'range' && o.jobTo < o.jobFrom) throw new Error('„Bis“ liegt vor „Von“. Bitte die Daten prüfen.');
  if (o.jobMode === 'choice' && !o.jobDates) throw new Error('Bitte mindestens einen Termin zur Auswahl eintragen.');
  // Erst speichern, damit das Angebot seine fortlaufende Nummer bekommt
  offerSaved = (await api('PUT', `/api/events/${encodeURIComponent(offerTargetId)}/offer`, o)).offer;
  $('#offerTitle').textContent = `Angebot ${offerSaved.no}`;
  return makeOfferFile(offerSaved, offerEv, offerCalc);
}
$('#btnOfferRefresh').onclick = () => {
  const d = offerDefaults(offerEv, offerCalc, offerCo);
  $('#offerItems').innerHTML = d.items.map(offerItemRow).join('');
  $('#formOffer').net.value = String(d.net).replace('.', ',');
  $('#formOffer').pauschal.checked = !!d.pauschal; if (d.pauschal) $('#formOffer').showItems.checked = false;
  $('#offerStale').hidden = true; updateOfferLive();
};
const offerFail = err => { $('#offerError').textContent = err.message; $('#offerError').hidden = false; };
$('#btnOfferDownload').onclick = async () => {
  try {
    const file = await offerPdfFile(), url = URL.createObjectURL(file);
    const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) { offerFail(err); }
};
$('#btnOfferShare').onclick = async () => {
  try { const file = await offerPdfFile(); await navigator.share({ files: [file], title: file.name }); }
  catch (err) { if (err.name !== 'AbortError') offerFail(err); }
};
$('#btnOfferCancel').onclick = () => { $('#dlgOffer').close(); if (offerReturnId) openDetail(offerReturnId); };
$('#btnAddItem').onclick = () => { $('#offerItems').insertAdjacentHTML('beforeend', offerItemRow()); $('#offerItems .offer-row:last-child .oi-text').focus(); };
$('#offerItems').addEventListener('click', e => { if (e.target.closest('.sub-del')) { e.target.closest('.offer-row').remove(); updateOfferLive(); } });
$('#formOffer').addEventListener('input', updateOfferLive);
$('#formOffer').jobMode.addEventListener('change', () => {
  const f = $('#formOffer');
  if ((f.jobMode.value === 'one' || f.jobMode.value === 'range') && !f.jobFrom.value) f.jobFrom.value = offerEv?.type !== 'besichtigung' ? offerEv.date : '';
  updateJobUi();
});
$('#btnAddJobDate').onclick = () => $('#jobChoices').insertAdjacentHTML('beforeend', jobDateRow(''));
$('#jobChoices').addEventListener('click', e => { if (e.target.closest('.sub-del')) e.target.closest('.job-choice').remove(); });
// Pauschale abgewählt: Posten bekommen wieder ihre Einzelpreise aus der Kalkulation (Summe = vereinbarter Betrag)
$('#formOffer').pauschal.addEventListener('change', e => {
  if (e.target.checked) return;
  const rows = [...document.querySelectorAll('#offerItems .oi-price')];
  if (rows.some(x => num(x.value))) return;
  $('#offerItems').innerHTML = offerItemsFromCalc(offerEv, offerCalc, false).map(offerItemRow).join('');
  updateOfferLive();
});
$('#formOffer').addEventListener('submit', e => e.preventDefault());
$('#detailBody').addEventListener('click', e => {
  if (e.target.closest('#btnOffer')) openOffer();
  const p = e.target.closest('#btnOfferPdf'); if (p) parentOfferPdf(p.dataset.parent);
});
// Firmendaten
let companyId = null; // null = neue Firma
async function openCompany(id) {
  let co = {};
  try { companies = null; await getCompany(); if (id) co = companies.find(f => f.id === id)?.company || {}; } catch (err) { return alert(err.message); }
  companyId = id;
  const f = $('#formCompany'), cd = withDefaults(co);
  for (const el of f.querySelectorAll('[name]')) el.value = cd[el.name] || '';
  if (!co.intro) f.intro.value = OFFER_INTRO;
  if (!co.closing) f.closing.value = OFFER_CLOSING;
  $('#companyTitle').textContent = id ? 'Firmendaten' : 'Weitere Firma anlegen';
  $('#logoLater').hidden = !!id; $('.logo-row').hidden = !id; $('#btnFirmDel').hidden = !id || companies.length < 2;
  showLogoRow(); logoErr('');
  if (!$('#dlgCompany').open) $('#dlgCompany').showModal();
}
function showLogoRow() {
  const f = companies?.find(c => c.id === companyId);
  $('#logoImg').hidden = $('#btnLogoDel').hidden = !f?.logo; $('#logoNone').hidden = !!f?.logo;
  if (f?.logo) $('#logoImg').src = logoUrl(f);
}
// nach jeder Änderung: Firmenliste, Kopfzeile und Vorschau neu laden
async function firmsChanged() { await renderCompanyPreview(); await loadBrand(); showLogoRow(); renderInvoiceCfg(); }
$('#btnFirmDel').onclick = async () => {
  if (!confirm('Diese Firma löschen? Logo und Firmendaten werden entfernt.')) return;
  try { await api('DELETE', '/api/firms/' + companyId); $('#dlgCompany').close(); await firmsChanged(); } catch (err) { logoErr(err.message); }
};
// Logo: im Browser auf höchstens 800 Pixel verkleinert, sofort gespeichert
const logoErr = m => { $('#companyError').textContent = m; $('#companyError').hidden = !m; };
$('#btnLogoPick').onclick = () => $('#logoFile').click();
$('#logoFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  logoErr('');
  try {
    const url = URL.createObjectURL(file), img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Error('Das Bild lässt sich nicht öffnen. Bitte ein PNG oder JPG nehmen.'); } finally { URL.revokeObjectURL(url); }
    const f = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * f)); cv.height = Math.max(1, Math.round(img.naturalHeight * f));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    await api('PUT', `/api/firms/${companyId}/logo`, await new Promise(ok => cv.toBlob(ok, 'image/png')), true); await firmsChanged();
  } catch (err) { logoErr(err.message); }
});
$('#btnLogoDel').onclick = async () => {
  if (!confirm('Logo entfernen?')) return;
  try { await api('DELETE', `/api/firms/${companyId}/logo`); await firmsChanged(); } catch (err) { logoErr(err.message); }
};
$('#btnCompanyCancel').onclick = () => $('#dlgCompany').close();
$('#formCompany').addEventListener('submit', async e => {
  e.preventDefault();
  const co = {}; for (const el of e.target.querySelectorAll('[name]')) co[el.name] = el.value.trim();
  if (co.iban && !QR.ibanOk(co.iban)) { $('#companyError').textContent = 'Die IBAN stimmt nicht (Prüfziffer falsch). Bitte genau prüfen, an diese IBAN geht das Geld.'; $('#companyError').hidden = false; return; }
  try {
    const isNew = !companyId, f = (await api(isNew ? 'POST' : 'PUT', '/api/firms' + (isNew ? '' : '/' + companyId), co)).firm;
    await firmsChanged();
    if (isNew) await openCompany(f.id); else $('#dlgCompany').close(); // neu: offen lassen für das Logo
  }
  catch (err) { $('#companyError').textContent = 'Speichern hat nicht geklappt: ' + err.message; $('#companyError').hidden = false; }
});

/* ---------- Adressauswahl für Angebot und Rechnung ---------- */
// Bekannte Adressen nur als Vorschlag; gleiche nur einmal
const oneLine = v => String(v || '').trim().replace(/\s*\n\s*/g, ', ');
// Vollständige Anschrift: PLZ und Ort plus Straße (oder Postfach); „1010 Wien“ allein reicht nicht
function addrOk(v) {
  const t = oneLine(v).replace(/(^|[\s,])(Österreich|Oesterreich|Austria|Deutschland|Germany|Schweiz|Italien|Ungarn|Tschechien|Slowakei|Slowenien)\.?(?=$|[\s,])/gi, '$1'), m = t.match(/(?:^|[\s,])((?:[A-Z]{1,3}-)?\d{4,5}\s+[^,\d][^,]*)/);
  if (!m) return false;
  return /[A-Za-zÄÖÜäöüß]/.test(t.replace(m[1], ''));
}
const ADDR_MSG = 'Bitte die vollständige Anschrift eintragen: Straße (oder Postfach) sowie PLZ und Ort.';
function markField(el, bad) { el.classList.toggle('invalid', bad); if (bad) el.focus(); }
const uniqAddr = list => list.filter(x => x[1] && String(x[1]).trim()).filter((x, i, a) => a.findIndex(y => oneLine(y[1]) === oneLine(x[1])) === i);
const addrLines = v => v.includes('\n') ? v : v.replace(/,\s*(?=\d{4,5}\s)/, '\n');
function renderAddrChoices(box, choices, question) {
  box.innerHTML = choices.length ? `<span class="hint">${esc(question)} Antippen zum Übernehmen oder selbst eintragen:</span> ${choices.map(([k, v], i) =>
    `<button type="button" class="chip-btn" data-addr="${i}" title="${esc(v)}">${esc(k)}</button>`).join('')}` : '';
  box.hidden = !choices.length; box._choices = choices;
}
function addrChoiceClick(box, field) {
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-addr]'); if (!b) return;
    field().value = addrLines(box._choices?.[Number(b.dataset.addr)]?.[1] || ''); field().classList.remove('invalid'); field().focus();
  });
}

/* ---------- Rechnungen (nur Admins) ---------- */
// Entwurf → Ausstellen (Nummer vom Server, danach unveränderlich, PDF am Server) → bezahlt oder Storno
const INV_NOTE = 'Vielen Dank für Ihren Auftrag!';
const invApi = (m, id, sub = '', body) => api(m, `/api/invoices/${encodeURIComponent(id)}${sub}`, body);
const cents = c => eur((c || 0) / 100);
const dAt = s => s ? parseDate(s).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const invState = inv => inv.status === 'entwurf' ? ['entwurf', 'Entwurf'] : inv.kind === 'storno' ? ['storno', 'Storno'] : inv.cancelledBy ? ['storniert', 'Storniert']
  : inv.paidAt ? ['bezahlt', 'Bezahlt'] : ['offen', 'Offen'];
const invLabel = inv => `${inv.kind === 'storno' ? 'Storno' : 'Rechnung'} ${inv.no || '(Entwurf)'}`;
const invItem = inv => { const [cls, txt] = invState(inv);
  return `<li><button type="button" class="inv-item" data-inv="${esc(inv.id)}"><span class="inv-main">🧾 <b>${esc(invLabel(inv))}</b>
    <small>${esc([multiFirm() ? firmName(firmOf(inv)) : '', inv.customer || inv.eventTitle, inv.date ? dAt(inv.date) : ''].filter(Boolean).join(' · '))}</small></span>
    <span class="inv-right"><b class="amt">${cents(inv.grossC)}</b><span class="inv-tag ${cls}">${txt}</span></span></button></li>`; };
// Alle Tage eines mehrtägigen Auftrags, damit nichts doppelt verrechnet wird
const seriesIds = ev => ev.series ? [...new Set([ev.series, ...events.filter(x => x.series === ev.series).map(x => x.id), ev.id])] : [ev.id];
const activeInvoices = async ev => (await Promise.all(seriesIds(ev).map(id => api('GET', `/api/events/${encodeURIComponent(id)}/invoices`).then(r => r.invoices))))
  .flat().filter(x => x.kind === 'rechnung' && !x.cancelledBy);
async function renderInvoiceBox(ev) {
  const box = $('#invoiceBox'); if (!box) return;
  try {
    const ids = seriesIds(ev);
    const lists = await Promise.all(ids.map(id => api('GET', `/api/events/${encodeURIComponent(id)}/invoices`).then(r => r.invoices)));
    if (detailId !== ev.id) return;
    const list = lists.flat();
    // Mehrtägig: nur eine Gesamtrechnung, neue erst wieder nach einem Storno
    const multi = seriesIds(ev).length > 1, blocked = multi && list.some(x => x.kind === 'rechnung' && !x.cancelledBy);
    box.innerHTML = `<div class="followup-title">${multi ? 'Gesamtrechnung für alle Tage' : 'Rechnungen'} <span class="lock">🔒 nur Admins</span></div>
      ${list.length ? `<ul class="inv-list">${list.map(invItem).join('')}</ul>` : ''}
      ${blocked ? '' : `<button type="button" class="offer-btn" id="btnInvNew">🧾 ${multi ? 'Gesamtrechnung erstellen' : 'Rechnung erstellen'}</button>`}`;
  } catch { box.innerHTML = ''; }
}
// Leistungsdatum: Tag des Termins, bei mehrtägigen von erstem bis letztem Tag
function serviceDateOf(ev) {
  const days = ev.series ? events.filter(x => x.series === ev.series).map(x => x.date).sort() : [ev.date];
  return days.length > 1 && days[0] !== days.at(-1) ? `${dAt(days[0])} – ${dAt(days.at(-1))}` : dAt(days[0] || ev.date);
}
// Vorschlag aus dem Angebot (eigenes oder der Besichtigung), sonst aus der Kalkulation
async function invoiceDefaults(ev) {
  const t0 = typeById(ev.type);
  const [r, own, co] = await Promise.all([getRates(), getOffer(ev.id).catch(() => null), getCompany(ev)]);
  const days = seriesIds(ev).map(id => events.find(x => x.id === id)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
  // Angebot: eigener Tag, dann alle Tage des Auftrags, dann Besichtigung
  let o = own;
  for (const d of days) if (!o && d.id !== ev.id) o = await getOffer(d.id).catch(() => null);
  for (const d of [ev, ...days]) for (const pid of parentIds(d)) if (!o) o = await getOffer(pid).catch(() => null);
  // Kalkulationen aller Tage; Tage ohne eigene nutzen die geerbte (Besichtigung), die zählt einmal
  const own2 = await Promise.all(days.map(async d => [d, await getCalc(d.id).catch(() => null)]));
  const calcs = own2.filter(x => x[1]);
  if (own2.some(x => !x[1]) || !days.length) {
    let inh = null;
    for (const d of [ev, ...days]) for (const pid of parentIds(d)) if (!inh && !days.some(x => x.id === pid)) { const pc = await getCalc(pid).catch(() => null); if (pc) inh = [events.find(x => x.id === pid) || d, pc]; }
    if (inh) calcs.unshift(inh);
  }
  const typeName = ev.type === 'besichtigung' ? 'Besichtigung' : typeById(ev.type).name;
  let items = [];
  if (o) {
    const head = `${o.pauschal ? 'Pauschalpreis' : 'Leistungen'} laut Angebot Nr. ${o.no}${o.subject ? `: ${o.subject.replace(/^Angebot\s*/i, '')}` : ''}`;
    if (o.showItems && !o.pauschal) items = (o.items || []).map(x => ({ text: x.text, price: x.price }));
    else items = [{ text: head, price: o.net }, ...(o.items || []).map(x => ({ text: x.text, price: 0 }))];
  } else for (const [d, dc] of calcs) {
    const its = offerItemsFromCalc(d, { ...calcDefaults(d, r), ...dc }, false);
    items.push(...(calcs.length > 1 ? its.map(x => ({ ...x, text: `${dAt(d.date)}: ${x.text}` })) : its));
  }
  // Auf Rechnungen die tatsächlichen Mengen: kein „ca.“ vor Stunden, Kilometern und Tonnen
  items = items.map(x => ({ ...x, text: String(x.text || '').replace(/ca\.\s*(\d[\d.,]*\s+(?:Stunden?|km|t)\b)/g, '$1') }));
  return {
    subject: `Rechnung ${o?.subject ? o.subject.replace(/^Angebot\s*/i, '') : typeName}`.trim(),
    // Rechnungsanschrift nicht automatisch: bekannte Adressen nur als Vorschlag zum Antippen
    customer: o?.customer || ev.customer || '', addressLines: '', customerUid: '',
    subjectLine: '',
    addrChoices: uniqAddr([['Anschrift aus dem Angebot', o?.addressLines], [['uebersiedlung', 'transport'].includes(ev.type) ? 'Beladeadresse' : 'Einsatzort', ev.fromAddress || ev.address],
      ['Entladeadresse', ev.toAddress || calcs.map(x => x[1].toAddress).find(Boolean)]]),
    typeName: t0.invoiceName || (t0.renamed ? t0.name : '') || ({ raeumung: 'Räumung', hv: 'Halteverbotszone aufstellen' })[ev.type] || typeById(ev.type).name,
    moveType: ['uebersiedlung', 'transport'].includes(ev.type) || typeById(ev.type).spec?.place === 'route',
    placeFrom: oneLine(ev.fromAddress || ev.address), placeTo: oneLine(ev.toAddress || calcs.map(x => x[1].toAddress).find(Boolean)),
    serviceDate: ev.type === 'besichtigung' ? dAt(ev.date) : serviceDateOf(ev), items: items.length ? items : [{ text: '', price: 0 }],
    taxRate: 20, payDays: 14, note: co.invoiceNote || INV_NOTE, offerNo: o?.no || '', mixed: !o && calcs.length > 1,
  };
}
let invCur = null, invEv = null, invReturn = null;
// „Für unsere Leistungen, Übersiedlung von A nach B, erlauben wir uns zu verrechnen:“ (Räumung u. a.: „in A“)
function invIntro(typeName, from, to, move) {
  const what = [typeName, from && (move || to ? `von ${from}` : `in ${from}`), to && `nach ${to}`].filter(Boolean).join(' ');
  return what ? `Für unsere Leistungen, ${what}, erlauben wir uns zu verrechnen:` : 'Für unsere Leistungen erlauben wir uns zu verrechnen:';
}
const invItemRow = (x = {}) => offerItemRow({ text: x.text, price: x.cents !== undefined ? x.cents / 100 : x.price });
function readInvoice() {
  const f = $('#formInvoice');
  return { subject: invCur?.subject || 'Rechnung', subjectLine: f.subjectLine.value.trim(), intro: f.intro.value.trim(), customer: f.customer.value.trim(), addressLines: f.addressLines.value.trim(), customerUid: f.customerUid.value.trim(),
    serviceDate: f.serviceDate.value.trim(), taxRate: Number(f.taxRate.value), payDays: f.payDays.value.trim() === '' ? 14 : Math.max(0, Math.round(num(f.payDays.value))), note: f.note.value.trim(),
    offerNo: invCur?.offerNo || '',
    items: [...document.querySelectorAll('#invItems .offer-row')].map(r => ({ text: r.querySelector('.oi-text').value.trim(), price: num(r.querySelector('.oi-price').value) })).filter(x => x.text) };
}
// Gleiche Rechnung wie am Server: Cent-Beträge
function invTotals(v) {
  const netC = (v.items || []).reduce((a, x) => a + (x.cents !== undefined ? x.cents : Math.round(x.price * 100)), 0);
  const taxC = Math.round(netC * v.taxRate / 100);
  return { netC, taxC, grossC: netC + taxC };
}
function updateInvLive() {
  const draft = !invCur?.no, v = draft ? readInvoice() : invCur, t = draft ? invTotals(v) : invCur;
  $('#invLive').innerHTML = `<div class="k-sum"><span>Netto</span><span>${cents(t.netC)}</span></div><div class="k-sum k-mut"><span>+ ${v.taxRate} % USt</span><span>${cents(t.taxC)}</span></div>
    <div class="k-sum big"><span>${invCur?.kind === 'storno' ? 'Stornobetrag' : 'Rechnungsbetrag'}</span><span>${cents(t.grossC)}</span></div>`;
  $('#invUidHint').hidden = !(draft && t.grossC > 1000000 && !v.customerUid);
}
function fillInvoice(inv, co) {
  invCur = inv;
  const f = $('#formInvoice'), draft = !inv.no;
  for (const k of ['customer', 'addressLines', 'customerUid', 'serviceDate', 'note', 'subjectLine']) f[k].value = inv[k] || '';
  $('#invSubjectWrap').hidden = !inv.subjectLine;
  f.taxRate.value = String(inv.taxRate ?? 20); f.payDays.value = inv.payDays ?? 14;
  $('#invItems').innerHTML = (inv.items || []).map(invItemRow).join('');
  renderAddrChoices($('#invAddrChoices'), draft ? inv.addrChoices || [] : [], 'An welche Adresse geht die Rechnung?');
  // Einleitung: „Für unsere Leistungen Übersiedlung von … nach …“; Orte wählbar
  const places = draft && !inv.subjectLine ? uniqAddr([['', inv.placeFrom], ['', inv.placeTo], ...(inv.addrChoices || []).map(x => ['', oneLine(x[1])])]).map(x => x[1]) : [];
  const opts = sel => `<option value="">– keine –</option>${places.map(p => `<option${p === sel ? ' selected' : ''}>${esc(p)}</option>`).join('')}`;
  $('#invFrom').innerHTML = opts(inv.placeFrom); $('#invTo').innerHTML = opts(inv.placeTo);
  $('#invPlaces').hidden = !draft || !places.length;
  $('#invFrom').closest('label').firstChild.textContent = inv.moveType ? 'Leistung von' : 'Leistung in / von';
  $('#invTo').closest('label').hidden = !inv.moveType && !inv.placeTo;
  f.intro.value = inv.intro ?? invIntro(inv.typeName, inv.placeFrom, inv.placeTo, inv.moveType);
  invAutoIntro = invIntro(inv.typeName, inv.placeFrom, inv.placeTo, inv.moveType);
  $('#invFields').disabled = !draft;
  $('#invTitle').textContent = draft ? (inv.id ? 'Rechnung (Entwurf)' : 'Rechnung erstellen') : invLabel(inv);
  $('#invFor').textContent = [invEv ? `${typeById(invEv.type).name}: ${eventTitle(invEv)}, ${parseDate(invEv.date).toLocaleDateString('de-AT')}` : inv.eventTitle,
    inv.offerNo && draft ? `Vorschlag aus Angebot ${inv.offerNo}` : '', inv.no ? `ausgestellt am ${dAt(inv.date)} von ${inv.issuedBy || ''}` : ''].filter(Boolean).join(' · ');
  const st = inv.kind === 'storno' ? `Stornorechnung zu Rechnung ${inv.refNo} vom ${dAt(inv.refDate)}.`
    : inv.cancelledBy ? `Diese Rechnung wurde mit ${inv.cancelledNo} storniert.`
    : inv.paidAt ? `Bezahlt am ${dAt(inv.paidAt)}.` : inv.no ? 'Ausgestellt, noch nicht bezahlt. Ausgestellte Rechnungen können nicht mehr geändert werden, nur storniert.' : '';
  const st2 = st || (inv.mixed ? 'Aus mehreren Kalkulationen zusammengestellt (Besichtigung bzw. einzelne Tage). Bitte die Beträge prüfen, damit nichts doppelt oder gar nicht verrechnet wird.' : '');
  $('#invState').textContent = st2; $('#invState').hidden = !st2;
  const cw = withDefaults(co); $('#invNoCompany').hidden = !draft || !!(cw.uid && QR.ibanOk(cw.iban) && cw.street && cw.city);
  $('#btnInvDelete').hidden = !draft || !inv.id;
  for (const b of ['#btnInvPreview', '#btnInvSave', '#btnInvIssue']) $(b).hidden = !draft;
  $('#btnInvPdf').hidden = draft;
  $('#btnInvStorno').hidden = draft || inv.kind === 'storno' || !!inv.cancelledBy;
  $('#btnInvPaid').hidden = draft || inv.kind === 'storno' || !!inv.cancelledBy;
  $('#btnInvPaid').textContent = inv.paidAt ? 'Doch nicht bezahlt' : '✓ Als bezahlt markieren';
  $('#invError').hidden = true;
  updateInvLive();
}
async function openInvoice(inv, ev, returnId) {
  try {
    invEv = ev || events.find(x => x.id === inv?.eventId) || null;
    const co = await getCompany(inv?.id ? inv : invEv); invReturn = returnId || null;
    if (!inv) inv = await invoiceDefaults(invEv);
    else if (!inv.no && invEv) { // gespeicherter Entwurf: Adressvorschläge neu, Eingaben bleiben
      const d = await invoiceDefaults(invEv);
      inv = { ...inv, addrChoices: d.addrChoices, typeName: d.typeName, moveType: d.moveType, placeFrom: d.placeFrom, placeTo: d.placeTo };
    }
    fillInvoice(inv, co);
    $('#dlgDetail').close(); $('#dlgInvoices').close();
    $('#dlgInvoice').showModal();
  } catch (err) { alert('Rechnung konnte nicht geöffnet werden: ' + err.message); }
}
// Während einer Anfrage alle Knöpfe sperren, damit nichts doppelt ausgestellt wird
let invBusy = false;
const invLock = fn => async () => {
  if (invBusy) return; invBusy = true;
  const btns = [...document.querySelectorAll('#dlgInvoice .actions button')]; btns.forEach(b => { b.disabled = true; });
  try { await fn(); } finally { invBusy = false; btns.forEach(b => { b.disabled = false; }); }
};
const invFail = err => { $('#invError').textContent = err.message; $('#invError').hidden = false; };
async function saveInvDraft() {
  const v = readInvoice();
  const inv = invCur?.id ? (await invApi('PUT', invCur.id, '', v)).invoice
    : (await api('POST', `/api/events/${encodeURIComponent(invEv.id)}/invoices`, v)).invoice;
  invCur = { ...inv, addrChoices: invCur?.addrChoices, typeName: invCur?.typeName, moveType: invCur?.moveType, placeFrom: invCur?.placeFrom, placeTo: invCur?.placeTo }; $('#btnInvDelete').hidden = false; $('#invTitle').textContent = 'Rechnung (Entwurf)';
  return inv;
}
// PDF: im gleichen Briefkopf wie das Angebot
async function buildInvoicePdf(inv, coRaw) {
  const co = withDefaults(coRaw), storno = inv.kind === 'storno', draft = !inv.no;
  const d = new SimplePdf(), k = d.W / 789, L = 57 * k, R = 732 * k, accent = co.color, ink = storno ? '#ffffff' : inkOn(co.color), grey = '#5b6670', dark = '#1b1f24';
  const footer = () => {
    d.line(L, 790, R, 790);
    const l1 = [co.name, co.street, co.city, co.phone && `Tel. ${co.phone}`, co.email, co.web].filter(Boolean).join(' · ');
    const l2 = [co.uid && `UID ${co.uid}`, co.fn, co.bank, co.iban && `IBAN ${co.iban}`, co.bic && `BIC ${co.bic}`].filter(Boolean).join(' · ');
    d.text(d.W / 2, 803, l1, { size: 7.5, color: grey, align: 'center' });
    d.text(d.W / 2, 814, l2, { size: 7.5, color: grey, align: 'center' });
    if (d.pages.length > 1 || more) d.text(R, 826, `Seite ${d.pages.length}`, { size: 7.5, color: grey, align: 'right' });
  };
  let y = 0, more = false;
  const need = h => { if (y + h > 770) { more = true; footer(); d.addPage(); y = 60; d.text(L, 40, `${invLabel(inv)} · Fortsetzung`, { size: 9, color: grey }); } };
  { const hd = await getHeaderJpeg(co); d.image(hd.bytes, hd.w, hd.h, 0, 0, d.W, 239 * k); }
  d.text(R, 60 * k, co.name, { font: 'F2', size: 9, color: '#2e3329', align: 'right' });
  d.text(R, 80 * k, [co.street, co.city].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  d.text(R, 98 * k, [co.phone, co.email, co.web].filter(Boolean).join(' · '), { size: 8, color: '#6b7264', align: 'right' });
  d.rect(57 * k, 184 * k, 315 * k, 35 * k, draft ? '#9aa3ab' : storno ? '#b84a4a' : accent);
  d.text((57 + 372) / 2 * k, 206.5 * k, draft ? 'ENTWURF – KEINE RECHNUNG' : storno ? 'STORNORECHNUNG' : 'RECHNUNG', { font: 'F2', size: 9, color: draft || storno ? '#ffffff' : ink, align: 'center', spacing: 2.6 });
  // Empfänger
  y = 222;
  d.text(L, y - 14, [co.name, co.street, co.city].filter(Boolean).join(', '), { size: 7, color: grey });
  d.text(L, y, inv.customer || '', { font: 'F2', size: 11 }); y += 15;
  for (const s of d.wrap(inv.addressLines || '', 250, 'F1', 10)) { d.text(L, y, s, { size: 10 }); y += 13; }
  if (inv.customerUid) { d.text(L, y, `UID: ${inv.customerUid}`, { size: 10 }); y += 13; }
  // Rechnungsdaten rechts
  const date = inv.date || todayIso(), due = parseDate(date); due.setDate(due.getDate() + (inv.payDays || 0));
  const meta = storno
    ? [['Datum', dAt(date)], ['zu Rechnung', inv.refNo], ['vom', dAt(inv.refDate)]]
    : [['Rechnungsdatum', dAt(date)], ['Leistungsdatum', inv.serviceDate || ''], [inv.payDays ? 'Zahlbar bis' : 'Fällig', inv.payDays ? due.toLocaleDateString('de-AT') : 'sofort nach Erhalt']];
  let my = 222;
  for (const [key, v] of meta) {
    const lines = d.wrap(v || '–', 105, 'F2', 9);
    d.text(R - 185, my, key, { size: 9, color: grey });
    lines.forEach((s, i) => d.text(R, my + i * 12, s, { font: 'F2', size: 9, align: 'right' })); my += 12 * lines.length + 2;
  }
  y = Math.max(y, my, 262) + 24;
  d.text(L, y, draft ? 'Rechnung (Entwurf)' : storno ? `Stornorechnung Nr. ${inv.no}` : `Rechnung Nr. ${inv.no}`, { font: 'F2', size: 16 }); y += 24;
  if (inv.subjectLine) { for (const s of d.wrap(inv.subjectLine, R - L, 'F2', 11)) { d.text(L, y, s, { font: 'F2', size: 11 }); y += 15; } y += 4; }
  const intro = storno ? `Hiermit stornieren wir unsere Rechnung Nr. ${inv.refNo} vom ${dAt(inv.refDate)} in voller Höhe. Leistungsdatum der stornierten Rechnung: ${inv.serviceDate || '–'}.`
    : (inv.intro || 'Für unsere Leistungen erlauben wir uns zu verrechnen:');
  for (const s of d.wrap(intro, R - L)) { d.text(L, y, s, { size: 10 }); y += 14; }
  y += 10;
  // Positionen
  d.rect(L, y - 12, R - L, 20, '#eef2f5');
  d.text(L + 8, y + 2, 'Leistung', { font: 'F2', size: 10 });
  d.text(R - 8, y + 2, 'Betrag netto', { font: 'F2', size: 10, align: 'right' });
  y += 22;
  for (const it of inv.items || []) {
    const c = it.cents !== undefined ? it.cents : Math.round((it.price || 0) * 100);
    const lines = d.wrap(it.text, R - L - 130, 'F1', c ? 10 : 9);
    need(lines.length * 13 + 6);
    if (!c) d.text(L + 14, y, '•', { size: 9, color: accent });
    lines.forEach((s, i) => d.text(L + (c ? 8 : 24), y + i * 13, s, { size: c ? 10 : 9, color: c ? dark : grey }));
    if (c) d.text(R - 8, y, eurPdf(c / 100), { size: 10, align: 'right' });
    y += lines.length * 13 + 5;
  }
  const t = inv.netC !== undefined ? inv : invTotals(inv);
  y += 6; need(90);
  d.line(L, y, R, y); y += 16;
  const sumRow = (key, v) => { d.text(R - 170, y, key, { size: 10, color: grey }); d.text(R - 8, y, v, { size: 10, align: 'right' }); y += 15; };
  sumRow('Summe netto', eurPdf(t.netC / 100)); sumRow(`+ ${inv.taxRate} % USt`, eurPdf(t.taxC / 100));
  y += 4;
  d.rect(R - 250, y - 4, 250, 34, storno ? '#b84a4a' : accent);
  d.text(R - 240, y + 17, storno ? 'Stornobetrag' : 'Rechnungsbetrag', { font: 'F2', size: 11, color: ink });
  d.text(R - 10, y + 18, eurPdf(t.grossC / 100), { font: 'F2', size: 15, color: ink, align: 'right' });
  y += 52;
  // Zahlung und Hinweis
  const acct = [co.iban && `IBAN ${co.iban}`, co.bic && `BIC ${co.bic}`, co.bank].filter(Boolean).join(', ');
  const pay = storno ? 'Der Betrag wird mit der stornierten Rechnung verrechnet bzw. rückerstattet.'
    : (inv.payDays ? `Bitte überweisen Sie den Rechnungsbetrag bis ${due.toLocaleDateString('de-AT')} ohne Abzug${acct ? ` auf unser Konto ${acct}` : ''}.`
      : `Der Rechnungsbetrag ist sofort nach Erhalt der Rechnung ohne Abzug fällig.${acct ? ` Bitte überweisen Sie ihn auf unser Konto ${acct}.` : ''}`) + ` Bitte geben Sie als Verwendungszweck die Rechnungsnummer ${inv.no || ''} an.`;
  const text = [pay, storno ? '' : inv.note].filter(Boolean).join('\n\n');
  // Zahlen mit Code (EPC-QR): nur Rechnungen mit gültiger IBAN; in der Vorschau als Muster
  const QS = 82, withQr = !storno && t.grossC > 0 && t.grossC <= 99999999999 && window.QR && QR.ibanOk(co.iban);
  const tw = withQr ? R - L - QS - 24 : R - L;
  const lines = d.wrap(text, tw);
  if (withQr) {
    need(Math.max(lines.length * 14, QS + 30) + 40);
    const q = QR.encode(QR.epcText({ name: co.name, iban: co.iban, bic: co.bic, cents: t.grossC, text: draft ? 'MUSTER Test' : `Rechnung ${inv.no}` }));
    const m = QS / (q.size + 8), qx = R - QS, qy = y - 10;
    d.rect(qx, qy, QS, QS, '#ffffff');
    for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.modules[r][c]) d.rect(qx + (c + 4) * m, qy + (r + 4) * m, m + 0.05, m + 0.05, '#000000');
    d.text(qx + QS / 2, qy + QS + 9, draft ? 'MUSTER – nur zum Testen' : 'Zahlen mit Code', { size: 8, font: 'F2', color: draft ? '#b84a4a' : grey, align: 'center' });
    d.text(qx + QS / 2, qy + QS + 19, 'mit der Banking-App scannen', { size: 7, color: grey, align: 'center' });
    const y0 = y;
    for (const s of lines) { d.text(L, y, s, { size: 10 }); y += 14; }
    y = Math.max(y, y0 + QS + 22);
  } else {
    need(lines.length * 14 + 40);
    for (const s of lines) { need(14); d.text(L, y, s, { size: 10 }); y += 14; }
  }
  y += 18;
  d.text(L, y, 'Mit freundlichen Grüßen', { size: 10 }); y += 16;
  d.text(L, y, co.name, { font: 'F2', size: 10 });
  footer();
  return d.bytes();
}
const invFileName = inv => `${inv.kind === 'storno' ? 'Storno' : 'Rechnung'} ${inv.no || 'Entwurf'} ${String(inv.customer || '').replace(/[\\/:*?"<>|]/g, '')}`.replace(/\s+/g, ' ').trim() + '.pdf';
// Ausgestellt: PDF vom Server; fehlt es (z. B. Verbindung weg), jetzt erzeugen und einmalig ablegen
async function invoicePdfFile(inv) {
  if (!inv.pdf) {
    const bytes = await buildInvoicePdf(inv, { firm: inv.firm, ...(inv.company || {}) });
    try { invCur = (await api('PUT', `/api/invoices/${encodeURIComponent(inv.id)}/pdf`, new Blob([bytes], { type: 'application/pdf' }), true)).invoice; }
    catch (err) { if (err.status !== 409) throw new Error('PDF konnte nicht am Server gespeichert werden: ' + err.message); }
    if (!invCur?.pdf) return new File([bytes], invFileName(inv), { type: 'application/pdf' });
  }
  const r = await fetch(`/api/invoices/${encodeURIComponent(inv.id)}/pdf`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('PDF konnte nicht geladen werden');
  return new File([await r.blob()], invFileName(inv), { type: 'application/pdf' });
}
addrChoiceClick($('#invAddrChoices'), () => $('#formInvoice').addressLines);
addrChoiceClick($('#offerAddrChoices'), () => $('#formOffer').addressLines);
let invAutoIntro = '';
for (const id of ['#invFrom', '#invTo']) $(id).addEventListener('change', () => {
  const f = $('#formInvoice'), next = invIntro(invCur?.typeName, $('#invFrom').value, $('#invTo').value, invCur?.moveType);
  if (f.intro.value.trim() && f.intro.value.trim() !== invAutoIntro.trim() && !confirm('Du hast die Einleitung selbst geändert. Durch den neuen Satz ersetzen?')) return;
  f.intro.value = next; invAutoIntro = next;
});
for (const el of ['#formOffer', '#formInvoice']) $(el).addEventListener('input', e => e.target.classList.remove('invalid'));
$('#btnInvAddItem').onclick = () => { $('#invItems').insertAdjacentHTML('beforeend', offerItemRow()); $('#invItems .offer-row:last-child .oi-text').focus(); };
$('#invItems').addEventListener('click', e => { if (e.target.closest('.sub-del')) { e.target.closest('.offer-row').remove(); updateInvLive(); } });
$('#formInvoice').addEventListener('input', updateInvLive);
$('#formInvoice').addEventListener('submit', e => e.preventDefault());
const invBack = () => { $('#dlgInvoice').close(); if (invReturn === 'list') openInvoiceList(); else if (invReturn === 'stats') openStats(); else if (invReturn) openDetail(invReturn); };
$('#btnInvClose').onclick = invBack;
$('#btnInvSave').onclick = async () => { try { await saveInvDraft(); invBack(); } catch (err) { invFail(err); } };
$('#btnInvPreview').onclick = async () => {
  try { const v = readInvoice(); await deliverPdf(new File([await buildInvoicePdf({ ...v, ...invTotals(v) }, await getCompany(invCur?.id ? invCur : invEv))], 'Rechnung Entwurf.pdf', { type: 'application/pdf' }), false); }
  catch (err) { invFail(err); }
};
$('#btnInvDelete').onclick = async () => {
  if (!invCur?.id || !confirm('Diesen Rechnungsentwurf löschen?')) return;
  try { await invApi('DELETE', invCur.id); invBack(); } catch (err) { invFail(err); }
};
$('#btnInvIssue').onclick = async () => {
  const v = readInvoice(), t = invTotals(v);
  if (!(t.grossC > 0)) return invFail(new Error('Der Rechnungsbetrag ist 0 €. Bitte Positionen mit Preis eintragen.'));
  const fi = $('#formInvoice');
  if (!v.customer) { markField(fi.customer, true); return invFail(new Error('Bitte den Namen des Kunden eintragen.')); }
  if (!addrOk(v.addressLines)) { markField(fi.addressLines, true); return invFail(new Error(ADDR_MSG)); }
  if (!confirm(`Rechnung über ${cents(t.grossC)} jetzt ausstellen?\n\nAn:\n${v.customer}\n${v.addressLines}\n\nSie bekommt die nächste Rechnungsnummer und kann danach nicht mehr geändert werden, nur storniert.`)) return;
  try {
    const draft = await saveInvDraft();
    const inv = (await invApi('POST', draft.id, '/issue')).invoice;
    fillInvoice(inv, await getCompany(invCur?.id ? invCur : invEv));
    await deliverPdf(await invoicePdfFile(inv), matchMedia('(pointer: coarse)').matches);
  } catch (err) { invFail(err); }
};
$('#btnInvPdf').onclick = async () => {
  try { await deliverPdf(await invoicePdfFile(invCur), matchMedia('(pointer: coarse)').matches); } catch (err) { invFail(err); }
};
$('#btnInvPaid').onclick = async () => {
  try { fillInvoice((await invApi('POST', invCur.id, '/paid', { paid: !invCur.paidAt })).invoice, await getCompany(invCur?.id ? invCur : invEv)); } catch (err) { invFail(err); }
};
$('#btnInvStorno').onclick = async () => {
  if (!confirm(`${invLabel(invCur)} über ${cents(invCur.grossC)} stornieren?\n\nDie App stellt dafür eine Stornorechnung mit eigener Nummer aus. Das kann nicht rückgängig gemacht werden.`)) return;
  try {
    const st = (await invApi('POST', invCur.id, '/storno')).invoice;
    fillInvoice(st, await getCompany(invCur?.id ? invCur : invEv));
    await deliverPdf(await invoicePdfFile(st), matchMedia('(pointer: coarse)').matches);
  } catch (err) { invFail(err); }
};
for (const id of ['#btnInvSave', '#btnInvPreview', '#btnInvDelete', '#btnInvIssue', '#btnInvPdf', '#btnInvPaid', '#btnInvStorno']) { const b = $(id), fn = b.onclick; b.onclick = invLock(fn); }
$('#btnInvCompany').onclick = () => { $('#dlgInvoice').close(); renderCompanyPreview(); openCompany(firmOf(invCur?.id ? invCur : invEv).id); };
$('#detailBody').addEventListener('click', async e => {
  const ev = events.find(x => x.id === detailId); if (!ev) return;
  if (e.target.closest('#btnInvNew')) {
    try {
      const have = seriesIds(ev).length > 1 ? [] : await activeInvoices(ev);
      if (have.length && !confirm(`Für diesen Auftrag gibt es schon: ${have.map(x => `${invLabel(x)} (${cents(x.grossC)})`).join(', ')}.\n\nTrotzdem eine weitere Rechnung erstellen?`)) return;
    } catch {}
    openInvoice(null, ev, ev.id);
  }
  const b = e.target.closest('#invoiceBox [data-inv]');
  if (b) { try { openInvoice((await invApi('GET', b.dataset.inv)).invoice, null, ev.id); } catch (err) { alert(err.message); } }
});
// Alle Rechnungen
async function openInvoiceList() {
  try {
    const list = (await api('GET', '/api/invoices')).invoices;
    const open = list.filter(x => invState(x)[0] === 'offen');
    $('#invSums').innerHTML = `<div class="k-sum"><span>Offen (${open.length})</span><span>${cents(open.reduce((a, x) => a + x.grossC, 0))}</span></div>`;
    $('#invList').innerHTML = list.map(invItem).join('') || '<li class="hint">Noch keine Rechnungen.</li>';
    $('#dlgSettings').close();
    $('#dlgInvoices').showModal();
  } catch (err) { alert(err.message); }
}
$('#btnInvoiceList').onclick = openInvoiceList;
$('#btnInvListClose').onclick = () => $('#dlgInvoices').close();
$('#invList').addEventListener('click', async e => {
  const b = e.target.closest('[data-inv]'); if (!b) return;
  try { openInvoice((await invApi('GET', b.dataset.inv)).invoice, null, 'list'); } catch (err) { alert(err.message); }
});
async function renderInvoiceCfg() {
  const box = $('#invoiceCfgBox'); box.hidden = me?.role !== 'admin'; if (box.hidden) return;
  try {
    fillFirmSelect($('#invoiceFirm')); $('#invoiceFirmWrap').hidden = !multiFirm();
    const r = await api('GET', '/api/invoice-settings?firm=' + $('#invoiceFirm').value); $('#invoiceNext').value = r.next;
  } catch {}
}
$('#invoiceFirm').onchange = () => { $('#invoiceNextInfo').textContent = 'Jede Firma hat ihre eigene fortlaufende Nummer.'; renderInvoiceCfg(); };
$('#btnInvoiceNext').onclick = async () => {
  try { const r = await api('PUT', '/api/invoice-settings?firm=' + $('#invoiceFirm').value, { next: $('#invoiceNext').value.trim() }); $('#invoiceNext').value = r.next; $('#invoiceNextInfo').textContent = `Gespeichert. Die nächste Rechnung bekommt die Nummer ${r.next}.`; }
  catch (err) { $('#invoiceNextInfo').textContent = err.message; }
};

/* ---------- Auswertung (nur Admins, gerechnet am Server) ---------- */
const MONTHS = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
async function openStats(year) {
  if (me?.role !== 'admin') return;
  const y = year || +$('#statsYear').value || new Date().getFullYear();
  let st;
  fillFirmSelect($('#statsFirm'), 'Alle Firmen'); $('#statsFirm').hidden = !multiFirm();
  try { st = await api('GET', `/api/stats?year=${y}&firm=${$('#statsFirm').value}`); } catch (err) { alert(err.message); return; }
  $('#statsYear').innerHTML = st.years.map(n => `<option value="${n}"${n === st.year ? ' selected' : ''}>${n}</option>`).join('');
  const netY = st.months.reduce((a, x) => a + x.netC, 0), grossY = st.months.reduce((a, x) => a + x.grossC, 0);
  const openSum = st.open.reduce((a, x) => a + x.grossC, 0), over = st.open.filter(x => x.overdue), overSum = over.reduce((a, x) => a + x.grossC, 0);
  const orders = st.types.reduce((a, t) => a + t.count, 0), reserved = st.types.reduce((a, t) => a + t.reserved, 0);
  const max = Math.max(1, ...st.months.map(x => Math.abs(x.netC)));
  const cur = st.year === +st.today.slice(0, 4) ? +st.today.slice(5, 7) - 1 : -1;
  const bars = st.months.map((x, i) => {
    const h = Math.round(Math.abs(x.netC) / max * 100), tip = `${MONTHS[i]} ${st.year}: netto ${cents(x.netC)}, brutto ${cents(x.grossC)}, ${x.count} ${x.count === 1 ? 'Beleg' : 'Belege'}`;
    return `<div class="sb-col${i === cur ? ' now' : ''}" title="${esc(tip)}" aria-label="${esc(tip)}" tabindex="0"><div class="sb-track"><div class="sb-bar${x.netC < 0 ? ' neg' : ''}" style="height:${x.netC ? Math.max(h, 2) : 0}%"></div></div><span class="sb-lbl">${MONTHS[i].slice(0, 3)}</span></div>`;
  }).join('');
  const tmax = Math.max(1, ...st.types.map(t => t.count + t.reserved));
  const typeRows = st.types.map(t => `<div class="st-row"><span class="st-name"><i class="dot" style="background:${esc(typeById(t.type).color || '#888')}"></i>${esc(t.name)}</span>
    <span class="st-track"><span class="st-bar" style="width:${t.count / tmax * 100}%"></span><span class="st-bar res" style="width:${t.reserved / tmax * 100}%"></span></span>
    <b class="st-num">${t.count}</b>${t.reserved ? `<small class="st-res">+${t.reserved} reserviert</small>` : '<small class="st-res"></small>'}</div>`).join('') || '<p class="hint">Keine Termine in diesem Jahr.</p>';
  const openRows = st.open.map(x => `<li><button type="button" class="inv-item" data-stats-inv="${esc(x.id)}"><span class="inv-main">🧾 <b>Rechnung ${esc(x.no || '')}</b>
    <small>${esc([multiFirm() ? firmName(firmOf(x)) : '', x.customer, 'vom ' + dAt(x.date), 'fällig ' + (x.due === x.date ? 'sofort' : dAt(x.due))].filter(Boolean).join(' · '))}</small></span>
    <span class="inv-right"><b class="amt">${cents(x.grossC)}</b><span class="inv-tag ${x.overdue ? 'storno' : 'offen'}">${x.overdue ? '⚠ Überfällig' : 'Offen'}</span></span></button></li>`).join('');
  $('#statsBody').innerHTML = `
    <div class="st-tiles">
      <div class="st-tile"><small>Umsatz ${st.year} netto</small><b>${cents(netY)}</b><small>brutto ${cents(grossY)} · ${st.invoiceCount} ${st.invoiceCount === 1 ? 'Beleg' : 'Belege'}</small></div>
      <div class="st-tile"><small>Offen (alle Jahre)</small><b>${cents(openSum)}</b><small>${st.open.length} ${st.open.length === 1 ? 'Rechnung' : 'Rechnungen'}${over.length ? ` · <span class="warn">⚠ ${cents(overSum)} überfällig</span>` : ''}</small></div>
      <div class="st-tile"><small>Aufträge ${st.year}</small><b>${orders}</b><small>${reserved ? `dazu ${reserved} reserviert` : 'mehrtägige zählen einmal'}</small></div>
    </div>
    <h4 class="st-h">Umsatz pro Monat (netto)</h4>
    <div class="sb-chart" role="img" aria-label="Umsatz pro Monat ${st.year}">${bars}</div>
    <details class="st-table"><summary>Als Tabelle</summary><table><thead><tr><th>Monat</th><th>Belege</th><th>Netto</th><th>Brutto</th></tr></thead><tbody>
      ${st.months.map((x, i) => `<tr><td>${MONTHS[i]}</td><td>${x.count}</td><td>${cents(x.netC)}</td><td>${cents(x.grossC)}</td></tr>`).join('')}
      <tr class="sum"><td>Summe</td><td>${st.invoiceCount}</td><td>${cents(netY)}</td><td>${cents(grossY)}</td></tr></tbody></table></details>
    <h4 class="st-h">Aufträge pro Terminart</h4>
    <div class="st-types">${typeRows}</div>
    <h4 class="st-h">Offene Rechnungen</h4>
    ${openRows ? `<ul class="inv-list">${openRows}</ul>` : '<p class="hint">Keine offenen Rechnungen. 👍</p>'}`;
  for (const d of ['#dlgSettings']) if ($(d).open) $(d).close();
  if (!$('#dlgStats').open) $('#dlgStats').showModal();
}
$('#btnStatsSide').onclick = () => openStats(new Date().getFullYear());
$('#btnStats').onclick = () => openStats(new Date().getFullYear());
$('#statsYear').onchange = () => openStats(+$('#statsYear').value);
$('#statsFirm').onchange = () => openStats();
$('#btnStatsClose').onclick = () => $('#dlgStats').close();
$('#statsBody').addEventListener('click', async e => {
  const b = e.target.closest('[data-stats-inv]'); if (!b) return;
  try { const inv = (await invApi('GET', b.dataset.statsInv)).invoice; $('#dlgStats').close(); openInvoice(inv, null, 'stats'); } catch (err) { alert(err.message); }
});
