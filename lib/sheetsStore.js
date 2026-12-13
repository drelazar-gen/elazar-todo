// Google Sheets storage for the to-do app.
//
// The rest of the app was written against Airtable's REST API. Rather than
// rewrite all of that logic (and risk changing how anything behaves), this
// file answers the same requests the app already makes to Airtable, using a
// Google Sheet instead. lib/airtable.js sends every request here when the
// DATA_STORE environment variable is "sheets", and to Airtable otherwise, so
// switching back is just a matter of changing that one setting.
//
// How the app reaches the sheet (set in Vercel), one of:
//   A. Apps Script bridge, no keys at all (use this when your Google
//      organization blocks service account keys):
//        GOOGLE_SCRIPT_URL    - the web app address from deploying
//                               apps-script/Code.gs inside the sheet
//        GOOGLE_SCRIPT_SECRET - the secret that script's setup() made
//   B. Service account:
//        GOOGLE_SHEET_ID              - the spreadsheet's id (from its URL)
//        GOOGLE_SERVICE_ACCOUNT_JSON  - the service account key file contents;
//                                       share the sheet with its client_email
// When GOOGLE_SCRIPT_URL is set, A is used.
//
// Keeping two saves from overwriting each other:
//   - Rows are never inserted in the middle, removed or re-sorted. New rows
//     are only ever added at the bottom, and a delete just marks the row's
//     Deleted column. So once a row is found, it stays at that position.
//   - A save writes only the cells it changes (plus the row's Modified
//     time), never the whole row. Two saves that touch different fields of
//     the same item both land in full.
//   - Google applies each request on its own, in order, so two new rows
//     added at the same moment both land, one below the other.

const crypto = require('crypto');
const { TABLES } = require('./sheetsSchema');

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/* ---------------- Google auth (service account, no extra packages) ---------------- */

let cachedToken = null;

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function serviceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON env var is not set');
  const json = JSON.parse(raw);
  if (!json.client_email || !json.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key');
  return json;
}

async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 120 > now) return cachedToken.token;
  const sa = serviceAccount();
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = b64url(signer.sign(sa.private_key));
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed (${res.status}): ${body.error_description || body.error || 'no token'}`);
  cachedToken = { token: body.access_token, exp: now + (body.expires_in || 3600) };
  return cachedToken.token;
}

function sheetId() {
  const id = process.env.GOOGLE_SHEET_ID;
  if (!id) throw new Error('GOOGLE_SHEET_ID env var is not set');
  return id;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One call to the Sheets API, retrying briefly when Google says "slow down"
// (429) or has a passing server error, so a busy minute doesn't fail a save.
// Apps Script bridge: the script runs inside the sheet as its owner and passes
// the same Sheets API request on, so no Google key ever leaves Google. A web
// app can't set an HTTP status, so it answers {status, body}.
async function viaScript(path, options) {
  const secret = String(process.env.GOOGLE_SCRIPT_SECRET || '').trim();
  if (secret.length < 24) throw new Error('GOOGLE_SCRIPT_SECRET env var is missing or too short');
  const res = await fetch(String(process.env.GOOGLE_SCRIPT_URL).trim(), {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret,
      method: (options.method || 'GET').toUpperCase(),
      path,
      body: options.body === undefined ? null : JSON.parse(options.body),
    }),
  });
  const text = await res.text();
  let reply;
  try { reply = JSON.parse(text); } catch (e) {
    return { status: res.ok ? 502 : res.status, body: { error: { message: `the Apps Script bridge did not answer with data (${res.status}); check its deployment is set to "Anyone"` } } };
  }
  return { status: Number(reply.status) || 502, body: reply.body || {} };
}

async function viaServiceAccount(path, options) {
  const token = await getAccessToken();
  const res = await fetch(`${SHEETS_API}/${sheetId()}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function sheetsCall(path, options = {}) {
  const send = String(process.env.GOOGLE_SCRIPT_URL || '').trim() ? viaScript : viaServiceAccount;
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { status, body } = await send(path, options);
    if (status >= 200 && status < 300) return body;
    lastErr = new Error(`Google Sheets request failed (${status}): ${(body.error && body.error.message) || 'unknown error'}`);
    if (status !== 429 && status < 500) break;
    await sleep(500 * 2 ** attempt);
  }
  throw lastErr;
}

/* ---------------- Reading tabs ---------------- */

const quoteTab = (tab) => `'${tab.replace(/'/g, "''")}'`;

