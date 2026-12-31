/* Family hub app. Reads and writes the Family Hub sheet through /api/family/*. */
(() => {
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayS = () => ymd(new Date());
const parseD = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
const days = (a, b) => Math.round((b - a) / 864e5);
const num = (v) => { const n = +v; return Number.isFinite(n) ? n : 0; };
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');

let sup = [], kids = [], his = [], trips = [], buys = [], todos = [], events = null, photos = {}, canScan = false, filter = 'All', loadedAt = 0;

function show(m) { const s = $('status'); s.textContent = m || ''; s.hidden = !m; }
function table(rows) { const h = (rows || [])[0] || []; return (rows || []).slice(1).map((r, i) => { const o = { row: i + 2 }; h.forEach((k, j) => { o[k] = r[j] ?? ''; }); return o; }); }

/* ---------- server ---------- */
class NotSignedIn extends Error {}
async function api(path, body) {
  const res = await fetch(path, body === undefined
    ? { credentials: 'same-origin', cache: 'no-store' }
    : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) { showLogin(); throw new NotSignedIn(); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) throw new Error(j.error || 'Something went wrong. Try again.');
  return j;
}
const write = (op, data) => api('/api/family?a=write', { op, ...data });
const append = (tab, rows) => write('append', { tab, rows });
const setCells = (tab, row, cells, expect) => write('set', { tab, row, cells, expect });
const logBuy = (rows) => append('Purchases', rows);

async function refresh() {
  const d = await api('/api/family?a=data');
  const t = d.tabs || {};
  sup = table(t.Supplies).filter((s) => s.Item && s.Tracking !== 'Off');
  buys = table(t.Purchases).filter((b) => b.Item);
  kids = table(t.Kids).filter((k) => k.Name);
  his = table(t.Highlights).filter((h) => h.Title);
  trips = table(t.Trips).filter((x) => x.Where);
  todos = table(t['Family To-dos']).filter((x) => x['To-do']);
  events = d.events;
  canScan = !!d.scan;
  loadedAt = Date.now();
  renderAll();
  $('fresh').textContent = 'Updated ' + new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
async function loadPhotos() {
  try { photos = (await api('/api/family?a=data&part=photos')).photos || {}; renderKids(); } catch (e) { /* photos are optional */ }
}
function renderAll() { renderSup(); renderHero(); renderShop(); renderKids(); renderTrips(); renderWeek(); renderTodos(); renderTiles(); $('scanBtn').hidden = !canScan; }

/* ---------- pictures ---------- */
// Shrinks a photo to at most `max` pixels on its long side, as JPEG base64.
function shrink(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture could not be opened.')); };
    img.src = url;
  });
}
async function savePhoto(kid, file) { return write('savePhoto', { kid, mime: 'image/jpeg', data: await shrink(file) }); }

/* ---------- supplies ---------- */
const unitsLeft = (s) => s['Units left'] === '' ? null : +s['Units left'];
const cls = (s) => /^(OK|Low|Out)$/.test(s.Status) ? s.Status : 'Confirm';
const leftN = (s) => s['Days left'] === '' ? null : +s['Days left'];
function label(s) { const c = cls(s), l = leftN(s), u = unitsLeft(s); if (c === 'Confirm') return 'Needs your check'; if (l == null) return ''; if (l <= 0) return 'Out'; return (u != null ? `≈${u} ${s.Unit || ''} · ` : '') + l + (l === 1 ? ' day' : ' days'); }
function renderSup() {
  const cats = ['All', 'Low or out', ...new Set(sup.map((s) => s.Category || 'Other'))];
  $('filters').innerHTML = cats.map((c) => `<button class="ghost" aria-pressed="${c === filter}" data-f="${esc(c)}">${esc(c)}</button>`).join('');
  const ord = { Out: 0, Low: 1, OK: 2, Confirm: 3 };
  const list = sup.filter((s) => filter === 'All' || (filter === 'Low or out' ? /^(Low|Out)$/.test(s.Status) : (s.Category || 'Other') === filter))
    .sort((a, b) => ord[cls(a)] - ord[cls(b)] || (leftN(a) ?? 999) - (leftN(b) ?? 999));
  $('supList').innerHTML = list.length ? list.map((s) => {
    const c = cls(s), l = leftN(s), L = +s['Lasts (days)'] || 30;
    const pct = c === 'Confirm' || l == null ? 0 : Math.max(4, Math.min(100, l / L * 100));
    return `<button class="sup ${c}" data-r="${s.row}"><div class="t"><h3>${esc(s.Item)}</h3><span class="tag">${esc(label(s))}</span></div><div class="bar"><i style="width:${pct}%"></i></div><div class="meta">${esc([s['Brand and size'], s.Store].filter(Boolean).join(' · '))}</div></button>`;
  }).join('') : '<div class="empty">Nothing here.</div>';
}
$('filters').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; renderSup(); } });
$('supList').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) editSup(+b.dataset.r); });

