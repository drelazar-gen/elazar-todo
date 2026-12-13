// Runs the real app storage code against a fake Google Sheet in memory.
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const repo = process.argv[2] || path.join(__dirname, '..');
const { TABLES } = require(path.join(repo, 'lib/sheetsSchema'));

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.DATA_STORE = 'sheets';
process.env.GOOGLE_SHEET_ID = 'SHEET123';
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'svc@test.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

// ---- fake spreadsheet ----
const tabs = {};
function setupTab(tableId, rows, shuffle) {
  const t = TABLES[tableId];
  let headers = t.headers.slice();
  if (shuffle) headers = headers.reverse();
  tabs[t.tab] = [headers].concat(rows.map((r) => headers.map((h) => (r[h] === undefined ? '' : r[h]))));
}
const colNum = (letters) => letters.split('').reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function parseRange(r) {
  const m = r.match(/^'((?:[^']|'')+)'(?:!([A-Z]+)(\d+))?$/);
  return { tab: m[1].replace(/''/g, "'"), col: m[2] ? colNum(m[2]) : null, row: m[3] ? +m[3] : null };
}
const calls = { token: 0, read: 0, append: 0, update: 0 };
const delay = () => new Promise((r) => setTimeout(r, Math.random() * 15));
global.fetch = async (url, opts = {}) => {
  await delay();
  const ok = (b) => ({ ok: true, status: 200, json: async () => b });
  if (url === 'https://oauth2.googleapis.com/token') { calls.token++; return ok({ access_token: 'tok', expires_in: 3600 }); }
  assert(opts.headers.Authorization === 'Bearer tok');
  const u = new URL(url);
  assert(u.pathname.startsWith('/v4/spreadsheets/SHEET123/'));
  const rest = decodeURIComponent(u.pathname.slice('/v4/spreadsheets/SHEET123/'.length));
  if (rest === 'values:batchGet') {
    calls.read++;
    return ok({ valueRanges: u.searchParams.getAll('ranges').map((r) => ({ range: r, values: JSON.parse(JSON.stringify(tabs[parseRange(r).tab])) })) });
  }
  const body = JSON.parse(opts.body);
  if (rest.endsWith(':append')) {
    calls.append++;
    assert(u.searchParams.get('valueInputOption') === 'RAW' && u.searchParams.get('insertDataOption') === 'INSERT_ROWS');
    const { tab } = parseRange(rest.replace(/^values\//, '').replace(/:append$/, '').replace(/!A1$/, ''));
    body.values.forEach((v) => tabs[tab].push(v.slice()));
    return ok({});
  }
  if (rest === 'values:batchUpdate') {
    calls.update++;
    assert(body.valueInputOption === 'RAW');
    body.data.forEach((d) => {
      const { tab, col, row } = parseRange(d.range);
      const grid = tabs[tab];
      while (grid.length < row) grid.push([]);
      grid[row - 1][col - 1] = d.values[0][0];
    });
    return ok({});
  }
  throw new Error('unexpected request ' + url);
};

// ---- seed data ----
const old = '2026-12-01T10:00:00.000Z';
setupTab('tblL5jNEElKF3jJ1V', [
  { 'Record ID': 'recContactAAAAAAA', Modified: old, Deleted: false, Name: 'Dana', Email: 'dana@example.com', Token: 'tokdana' },
]);
setupTab('tbl5YWY1ZJkyQFqwA', [
  { 'Record ID': 'recItem000000001', Modified: old, Deleted: false, ID: 'a1', Section: 'TODAY', Order: 2, Type: 'task', Text: 'Call insurer', Urgent: true, UpdatedAt: old },
  { 'Record ID': 'recItem000000002', Modified: old, Deleted: false, ID: 'a2', Section: 'TODAY', Order: 1, Type: 'task', Text: 'Delegated job', 'Delegated To': 'recContactAAAAAAA', 'Auto Archive': true },
  { 'Record ID': 'recStatus0000001', Modified: old, Deleted: false, ID: 'status_whatsapp_check', Type: 'notes', UpdatedAt: '2026-12-13T09:00:00.000Z' },
  { 'Record ID': '', Modified: '', Deleted: '', ID: 'handmade', Section: 'TODAY', Text: 'Typed in the sheet by hand' },
], true /* columns in a different order, to show the order doesn't matter */);
setupTab('tblmmZ3d2aXGxz9Xw', [
  { 'Record ID': 'recHB00000000001', Modified: old, Deleted: false, 'Finding ID': 'wm1', Source: 'WhatsApp', Summary: 's', 'Found At': '2026-12-13T08:00:00.000Z' },
]);
setupTab('tblN363yqJug43X4L', [
  { 'Record ID': 'recSnap000000001', Modified: old, Deleted: false, 'Snapshot Key': '2026-12-10_gone', Date: '2026-12-10', 'Item Id': 'gone', Section: 'TODAY', Text: 'Old task', Checked: true },
]);

const db = require(path.join(repo, 'lib/airtable'));

(async () => {
  // 1. Full load
  let before = { ...calls };
  const all = await db.loadAll();
  const n = (k) => calls[k] - before[k];
  console.log('full load: Sheets reads', n('read'));
  assert.strictEqual(all.items.length, 3);
  const a2 = all.items.find((i) => i.id === 'a2');
  assert.deepStrictEqual(a2.delegatedToNames, ['Dana']);
  assert.strictEqual(all.items.find((i) => i.id === 'handmade').recordId, 'row5');
  assert.strictEqual(all.status.whatsapp, '2026-12-13T09:00:00.000Z');
  assert.strictEqual(all.status.whatsappLastCapture, '2026-12-13T08:00:00.000Z');
  assert.strictEqual(all.items.find((i) => i.id === 'a1').urgent, true);
  assert.strictEqual(all.items.find((i) => i.id === 'a1').order, 2);

  // 2. Two saves to the same item at the same moment, different fields
  const since = new Date(Date.now() - 1000).toISOString();
  await Promise.all([
    db.updateItem('recItem000000001', { text: 'Call insurer about claim' }),
    db.updateItem('recItem000000001', { urgent: false, meta: '=SUM(1,2) stays as text' }),
  ]);
  let a1 = (await db.listItems()).find((i) => i.id === 'a1');
  assert.strictEqual(a1.text, 'Call insurer about claim');
  assert.strictEqual(a1.urgent, false);
  assert.strictEqual(a1.meta, '=SUM(1,2) stays as text');
  console.log('two saves at once: both kept');

  // 3. Two new items at the same moment
  const [c1, c2] = await Promise.all([db.createItem({ text: 'New one' }), db.createItem({ text: 'New two' })]);
  assert(c1.recordId !== c2.recordId && /^rec[A-Za-z0-9]{14}$/.test(c1.recordId));
  // 4. Ticking an auto-archive item archives it
  const a2done = await db.updateItem('recItem000000002', { checked: true });
  assert(a2done.checked && a2done.archived);
  // 5. Delete keeps rows in place
  const rowsBefore = tabs.Items.length;
  await db.deleteItem(c1.recordId);
  assert.strictEqual(tabs.Items.length, rowsBefore);
  let items = await db.listItems();
  assert(!items.find((i) => i.recordId === c1.recordId) && items.find((i) => i.recordId === c2.recordId));
  // edit after delete still hits the right row
  await db.updateItem(c2.recordId, { text: 'New two edited' });
  items = await db.listItems();
  assert.strictEqual(items.find((i) => i.recordId === c2.recordId).text, 'New two edited');
  assert.strictEqual(items.find((i) => i.id === 'a1').text, 'Call insurer about claim');
  // editing the hand-typed row works
  await db.updateItem('row5', { checked: true });
  assert((await db.listItems()).find((i) => i.id === 'handmade').checked);
  console.log('create, archive, delete, edit: ok');

  // 6. Changes-only refresh
  before = { ...calls };
  const ch = await db.loadChangesSince(since);
  console.log('changes-only refresh: Sheets reads', n('read'), '| changed items', ch.items.length);
  assert(ch.items.find((i) => i.id === 'a1') && !ch.items.find((i) => i.id === 'status_whatsapp_check'));

  // 7. Contacts
  const ct = await db.createContact({ name: 'Moshe', email: 'm@example.com' });
  assert(ct.recordId);
  const byTok = await db.getContactByToken('tokdana');
  assert.strictEqual(byTok.name, 'Dana');
  assert.strictEqual(await db.getContactByToken('nope'), null);
  const byIds = await db.getContactsByIds(['recContactAAAAAAA']);
  assert.strictEqual(byIds.recContactAAAAAAA.email, 'dana@example.com');
  const found = await db.searchContacts('dana');
  assert(JSON.stringify(found).includes('Dana'));
  console.log('contacts: ok');

  // 8. Calendar reopen (snapshot upsert + new item)
  const re = await db.reopenSnapshotItem('2026-12-10', 'gone', 'not finished');
  assert(re.reopened && re.text === 'Old task');
  const snapRows = tabs['Daily Snapshots'].length;
  await db.reopenSnapshotItem('2026-12-10', 'gone', 'again');
  assert.strictEqual(tabs['Daily Snapshots'].length, snapRows); // upsert updated, did not add
  console.log('calendar reopen: ok');

  // 9. Extension-style upsert of a finding, twice with the same Finding ID
  const store = require(path.join(repo, 'lib/sheetsStore'));
  const hbRows = tabs['Heartbeat Findings'].length;
  const up = { performUpsert: { fieldsToMergeOn: ['fldGtoqozYPr3bhoL'] }, records: [{ fields: { fldGtoqozYPr3bhoL: 'wm2', fldvUGVp7u4pMrBCy: 'WhatsApp', fld7W7fD2mlM9CO3I: 'first' } }] };
  await store.sheetsFetch('/tblmmZ3d2aXGxz9Xw', { method: 'PATCH', body: JSON.stringify(up) });
  up.records[0].fields.fld7W7fD2mlM9CO3I = 'second';
  await store.sheetsFetch('/tblmmZ3d2aXGxz9Xw', { method: 'PATCH', body: JSON.stringify(up) });
  assert.strictEqual(tabs['Heartbeat Findings'].length, hbRows + 1);
  console.log('finding upsert: one row, updated in place');

  // 10. Refuses what it doesn't understand
  await assert.rejects(store.sheetsFetch('/tbl5YWY1ZJkyQFqwA?filterByFormula=' + encodeURIComponent('AND(1,1)')));
  await assert.rejects(store.sheetsFetch('/tbl5YWY1ZJkyQFqwA', { method: 'POST', body: JSON.stringify({ records: [{ fields: { fldBogus: 1 } }] }) }));
  console.log('unknown filters and fields are refused');

  // 11. Capture endpoint (what the extension calls)
  process.env.CAPTURE_KEY = 'k'.repeat(40);
  const cap = require(path.join(repo, 'api/capture/[table].js'));
  const call = async (method, table, body, key = process.env.CAPTURE_KEY) => {
    let out = {};
    const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
    await cap({ method, query: { table }, headers: { authorization: 'Bearer ' + key }, body }, res);
    return out;
  };
  const finding = { performUpsert: { fieldsToMergeOn: ['fldGtoqozYPr3bhoL'] }, records: [{ fields: { fldGtoqozYPr3bhoL: 'ext_wa_mom_1', fldvUGVp7u4pMrBCy: 'WhatsApp', fld7W7fD2mlM9CO3I: 'Mom — new message', fldjvkxgXdiOOCTkH: 'Preview', fldtlhhgTksnM9Enj: 'UNSCREENED (raw capture)', fldVvf0yUXUm2bNMM: false, fldtOHB8lPRkjDd63: new Date().toISOString() } }] };
  assert.strictEqual((await call('PATCH', 'tblmmZ3d2aXGxz9Xw', finding)).status, 200);
  assert.strictEqual((await call('PATCH', 'tblmmZ3d2aXGxz9Xw', finding, 'wrong')).status, 401);
  const ping = { performUpsert: { fieldsToMergeOn: ['fldrkj40W6BEqo7t7'] }, records: [{ fields: { fldrkj40W6BEqo7t7: 'status_extension_heartbeat', fld25jJR1AMopuNxi: 'ping', fldALdjmUxHFSSzFG: 'notes', fldKgBZtCvn17zSTz: new Date().toISOString() } }] };
  assert.strictEqual((await call('PATCH', 'tbl5YWY1ZJkyQFqwA', ping)).status, 200);
  assert.strictEqual((await call('PATCH', 'tbl5YWY1ZJkyQFqwA', ping)).status, 200);
  assert.strictEqual(tabs.Items.filter((r) => r.includes('status_extension_heartbeat')).length, 1);
  assert(((await db.loadAll()).status.extensionHeartbeat));
  // cannot touch real to-dos, mark findings processed, or delete
  const bad1 = JSON.parse(JSON.stringify(ping)); bad1.records[0].fields.fldrkj40W6BEqo7t7 = 'a1';
  assert.strictEqual((await call('PATCH', 'tbl5YWY1ZJkyQFqwA', bad1)).status, 400);
  const bad2 = JSON.parse(JSON.stringify(finding)); bad2.records[0].fields.fldcOPaK27QFjwKjK = true;
  assert.strictEqual((await call('PATCH', 'tblmmZ3d2aXGxz9Xw', bad2)).status, 400);
  assert.strictEqual((await call('DELETE', 'tbl5YWY1ZJkyQFqwA', {})).status, 405);
  assert.strictEqual((await call('GET', 'tbl5YWY1ZJkyQFqwA', {})).status, 405);
  const t = await call('GET', 'tblmmZ3d2aXGxz9Xw', {});
  assert(t.status === 200 && t.body.records.length === 0);
  console.log('capture endpoint: saves findings and pings, refuses everything else');
  console.log('Google sign-ins:', calls.token, '(token reused)');
  console.log('ALL PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