function colLetter(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Reads whole tabs in one request. Returns tableId -> { table, cols, rows }
// where cols maps a header name to its 1-based column number and each row
// is { rowNumber, values }.
async function readTables(tableIds) {
  const unique = Array.from(new Set(tableIds));
  const qs = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', majorDimension: 'ROWS' });
  unique.forEach((id) => qs.append('ranges', quoteTab(TABLES[id].tab)));
  const body = await sheetsCall(`/values:batchGet?${qs.toString()}`);
  const out = {};
  (body.valueRanges || []).forEach((vr, i) => {
    const table = TABLES[unique[i]];
    const values = vr.values || [];
    const header = (values[0] || []).map((h) => String(h).trim());
    const cols = {};
    header.forEach((h, idx) => { if (h && !cols[h]) cols[h] = idx + 1; });
    const missing = table.headers.filter((h) => !cols[h]);
    if (missing.length) throw new Error(`Sheet tab "${table.tab}" is missing column(s): ${missing.join(', ')}`);
    const rows = [];
    for (let r = 1; r < values.length; r++) rows.push({ rowNumber: r + 1, values: values[r] || [] });
    out[unique[i]] = { table, cols, rows };
  });
  return out;
}

function cell(tab, row, name) {
  const idx = tab.cols[name];
  return idx ? row.values[idx - 1] : undefined;
}

const isTrue = (v) => v === true || String(v).trim().toUpperCase() === 'TRUE';
const isBlank = (v) => v === undefined || v === null || v === '';

function readValue(type, v) {
  if (isBlank(v)) return undefined;
  if (type === 'bool') return isTrue(v) ? true : undefined; // Airtable omits unchecked boxes
  if (type === 'number') {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : undefined;
  }
  if (type === 'links') {
    const ids = String(v).split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length ? ids : undefined;
  }
  return String(v);
}

function writeValue(type, v) {
  if (v === undefined || v === null) return '';
  if (type === 'bool') return !!v;
  if (type === 'number') return typeof v === 'number' ? v : (v === '' ? '' : Number(v));
  if (type === 'links') return Array.isArray(v) ? v.join(',') : String(v);
  if (typeof v === 'object' && v.name) return String(v.name); // single select written as {name}
  return String(v);
}

// Turns a row into an Airtable-shaped record. Returns null for empty or
// deleted rows.
function rowToRecord(tabData, row, lookupSources) {
  if (isTrue(cell(tabData, row, 'Deleted'))) return null;
  let id = cell(tabData, row, 'Record ID');
  if (isBlank(id)) {
    // A row typed in by hand (or added by a routine) without a Record ID.
    // Rows never move, so its row number is a stable id for it.
    const hasData = tabData.table.fields.some(([, name]) => !isBlank(cell(tabData, row, name)));
    if (!hasData) return null;
    id = `row${row.rowNumber}`;
  }
  const fields = {};
  tabData.table.fields.forEach(([fid, name, type]) => {
    const v = readValue(type || 'text', cell(tabData, row, name));
    if (v !== undefined) fields[fid] = v;
  });
  addLookups(tabData.table, fields, lookupSources);
  return { id: String(id), createdTime: '', fields, _modified: String(cell(tabData, row, 'Modified') || ''), _row: row.rowNumber };
}

function addLookups(table, fields, lookupSources) {
  (table.lookups || []).forEach((lk) => {
    const src = lookupSources && lookupSources[lk.table];
    const ids = fields[lk.from] || [];
    if (!src || !ids.length) return;
    const names = ids.map((rid) => src[rid] && src[rid].fields[lk.field]).filter((n) => n !== undefined);
    if (names.length) fields[lk.id] = names;
  });
}

function liveRecords(tabData, lookupSources) {
  return tabData.rows.map((row) => rowToRecord(tabData, row, lookupSources)).filter(Boolean);
}

// Reads a tab plus any tab its lookup fields come from.
async function load(tableId) {
  const table = TABLES[tableId];
  const extra = (table.lookups || []).map((lk) => lk.table);
  const data = await readTables([tableId].concat(extra));
  const lookupSources = {};
  extra.forEach((tid) => {
    lookupSources[tid] = {};
    liveRecords(data[tid]).forEach((rec) => { lookupSources[tid][rec.id] = rec; });
  });
  return { tabData: data[tableId], lookupSources };
}

const strip = (rec) => ({ id: rec.id, createdTime: rec.createdTime, fields: rec.fields });

/* ---------------- The few Airtable formulas the app uses ---------------- */

const unescapeQuoted = (s) => s.replace(/\\(.)/g, '$1');
const asText = (v) => (Array.isArray(v) ? v.join(', ') : v === undefined ? '' : String(v));

function compileFilter(formula) {
  if (!formula) return () => true;
  let m;
  if ((m = formula.match(/^IS_AFTER\(LAST_MODIFIED_TIME\(\), DATETIME_PARSE\("([0-9T:.\-Z]+)"\)\)$/))) {
    const since = Date.parse(m[1]);
    return (rec) => Date.parse(rec._modified) > since;
  }
  if ((m = formula.match(/^\{(fld[A-Za-z0-9]+)\} = "((?:[^"\\]|\\.)*)"$/))) {
    const [, fid, raw] = m;
    const val = unescapeQuoted(raw);
    return (rec) => asText(rec.fields[fid]) === val;
  }
  if ((m = formula.match(/^LOWER\(\{(fld[A-Za-z0-9]+)\}\) = LOWER\("((?:[^"\\]|\\.)*)"\)$/))) {
    const [, fid, raw] = m;
    const val = unescapeQuoted(raw).toLowerCase();
    return (rec) => asText(rec.fields[fid]).toLowerCase() === val;
  }
  if ((m = formula.match(/^OR\((.*)\)$/))) {
    const ids = [];
    const re = /RECORD_ID\(\)='([A-Za-z0-9]+)'/g;
    let x;
    while ((x = re.exec(m[1]))) ids.push(x[1]);
    if (ids.length && m[1].replace(re, '').replace(/[\s,]/g, '') === '') {
      const set = new Set(ids);
      return (rec) => set.has(rec.id);
    }
  }
  throw new Error(`Sheets store does not understand this filter: ${formula}`);
}