function renderHero() {
  const t = sup.filter((s) => cls(s) !== 'Confirm' && leftN(s) != null).sort((a, b) => leftN(a) - leftN(b))[0];
  const g = $('gauge');
  if (!t) { $('bubble').textContent = 'Everything is stocked'; g.innerHTML = ''; $('heroRestock').hidden = $('heroEdit').hidden = true; $('heroNote').textContent = ''; return; }
  const l = leftN(t), L = +t['Lasts (days)'] || 30, f = Math.max(0, Math.min(1, l / L));
  const by = new Date(); by.setDate(by.getDate() + Math.max(0, l - 1));
  const when = l <= 0 ? 'today' : l <= 1 ? 'tomorrow' : 'by ' + by.toLocaleDateString(undefined, { weekday: 'long' });
  const u = unitsLeft(t);
  $('bubble').innerHTML = `Restock ${esc(t.Item.toLowerCase())}<small>${esc(when)} · ${l <= 0 ? 'it’s out' : (u != null ? 'about ' + u + ' ' + esc(t.Unit) + ', ' : '') + l + (l === 1 ? ' day' : ' days') + ' left'}</small>`;
  $('heroNote').textContent = [t['Brand and size'], t.Store].filter(Boolean).join(' from ');
  $('heroRestock').hidden = $('heroEdit').hidden = false; $('heroRestock').dataset.r = $('heroEdit').dataset.r = t.row;
  const arc = (a0, a1, col) => { const p = (a) => [120 + 95 * Math.cos(Math.PI * (1 - a)), 125 - 95 * Math.sin(Math.PI * (1 - a))]; const [x0, y0] = p(a0), [x1, y1] = p(a1); return `<path d="M${x0} ${y0} A95 95 0 0 1 ${x1} ${y1}" stroke="${col}" stroke-width="22" fill="none" stroke-linecap="round"/>`; };
  const ang = -90 + 180 * f;
  g.innerHTML = arc(.02, .3, 'var(--out)') + arc(.36, .64, 'var(--low)') + arc(.7, .98, 'var(--ok)') +
    `<text x="30" y="145" font-size="20" fill="var(--out)">E</text><text x="200" y="145" font-size="20" fill="var(--ok)">F</text>
    <g class="needle" style="transform-origin:120px 125px;transform:rotate(${ang}deg)"><line x1="120" y1="125" x2="120" y2="48" stroke="var(--navy)" stroke-width="6" stroke-linecap="round"/></g>
    <circle cx="120" cy="125" r="13" fill="var(--sunb)" stroke="var(--navy)" stroke-width="4"/>`;
}
$('heroRestock').addEventListener('click', (e) => restock(+e.currentTarget.dataset.r, e.currentTarget));
$('heroEdit').addEventListener('click', (e) => editSup(+e.currentTarget.dataset.r));

async function restock(row, btn) {
  const s = sup.find((x) => x.row === row); if (!s) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const pk = num(s['Pack size']) || 1;
    await logBuy([[todayS(), s.Item, 1, pk, s.Store, 'Restocked button', '']]);
    await setCells('Supplies', row, [{ col: 'H', values: [todayS()] }], s.Item);
    await refresh(); show('');
  } catch (e) { if (!(e instanceof NotSignedIn)) show(e.message || 'That change didn’t save. Try again.'); }
  if (btn) { btn.disabled = false; btn.textContent = 'Restocked it'; }
}

