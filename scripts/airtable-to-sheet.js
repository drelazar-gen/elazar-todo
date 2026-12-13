#!/usr/bin/env node
// One-time copy of the to-do list from Airtable into the Google Sheet.
//
//   node scripts/airtable-to-sheet.js --from-csv <folder> --out <folder>
//   node scripts/airtable-to-sheet.js --from-airtable --out <folder>
//   ...add --write to also fill the Google Sheet
//
// --from-csv reads the four CSV files downloaded from Airtable's website
// (Items.csv, Heartbeat Findings.csv, Daily Snapshots.csv, Contacts.csv;
// "Download CSV" on each table's grid view). Use this while Airtable's API
// is blocked. Airtable's CSVs don't include record ids, so new ones are made,
// and delegated people are matched to contacts by name.
//
// --from-airtable reads through Airtable's API (needs AIRTABLE_TOKEN and
// API calls left this month). Record ids are kept exactly as they are.
//
// --out writes one CSV per tab, ready to look over or paste in.
// --write fills the tabs of the sheet in GOOGLE_SHEET_ID using
// GOOGLE_SERVICE_ACCOUNT_JSON. It creates missing tabs, and refuses to touch
// a tab that already has rows below its header, so it can't overwrite
// anything.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TABLES } = require('../lib/sheetsSchema');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const CONTACTS = 'tblL5jNEElKF3jJ1V';
const ORDER = [CONTACTS, 'tbl5YWY1ZJkyQFqwA', 'tblmmZ3d2aXGxz9Xw', 'tblN363yqJug43X4L'];

/* ---------- CSV ---------- */
function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}
const csvCell = (v) => { const s = v === true ? 'TRUE' : v === false ? 'FALSE' : String(v == null ? '' : v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function newId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return 'rec' + Array.from(crypto.randomBytes(14), (b) => chars[b % chars.length]).join('');
}

// Airtable's CSV shows dates as they display, e.g. 12/15/2026 or
// 12/15/2026 4:05pm. The app stores ISO text, so convert those.
function isoish(v) {
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*([ap]m)?)?$/i);
  if (!m) return v;
  const [, mo, d, y, h, mi, ap] = m;
  const date = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  if (h === undefined) return date;
  let hh = +h % 12; if (ap && ap.toLowerCase() === 'pm') hh += 12; if (!ap) hh = +h;
  return `${date}T${String(hh).padStart(2, '0')}:${mi}:00`;
}

function fromCsv(folder) {
  const out = {};
  const contactIdByName = {};
  for (const tid of ORDER) {
    const t = TABLES[tid];
    const file = path.join(folder, `${t.tab}.csv`);
    if (!fs.existsSync(file)) { console.warn(`No ${t.tab}.csv found, leaving that tab empty`); out[tid] = []; continue; }
    const [header, ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
    const col = {}; header.forEach((h, i) => { col[h.trim()] = i; });
    const unknown = header.filter((h) => h.trim() && !t.fields.some((f) => f[1] === h.trim()));
    if (unknown.length) console.warn(`${t.tab}: skipping columns not used by the app: ${unknown.join(', ')}`);
    out[tid] = rows.map((r) => {
      const rec = { id: newId(), fields: {} };
      t.fields.forEach(([fid, name, type]) => {
        if (col[name] === undefined) return;
        let v = (r[col[name]] || '').trim();
        if (v === '') return;
        if (type === 'bool') v = /^(checked|true|yes|1)$/i.test(v);
        else if (type === 'number') v = Number(v);
        else if (type === 'links') {
          v = v.split(',').map((n) => n.trim()).filter(Boolean).map((n) => {
            const id = contactIdByName[n.toLowerCase()];
            if (!id) console.warn(`${t.tab}: no contact named "${n}", leaving it out`);
            return id;
          }).filter(Boolean);
        } else v = isoish(v);
        rec.fields[fid] = v;
      });
      if (tid === CONTACTS && rec.fields.fldcyNKQBb2dTxzBI) contactIdByName[rec.fields.fldcyNKQBb2dTxzBI.toLowerCase()] = rec.id;
      return rec;
    });
  }
  return out;
}

async function fromAirtable() {
  const token = process.env.AIRTABLE_TOKEN;
  if (!token) throw new Error('AIRTABLE_TOKEN is not set');
  const out = {};
  for (const tid of ORDER) {
    let recs = []; let offset;
    do {
      const qs = new URLSearchParams({ pageSize: '100', returnFieldsByFieldId: 'true' });
      if (offset) qs.set('offset', offset);
      const res = await fetch(`https://api.airtable.com/v0/apptn2yEy7TRhdkNm/${tid}?${qs}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json();
      if (!res.ok) throw new Error(`Airtable said ${res.status}: ${JSON.stringify(body.error)}`);
      recs = recs.concat(body.records); offset = body.offset;
    } while (offset);
    out[tid] = recs.map((r) => ({ id: r.id, modified: r.createdTime, fields: r.fields }));
  }
  return out;
}

function toRows(tid, recs) {
  const t = TABLES[tid];
  const now = new Date().toISOString();
  return [t.headers].concat(recs.map((r) => [r.id, r.modified || now, false].concat(t.fields.map(([fid, , type]) => {
    const v = r.fields[fid];
    if (v === undefined || v === null) return type === 'bool' ? false : '';
    if (type === 'links') return [].concat(v).join(',');
    if (typeof v === 'object' && v.name) return v.name;
    return v;
  }))));
}

async function writeSheet(all) {
  const { sheetsCallRaw } = require('../lib/sheetsStore')._test;
  const meta = await sheetsCallRaw('?fields=sheets.properties.title');
  const existing = new Set((meta.sheets || []).map((s) => s.properties.title));
  const missing = ORDER.map((tid) => TABLES[tid].tab).filter((tab) => !existing.has(tab));
  if (missing.length) {
    await sheetsCallRaw(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) }) });
  }
  const qs = new URLSearchParams(); ORDER.forEach((tid) => qs.append('ranges', `'${TABLES[tid].tab}'`));
  const got = await sheetsCallRaw(`/values:batchGet?${qs}`);
  (got.valueRanges || []).forEach((vr, i) => {
    if ((vr.values || []).length > 1) throw new Error(`Tab "${TABLES[ORDER[i]].tab}" already has rows; refusing to overwrite it`);
  });
  await sheetsCallRaw('/values:batchUpdate', { method: 'POST', body: JSON.stringify({
    valueInputOption: 'RAW',
    data: ORDER.map((tid) => ({ range: `'${TABLES[tid].tab}'!A1`, values: toRows(tid, all[tid]) })),
  }) });
}

(async () => {
  const all = flag('--from-airtable') ? await fromAirtable() : opt('--from-csv') ? fromCsv(opt('--from-csv')) : null;
  if (!all) throw new Error('Pass --from-csv <folder> or --from-airtable');
  ORDER.forEach((tid) => console.log(`${TABLES[tid].tab}: ${all[tid].length} rows`));
  if (opt('--out')) {
    fs.mkdirSync(opt('--out'), { recursive: true });
    ORDER.forEach((tid) => fs.writeFileSync(path.join(opt('--out'), `${TABLES[tid].tab}.csv`), toRows(tid, all[tid]).map((r) => r.map(csvCell).join(',')).join('\n') + '\n'));
    console.log(`Wrote CSVs to ${opt('--out')}`);
  }
  if (flag('--write')) { await writeSheet(all); console.log('Filled the Google Sheet'); }
})().catch((e) => { console.error(e.message); process.exit(1); });