/* ---------------- Writes ---------------- */

function newRecordId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(14);
  let s = 'rec';
  for (let i = 0; i < 14; i++) s += chars[bytes[i] % chars.length];
  return s;
}

function checkFields(table, fields) {
  Object.keys(fields || {}).forEach((fid) => {
    if (!table.byId[fid] && !(table.lookups || []).some((lk) => lk.id === fid)) {
      throw new Error(`Unknown field ${fid} for sheet tab "${table.tab}"`);
    }
  });
}

function buildNewRow(tabData, fields, recordId, now) {
  const width = Math.max(...Object.values(tabData.cols));
  const row = new Array(width).fill('');
  row[tabData.cols['Record ID'] - 1] = recordId;
  row[tabData.cols.Modified - 1] = now;
  row[tabData.cols.Deleted - 1] = false;
  Object.entries(fields).forEach(([fid, v]) => {
    const f = tabData.table.byId[fid];
    if (f) row[tabData.cols[f.name] - 1] = writeValue(f.type, v);
  });
  return row;
}

function cellUpdates(tabData, rowNumber, fields, now) {
  const tab = quoteTab(tabData.table.tab);
  const data = [{ range: `${tab}!${colLetter(tabData.cols.Modified)}${rowNumber}`, values: [[now]] }];
  Object.entries(fields).forEach(([fid, v]) => {
    const f = tabData.table.byId[fid];
    if (!f) return; // lookup fields are never stored
    data.push({ range: `${tab}!${colLetter(tabData.cols[f.name])}${rowNumber}`, values: [[writeValue(f.type, v)]] });
  });
  return data;
}

function mergeFields(table, existing, updates, lookupSources) {
  const fields = { ...existing };
  Object.entries(updates).forEach(([fid, v]) => {
    const f = table.byId[fid];
    if (!f) return;
    const stored = readValue(f.type, writeValue(f.type, v));
    if (stored === undefined) delete fields[fid];
    else fields[fid] = stored;
  });
  (table.lookups || []).forEach((lk) => delete fields[lk.id]);
  addLookups(table, fields, lookupSources);
  return fields;
}