/* ---------- dialogs ---------- */
const dlg = $('dlg'), form = $('dlgForm');
function open(html, onSave) {
  form.innerHTML = html; dlg.showModal();
  form.onsubmit = async (e) => {
    const v = e.submitter?.value; if (v === 'cancel') return;
    e.preventDefault(); const b = e.submitter;
    if (b) { b.disabled = true; b.textContent = 'Saving…'; }
    try { await onSave(v, new FormData(form)); dlg.close(); show(''); }
    catch (err) { if (err instanceof NotSignedIn) { dlg.close(); return; } show(err.message || 'That didn’t save. Try again.'); if (b) { b.disabled = false; b.textContent = 'Try again'; } }
  };
}
const inp = (n, l, v = '', t = 'text', x = '') => `<label for="${n}">${l}</label><input id="${n}" name="${n}" type="${t}" value="${esc(v)}" ${x}>`;

function editSup(row) {
  const s = sup.find((x) => x.row === row); if (!s) return;
  const u = unitsLeft(s), pk = num(s['Pack size']) || 1, un = s.Unit || 'units';
  const rate = s['Used per day'] === '' ? null : +s['Used per day'];
  const hist = buys.filter((b) => b.Item === s.Item).sort((a, b) => b.Date.localeCompare(a.Date)).slice(0, 6);
  const facts = [rate != null ? `You use about ${rate >= 1 ? Math.round(rate) : (rate * 7).toFixed(1)} ${esc(un)} a ${rate >= 1 ? 'day' : 'week'}` : '', s['Buys every (days)'] ? `buy about every ${esc(s['Buys every (days)'])} days` : ''].filter(Boolean).join(' and ');
  open(`<h3>${esc(s.Item)}</h3><div class="note">${esc(label(s))}${facts ? ' · ' + facts : ''}</div>
  <label>How much is left?</label><div class="row2">
   <button type="button" class="ghost small" data-q="1">Full pack</button><button type="button" class="ghost small" data-q=".5">About half</button><button type="button" class="ghost small" data-q=".1">A handful</button><button type="button" class="ghost small" data-q="0">Out</button></div>
  <label for="oh">Or an exact count (${esc(un)})</label><div class="step"><button type="button" class="ghost" data-d="-1">−</button><input id="oh" name="oh" inputmode="decimal" value="${u != null ? u : ''}" placeholder="${esc(un)}"><button type="button" class="ghost" data-d="1">+</button></div>
  <input type="hidden" name="touched" id="touched" value="">
  <details style="margin-top:12px"><summary style="font-weight:800;cursor:pointer">More settings</summary>
  ${inp('pw', 'Use per week (leave blank to learn it from purchases)', s['Used per week'], 'text', 'inputmode="decimal"')}
  <div class="f2"><div>${inp('pk', 'Pack size', s['Pack size'], 'text', 'inputmode="decimal"')}</div><div>${inp('un', 'Unit', s.Unit)}</div></div>
  <div class="f2"><div>${inp('la', 'Lasts (days), used until there are 3 purchases', s['Lasts (days)'], 'text', 'inputmode="numeric"')}</div><div>${inp('lo', 'Warn me at (days)', s['Low at (days)'], 'text', 'inputmode="numeric"')}</div></div>
  ${inp('br', 'Brand and size', s['Brand and size'])}${inp('st', 'Store', s.Store)}
  <label for="tr">Watch this item?</label><select id="tr" name="tr"><option ${s.Tracking === 'On' ? 'selected' : ''}>On</option><option ${s.Tracking === 'Confirm first' ? 'selected' : ''}>Confirm first</option><option value="Off">Off (hide it)</option></select></details>
  ${hist.length ? `<label>Recent purchases</label>${hist.map((b) => `<div class="item" style="padding:6px 0">${esc(b.Date)} · ${esc(b.Units)} ${esc(un)}<small>${esc([b.Store, b.Source].filter(Boolean).join(' · '))}</small></div>`).join('')}` : ''}
  <div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="restock" class="ghost">Bought a pack today</button><button value="save">Save</button></div>`,
  async (v, fd) => {
    if (v === 'restock') { await restock(row); return; }
    const g = (k) => (fd.get(k) ?? '').toString().trim();
    const pw = g('pw') === '' ? '' : num(g('pw'));
    const cells = [
      { col: 'C', values: [g('br'), g('st')] },
      { col: 'G', values: [num(g('la')) || g('la')] },
      { col: 'J', values: [num(g('lo')) || g('lo')] },
      { col: 'L', values: [g('tr')] },
      { col: 'O', values: [pw] },
      { col: 'Q', values: [num(g('pk')) || 1, g('un')] },
    ];
    if (g('touched') && g('oh') !== '') cells.push({ col: 'N', values: [num(g('oh')), pw, todayS()] });
    await setCells('Supplies', row, cells, s.Item);
    await refresh();
  });
  const oh = $('oh'), t = $('touched');
  form.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => { oh.value = Math.max(0, num(oh.value) + +b.dataset.d); t.value = 1; }; });
  form.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { const q = +b.dataset.q; oh.value = q === 0 ? 0 : Math.max(1, Math.round(pk * q)); t.value = 1; form.querySelectorAll('[data-q]').forEach((x) => x.setAttribute('aria-pressed', x === b)); }; });
  oh.oninput = () => { t.value = 1; };
}
$('addSup').onclick = () => open(`<h3>Add an item</h3>${inp('it', 'Item', '', 'text', 'required')}${inp('ca', 'Category', 'Pantry')}${inp('br', 'Brand and size')}${inp('st', 'Store')}
  <div class="f2"><div>${inp('pk', 'Pack size', '1', 'text', 'inputmode="decimal"')}</div><div>${inp('un', 'Unit', 'packs')}</div></div>
  <div class="f2"><div>${inp('la', 'One pack lasts about (days)', '14', 'text', 'inputmode="numeric"')}</div><div>${inp('lo', 'Warn me at (days)', '3', 'text', 'inputmode="numeric"')}</div></div>
  <label><input type="checkbox" name="bt" checked style="width:auto"> I bought a pack today</label>
  <div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="save">Add</button></div>`, async (v, fd) => {
  const g = (k) => (fd.get(k) ?? '').toString().trim();
  const pk = num(g('pk')) || 1, bought = !!fd.get('bt');
  await write('addSupply', { values: {
    'Item': g('it'), 'Category': g('ca'), 'Brand and size': g('br'), 'Store': g('st'), 'Usual qty': '1',
    'Lasts (days)': num(g('la')) || 14, 'Last bought': bought ? todayS() : '', 'Low at (days)': num(g('lo')) || 3,
    'Tracking': 'On', 'Notes': 'Added from the hub app', 'Pack size': pk, 'Unit': g('un'),
  } });
  if (bought) await logBuy([[todayS(), g('it'), 1, pk, g('st'), 'Added in hub', '']]);
  await refresh();
});

