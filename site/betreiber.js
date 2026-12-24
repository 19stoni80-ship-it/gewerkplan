// Verwaltung für den Betreiber: Firmen anlegen, sperren, löschen. Daten der Firmen sind hier nicht erreichbar.
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
async function api(method, url, body) {
  let r;
  try { r = await fetch('/api/op' + url, { method, headers: { 'X-Gewerkplan': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); } catch { throw new Error('Keine Verbindung zum Server'); }
  const data = await r.json().catch(() => null);
  if (!r.ok) { if (r.status === 401 && !$('#opMain').hidden) start(); throw new Error(data?.error || `Fehler ${r.status}`); }
  return data;
}
const show = (el, msg) => { $(el).textContent = msg || ''; $(el).hidden = !msg; };
let mode = '', firms = [];

async function start() {
  let st; try { st = await api('GET', ''); } catch (err) { $('#formOp').hidden = false; return show('#opError', err.message); }
  $('#opMain').hidden = $('#btnOut').hidden = !st.in; $('#formOp').hidden = st.in;
  if (st.in) return load();
  mode = st.setup;
  for (const el of document.querySelectorAll('#formOp [data-for]')) el.hidden = !el.dataset.for.split(' ').includes(mode);
  $('#opTitle').textContent = mode ? 'Verwaltung einrichten' : 'Anmelden';
  $('#opPwLabel').textContent = mode ? 'Neues Passwort für die Verwaltung (mindestens 10 Zeichen)' : 'Passwort der Verwaltung';
  show('#opHint', mode === 'admin' ? 'Einmalig: Bestätige mit deinem Gewerkplan-Zugang, dass du es bist, und lege ein eigenes Passwort für die Verwaltung fest.' : '');
}
$('#formOp').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target; show('#opError', '');
  if (mode && f.password.value !== f.password2.value) return show('#opError', 'Die beiden Passwörter sind nicht gleich.');
  try {
    await api('POST', mode ? '/setup' : '/login', { name: f.name.value, old: f.old.value, code: f.code.value, password: f.password.value });
    f.reset(); await start();
  } catch (err) { show('#opError', err.message); }
});
$('#btnOut').onclick = async () => { await api('POST', '/logout', {}).catch(() => {}); firms = []; $('#firmList').innerHTML = ''; $('#opInvite').hidden = true; $('#invLink').value = ''; start(); };

const size = b => b > 1e9 ? (b / 1e9).toLocaleString('de-AT', { maximumFractionDigits: 1 }) + ' GB' : Math.max(1, Math.round(b / 1e6)).toLocaleString('de-AT') + ' MB';
const day = ms => new Date(ms).toLocaleDateString('de-AT');
async function load() {
  try { firms = (await api('GET', '/firms')).firms; show('#listError', ''); } catch (err) { return show('#listError', err.message); }
  $('#listHead').textContent = `Firmen (${firms.length})`;
  $('#firmList').innerHTML = firms.map(f => `<div class="op-card op-firm${f.locked ? ' locked' : ''}" data-id="${esc(f.id)}">
    <div><b>${esc(f.name)}</b> ${f.locked ? '<span class="op-tag red">gesperrt</span>' : f.users === 0 ? '<span class="op-tag">Einladung offen</span>' : ''}
      <small>Kennung: ${esc(f.code)} · ${f.users === null ? '' : `${f.users} Benutzer · `}${size(f.bytes)} · angelegt ${day(f.created)}${f.used ? ` · zuletzt genutzt ${day(f.used)}` : ''}</small></div>
    <div class="op-btns"><button data-act="edit">Name und Kennung</button>${f.locked ? '' : `<button data-act="access">${f.users ? 'Neuer Admin-Zugang' : 'Einladungslink'}</button>`}
      <button data-act="lock">${f.locked ? 'Entsperren' : 'Sperren'}</button>${f.locked ? '<button data-act="delete" class="danger">Endgültig löschen</button>' : ''}</div></div>`).join('');
}
function showInvite(f, code, rescue) {
  $('#invHead').textContent = rescue ? `Neuer Admin-Zugang für ${f.name}` : `Einladung für ${f.name}`;
  $('#invText').textContent = (rescue ? 'Wer den Link öffnet, legt einen Admin mit neuem Passwort fest. Er gilt 7 Tage und nur einmal.' : 'Wer den Link öffnet, legt den ersten Admin fest. Er gilt nur einmal.') + ' Schick ihn nur an die Person, die Admin der Firma sein soll.';
  $('#invLink').value = `${location.origin}/#firma=${f.code}&code=${code}`;
  $('#opInvite').hidden = false; $('#opInvite').scrollIntoView({ block: 'nearest' });
}
$('#btnInvClose').onclick = () => { $('#opInvite').hidden = true; $('#invLink').value = ''; };
$('#btnInvCopy').onclick = async e => {
  try { await navigator.clipboard.writeText($('#invLink').value); e.target.textContent = '✓ Kopiert'; setTimeout(() => { e.target.textContent = 'Link kopieren'; }, 1500); } catch { $('#invLink').select(); }
};
$('#formNew').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target; show('#listError', '');
  try { const r = await api('POST', '/firms', { name: f.name.value, code: f.code.value }); f.reset(); showInvite(r.firm, r.invite, false); await load(); } catch (err) { show('#listError', err.message); }
});
$('#firmList').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const f = firms.find(x => x.id === b.closest('[data-id]').dataset.id), url = '/firms/' + f.id;
  try {
    if (b.dataset.act === 'edit') {
      const name = prompt('Name der Firma', f.name); if (name === null) return;
      const code = prompt('Firmenkennung zum Anmelden. Angemeldete Geräte bleiben angemeldet, alte Anmeldelinks gelten nicht mehr.', f.code); if (code === null) return;
      await api('PATCH', url, { name, code });
    }
    if (b.dataset.act === 'access') {
      if (f.users && !confirm(`Neuen Admin-Zugang für ${f.name} erzeugen? Nur nötig, wenn dort niemand mehr als Admin hineinkommt.`)) return;
      showInvite(f, (await api('POST', url + '/access', {})).invite, !!f.users);
    }
    if (b.dataset.act === 'lock') {
      if (!f.locked && !confirm(`${f.name} sperren? Dort kann sich dann niemand mehr anmelden. Die Daten bleiben, du kannst jederzeit entsperren.`)) return;
      await api('PATCH', url, { locked: !f.locked });
    }
    if (b.dataset.act === 'delete') {
      const code = prompt(`Alle Daten von ${f.name} werden endgültig gelöscht: Termine, Kunden, Fotos und Rechnungen. Rechnungen muss die Firma in der Regel 7 Jahre aufheben, sie braucht vorher also eine Kopie.\n\nZum Löschen die Kennung eintippen: ${f.code}`);
      if (code === null) return;
      await api('DELETE', url, { confirm: code });
    }
    await load();
  } catch (err) { show('#listError', err.message); $('#listError').scrollIntoView({ block: 'nearest' }); }
});
start();