async function appendRows(tabData, rows) {
  if (!rows.length) return;
  const range = encodeURIComponent(`${quoteTab(tabData.table.tab)}!A1`);
  await sheetsCall(`/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: JSON.stringify({ values: rows }),
  });
}

async function writeCells(data) {
  if (!data.length) return;
  await sheetsCall('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({ valueInputOption: 'RAW', data }),
  });
}

/* ---------------- Airtable-shaped entry point ---------------- */

function notFound(recordId) {
  return new Error(JSON.stringify({ type: 'NOT_FOUND', message: `Record ${recordId} not found` }));
}

// path looks like "/tblXXX?query" or "/tblXXX/recYYY?query"
async function sheetsFetch(path, options = {}) {
  const url = new URL(path, 'https://sheets.local');
  const parts = url.pathname.split('/').filter(Boolean);
  const tableId = parts[0];
  const recordId = parts[1] ? decodeURIComponent(parts[1]) : null;
  const table = TABLES[tableId];
  if (!table) throw new Error(`Unknown table ${tableId}`);
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const now = new Date().toISOString();

  if (method === 'GET' && recordId) {
    const { tabData, lookupSources } = await load(tableId);
    const rec = liveRecords(tabData, lookupSources).find((r) => r.id === recordId);
    if (!rec) throw notFound(recordId);
    return strip(rec);
  }

  if (method === 'GET') {
    const { tabData, lookupSources } = await load(tableId);
    const filter = compileFilter(url.searchParams.get('filterByFormula'));
    let recs = liveRecords(tabData, lookupSources).filter(filter);
    const sortField = url.searchParams.get('sort[0][field]');
    if (sortField) {
      const dir = url.searchParams.get('sort[0][direction]') === 'desc' ? -1 : 1;
      recs.sort((a, b) => {
        const av = a.fields[sortField];
        const bv = b.fields[sortField];
        if (av === bv) return 0;
        if (av === undefined) return 1;
        if (bv === undefined) return -1;
        return (av > bv ? 1 : -1) * dir;
      });
    }
    // The app reads whole tables by paging through them; one read already
    // returns everything, so there is never a next page ("offset").
    const max = parseInt(url.searchParams.get('maxRecords') || '', 10);
    if (max > 0) recs = recs.slice(0, max);
    else if (sortField) {
      const pageSize = parseInt(url.searchParams.get('pageSize') || '', 10);
      if (pageSize > 0) recs = recs.slice(0, pageSize); // "latest N" queries
    }
    return { records: recs.map(strip) };
  }

  if (method === 'POST') {
    const { tabData, lookupSources } = await load(tableId);
    const created = [];
    const rows = (body.records || []).map((r) => {
      checkFields(table, r.fields);
      const id = newRecordId();
      created.push({ id, createdTime: now, fields: mergeFields(table, {}, r.fields || {}, lookupSources) });
      return buildNewRow(tabData, r.fields || {}, id, now);
    });
    await appendRows(tabData, rows);
    return { records: created };
  }

  if (method === 'PATCH') {
    const { tabData, lookupSources } = await load(tableId);
    const recs = liveRecords(tabData, lookupSources);
    const byId = new Map(recs.map((r) => [r.id, r]));
    const mergeOn = body.performUpsert && body.performUpsert.fieldsToMergeOn;
    const updates = [];
    const newRows = [];
    const result = [];
    (body.records || []).forEach((r) => {
      checkFields(table, r.fields);
      let target = null;
      if (r.id) {
        target = byId.get(r.id);
        if (!target) throw notFound(r.id);
      } else if (mergeOn && mergeOn.length) {
        target = recs.find((rec) => mergeOn.every((fid) => asText(rec.fields[fid]) === asText(r.fields[fid]))) || null;
      } else {
        throw new Error('PATCH record needs an id or performUpsert');
      }
      if (target) {
        updates.push(...cellUpdates(tabData, target._row, r.fields || {}, now));
        target.fields = mergeFields(table, target.fields, r.fields || {}, lookupSources);
        result.push({ id: target.id, createdTime: target.createdTime, fields: target.fields });
      } else {
        const id = newRecordId();
        newRows.push(buildNewRow(tabData, r.fields || {}, id, now));
        const rec = { id, createdTime: now, fields: mergeFields(table, {}, r.fields || {}, lookupSources), _row: null };
        recs.push(rec); // a second record in the same request with the same key updates this one
        result.push({ id, createdTime: now, fields: rec.fields });
      }
    });
    await writeCells(updates);
    await appendRows(tabData, newRows);
    return { records: result };
  }

  if (method === 'DELETE') {
    const ids = url.searchParams.getAll('records[]');
    const { tabData } = await load(tableId);
    const recs = liveRecords(tabData);
    const tab = quoteTab(table.tab);
    const data = [];
    ids.forEach((id) => {
      const rec = recs.find((r) => r.id === id);
      if (!rec) throw notFound(id);
      data.push({ range: `${tab}!${colLetter(tabData.cols.Deleted)}${rec._row}`, values: [[true]] });
      data.push({ range: `${tab}!${colLetter(tabData.cols.Modified)}${rec._row}`, values: [[now]] });
    });
    await writeCells(data);
    return { records: ids.map((id) => ({ id, deleted: true })) };
  }

  throw new Error(`Unsupported method ${method}`);
}

// sheetsCallRaw is for the one-time copy script (scripts/airtable-to-sheet.js).
module.exports = { sheetsFetch, _test: { compileFilter, colLetter, newRecordId, sheetsCallRaw: sheetsCall } };