/* ---------- receipts ---------- */
$('scanBtn').onclick = () => $('rcpt').click();
$('rcpt').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const outEl = $('scanOut');
  outEl.innerHTML = '<p class="note">Reading the receipt… this takes about half a minute.</p>';
  let out;
  try {
    const data = await shrink(file, 2000);
    out = (await api('/api/family?a=scan', { mime: 'image/jpeg', data, supplies: sup.map((s) => ({ row: s.row, item: s.Item, brand: s['Brand and size'] })) })).result;
  } catch (err) { if (!(err instanceof NotSignedIn)) outEl.innerHTML = `<p class="note">${esc(err.message || 'Couldn’t read that receipt.')}</p>`; return; }
  const m = (out?.matches || []).filter((x) => sup.some((s) => s.row === +x.row));
  if (!m.length) { outEl.innerHTML = `<p class="note">No tracked supplies found on this receipt${out?.other?.length ? '. Other items: ' + esc(out.other.slice(0, 8).join(', ')) : ''}.</p>`; return; }
  const d = /^\d{4}-\d{2}-\d{2}$/.test(out.date || '') ? out.date : todayS();
  outEl.innerHTML = `<p class="note">${esc(out.store || 'Receipt')} · ${esc(d)}. Tick what to update:</p>` + m.map((x, i) => `<label class="match"><input type="checkbox" checked data-i="${i}"><span><b>${esc(sup.find((s) => s.row === +x.row).Item)}</b> × ${esc(x.qty || 1)}<small class="note" style="display:block;margin:0">${esc(x.line || '')}</small></span></label>`).join('') + '<div class="actions"><button id="applyR">Update supplies</button></div>';
  $('applyR').onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true; b.textContent = 'Saving…';
    try {
      const pick = [...outEl.querySelectorAll('input[data-i]')].filter((c) => c.checked).map((c) => m[+c.dataset.i]);
      if (!pick.length) { b.disabled = false; b.textContent = 'Update supplies'; return; }
      await logBuy(pick.map((x) => { const s = sup.find((y) => y.row === +x.row); const q = +x.qty || 1; return [d, s.Item, q, q * (num(s['Pack size']) || 1), out.store || s.Store, 'Receipt scan', x.line || '']; }));
      for (const x of pick) { const s = sup.find((y) => y.row === +x.row); if (!s['Last bought'] || s['Last bought'] < d) await setCells('Supplies', s.row, [{ col: 'H', values: [d] }], s.Item); }
      await append('Receipts', [[d, out.store || '', pick.map((x) => sup.find((y) => y.row === +x.row).Item).join(', '), '', todayS(), '', String((out.other || []).length)]]);
      await refresh();
      outEl.innerHTML = `<p class="note">Updated ${pick.length} item${pick.length === 1 ? '' : 's'}.</p>`;
    } catch (err) { if (err instanceof NotSignedIn) return; b.disabled = false; b.textContent = 'Try again'; show(err.message || 'That didn’t save. Try again.'); }
  };
};

/* ---------- shopping list ---------- */
function renderShop() {
  const low = sup.filter((s) => /^(Low|Out)$/.test(s.Status)); const by = {};
  low.forEach((s) => (by[s.Store || 'Anywhere'] ??= []).push(s));
  $('shopList').innerHTML = low.length ? Object.entries(by).map(([st, it]) => `<div class="store">${esc(st)}</div>` + it.map((s) => `<div class="item">${esc(s.Item)}${s['Usual qty'] ? ' × ' + esc(s['Usual qty']) : ''}<small>${esc(s['Brand and size'])}</small></div>`).join('')).join('') : '<div class="empty">Nothing is low right now.</div>';
}
$('copy').onclick = async () => {
  const t = sup.filter((s) => /^(Low|Out)$/.test(s.Status)).map((s) => `${s.Item}${s['Usual qty'] ? ' x ' + s['Usual qty'] : ''} (${s['Brand and size']}) - ${s.Store}`).join('\n') || 'Nothing is low right now.';
  try { await navigator.clipboard.writeText(t); $('copied').textContent = 'Copied'; } catch { $('copied').textContent = 'Copy didn’t work here'; }
};

/* ---------- tiles ---------- */
function renderTiles() {
  const n = (k) => sup.filter((s) => s.Status === k).length; const now = new Date(); now.setHours(0, 0, 0, 0);
  const next = trips.map((t) => ({ ...t, d: parseD(t.Start) })).filter((t) => t.d && t.d >= now).sort((a, b) => a.d - b.d)[0];
  const mon = his.filter((h) => { const d = parseD(h.Date); return d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }).length;
  $('tiles').innerHTML = `<div class="tile rose"><small>Out now</small><b>${n('Out')}</b><span>supplies</span></div>
  <div class="tile sun"><small>Running low</small><b>${n('Low')}</b><span>within their warning days</span></div>
  <div class="tile sky"><small>Next trip</small><b>${next ? esc(next.Where) : 'None planned'}</b><span>${next ? (days(now, next.d) === 0 ? 'today' : 'in ' + days(now, next.d) + ' days') : ''}</span></div>
  <div class="tile mint"><small>Highlights this month</small><b>${mon}</b><span>across the kids</span></div>`;
}

/* ---------- kids ---------- */
function renderKids() {
  const now = new Date(), star = kids.length ? kids[now.getMonth() % kids.length].Name : '';
  $('kidList').innerHTML = kids.length ? kids.map((k) => {
    const mine = his.filter((h) => h.Kid === k.Name && ((d) => d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear())(parseD(h.Date)));
    const p = photos[k.Name];
    const pic = p && /^data:image\//.test(p.src) ? `<img class="ph" src="${esc(p.src)}" alt="${esc(k.Name)}">` : `<div class="ph" style="background:${isHex(k.Color) ? k.Color : '#8f99ff'}">${esc(k.Name[0] || '?')}</div>`;
    return `<div class="kid ${k.Name === star ? 'star' : ''}">${k.Name === star ? `<span class="badge">Star of ${now.toLocaleDateString(undefined, { month: 'long' })}</span>` : ''}
    <div class="top">${pic}<div><h3 style="font-size:20px">${esc(k.Name)}</h3><div class="note" style="margin:0">${esc(k['School or place'])}</div></div></div>
    ${mine.length ? `<ul>${mine.slice(-4).map((h) => `<li><b>${esc(h.Title)}</b>${h.Note ? ' · ' + esc(h.Note) : ''}</li>`).join('')}</ul>` : '<p class="note">No highlights yet this month.</p>'}
    <div class="row2"><button class="small ghost" data-photo="${esc(k.Name)}">${p ? 'New photo' : 'Add photo'}</button><button class="small ghost" data-ek="${k.row}">Edit</button></div></div>`;
  }).join('') : '<div class="empty">No kids added yet.</div>';
}
$('kidList').addEventListener('click', (e) => {
  const p = e.target.closest('[data-photo]'), ek = e.target.closest('[data-ek]');
  if (p) {
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
    f.onchange = async () => {
      const file = f.files[0]; if (!file) return;
      p.disabled = true; p.textContent = 'Uploading…';
      try { await savePhoto(p.dataset.photo, file); await loadPhotos(); show(''); }
      catch (err) { if (!(err instanceof NotSignedIn)) show(err.message || 'The photo didn’t upload. Try again.'); p.disabled = false; p.textContent = 'Add photo'; }
    };
    f.click();
  }
  if (ek) {
    const k = kids.find((x) => x.row === +ek.dataset.ek);
    open(`<h3>Edit ${esc(k.Name)}</h3>${inp('nm', 'Name', k.Name, 'text', 'required')}${inp('sc', 'School or place', k['School or place'])}${inp('co', 'Card color', isHex(k.Color) ? k.Color : '#8f99ff', 'color')}
    <p class="note">Renaming a child doesn’t rename their photo folder in Drive.</p>
    <div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="save">Save</button></div>`,
    async (v, fd) => { await setCells('Kids', k.row, [{ col: 'A', values: [fd.get('nm'), fd.get('sc')] }, { col: 'D', values: [fd.get('co')] }], k.Name); await refresh(); });
  }
});
$('addKid').onclick = () => open(`<h3>Add a child</h3>${inp('nm', 'Name', '', 'text', 'required')}${inp('sc', 'School or place')}${inp('co', 'Card color', '#8f99ff', 'color')}<div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="save">Add</button></div>`,
  async (v, fd) => { await append('Kids', [[fd.get('nm'), fd.get('sc'), '', fd.get('co'), '']]); await refresh(); });
$('addHi').onclick = () => open(`<h3>Add a highlight</h3><label for="kd">Who</label><select id="kd" name="kd">${kids.map((k) => `<option>${esc(k.Name)}</option>`).join('')}<option>Whole family</option></select>
  ${inp('ti', 'What happened', '', 'text', 'required placeholder="First lost tooth"')}${inp('no', 'A note (optional)')}${inp('dt', 'Date', todayS(), 'date')}
  <label for="hp">Photo (optional)</label><input id="hp" name="hp" type="file" accept="image/*">
  <div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="save">Add</button></div>`, async (v, fd) => {
  let pid = ''; const f = fd.get('hp'); const kid = fd.get('kd');
  if (f && f.size && kid !== 'Whole family') pid = (await savePhoto(kid, f)).id || '';
  await append('Highlights', [[fd.get('dt'), kid, fd.get('ti'), fd.get('no'), pid, 'Family hub app', '', '']]);
  await refresh(); if (pid) loadPhotos();
});

/* ---------- trips + calendar ---------- */
function renderTrips() {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const up = trips.map((t) => ({ ...t, s: parseD(t.Start), e: parseD(t.End) || parseD(t.Start) })).filter((t) => t.s && t.e >= now).sort((a, b) => a.s - b.s);
  $('trips').innerHTML = up.length ? up.map((t) => { const n = days(now, t.s); return `<div class="item trip"><div class="count">${n > 0 ? `<b>${n}</b><span>${n === 1 ? 'day' : 'days'}</span>` : '<span>On<br>now</span>'}</div><div><h3>${esc(t.Where)}</h3><small>${esc(t.s.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}${t.e > t.s ? ' to ' + esc(t.e.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : ''}${t.Who ? ' · ' + esc(t.Who) : ''}</small><small>${esc(t.Notes)}</small></div></div>`; }).join('') : '<div class="empty">No trips coming up.</div>';
}
$('addTrip').onclick = () => open(`<h3>Add a trip</h3>${inp('wh', 'Where', '', 'text', 'required')}<div class="f2"><div>${inp('sd', 'Leaving', todayS(), 'date')}</div><div>${inp('ed', 'Back', todayS(), 'date')}</div></div>${inp('wo', 'Who is going')}${inp('nt', 'Notes')}<div class="actions"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="save">Add</button></div>`,
  async (v, fd) => { await append('Trips', [[fd.get('sd'), fd.get('ed'), fd.get('wh'), fd.get('wo'), fd.get('nt')]]); await refresh(); });
function renderWeek() {
  if (events === null) { $('week').innerHTML = '<div class="empty">Couldn’t read the Family calendar.</div>'; return; }
  const ev = (events || []).filter((e) => !/^Parashat/i.test(e.summary || ''));
  if (!ev.length) { $('week').innerHTML = '<div class="empty">Nothing on the Family calendar in the next two weeks.</div>'; return; }
  let last = '', out = '';
  for (const e of ev) {
    const ad = !!e.start?.date, d = ad ? parseD(e.start.date) : new Date(e.start?.dateTime);
    const day = d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    if (day !== last) { out += `<div class="day">${esc(day)}</div>`; last = day; }
    out += `<div class="item">${esc(e.summary || '(no title)')}<small>${esc(ad ? 'All day' : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</small></div>`;
  }
  $('week').innerHTML = out;
}

/* ---------- family to-dos ---------- */
function renderTodos() {
  const open = todos.filter((t) => String(t.Done).toUpperCase() !== 'TRUE')
    .sort((a, b) => (String(b.Urgent).toUpperCase() === 'TRUE') - (String(a.Urgent).toUpperCase() === 'TRUE'));
  $('todoList').innerHTML = open.length ? open.slice(0, 40).map((t) => `<label class="match"><input type="checkbox" data-todo="${esc(t['Record ID'])}"><span>${esc(t['To-do'])}<small class="note" style="display:block;margin:0">${String(t.Urgent).toUpperCase() === 'TRUE' ? 'Urgent · ' : ''}${esc(t.Section || '')}</small></span></label>`).join('') : '<div class="empty">No open family to-dos.</div>';
}
$('todoList').addEventListener('change', async (e) => {
  const c = e.target.closest('[data-todo]'); if (!c) return;
  c.disabled = true;
  try { await write('todoDone', { id: c.dataset.todo, done: c.checked }); const t = todos.find((x) => x['Record ID'] === c.dataset.todo); if (t) t.Done = c.checked ? 'TRUE' : 'FALSE'; setTimeout(renderTodos, 600); }
  catch (err) { if (!(err instanceof NotSignedIn)) show(err.message || 'That didn’t save. Try again.'); c.checked = !c.checked; }
  c.disabled = false;
});

/* ---------- sign-in, install, start ---------- */
function showLogin() { $('app').hidden = true; $('login').hidden = false; setTimeout(() => $('pw').focus(), 50); }
$('loginForm').onsubmit = async (e) => {
  e.preventDefault(); $('loginErr').textContent = '';
  const b = e.submitter || $('loginForm').querySelector('button'); b.disabled = true;
  try {
    const res = await fetch('/api/family?a=login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('pw').value }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'That didn’t work. Try again.');
    $('pw').value = ''; start();
  } catch (err) { $('loginErr').textContent = err.message; }
  b.disabled = false;
};
$('signOut').onclick = async () => { await fetch('/api/family?a=logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); showLogin(); };

let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; renderInstall(); });
function renderInstall() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const el = $('install'); if (standalone) { el.hidden = true; return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (installEvt) { el.innerHTML = '<b>Put the hub on your home screen</b><p class="note" style="margin:4px 0 8px">It opens like an app and updates by itself.</p><button id="doInstall" class="small">Add to home screen</button>'; el.hidden = false; $('doInstall').onclick = async () => { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; el.hidden = true; }; }
  else if (ios) { el.innerHTML = '<b>Put the hub on your home screen</b><p class="note" style="margin:4px 0 0">In Safari, tap the Share button, then <b>Add to Home Screen</b>. It opens like an app and updates by itself.</p>'; el.hidden = false; }
}

async function start() {
  $('login').hidden = true; $('app').hidden = false;
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  renderInstall();
  try { await refresh(); show(''); loadPhotos(); }
  catch (err) { if (!(err instanceof NotSignedIn)) show(err.message || 'Couldn’t load the hub. Pull down to try again.'); }
}
// Fresh numbers when the app comes back to the front after a while.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('app').hidden && Date.now() - loadedAt > 5 * 60e3 && !dlg.open) refresh().catch(() => {});
});
start();
})();
