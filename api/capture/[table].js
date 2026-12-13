// Where the Chrome capture extension saves what it reads in WhatsApp and
// Google Messages. It used to write straight to Airtable with an Airtable
// token; now it writes here, and this saves to whichever storage the app
// uses (Google Sheets when DATA_STORE=sheets).
//
// It accepts the same request bodies the extension already sends to
// Airtable, so the extension only changes its address and its key. It is
// deliberately narrow: it can only
//   - save or update a message finding (Heartbeat Findings, matched on Finding ID)
//   - stamp the extension's own "status_..." row in Items
//   - answer the extension's "Test connection" button
// and nothing else. It cannot read, change or delete to-do items.
//
// The extension sends "Authorization: Bearer <CAPTURE_KEY>", where
// CAPTURE_KEY is a long random value set in Vercel and in the extension's
// Options page.

const crypto = require('crypto');
const { captureFetch } = require('../../lib/airtable');

const ITEMS = 'tbl5YWY1ZJkyQFqwA';
const FINDINGS = 'tblmmZ3d2aXGxz9Xw';
const FINDING_KEY = 'fldGtoqozYPr3bhoL';
const ITEM_ID = 'fldrkj40W6BEqo7t7';
const FINDING_FIELDS = new Set([
  FINDING_KEY,
  'fldvUGVp7u4pMrBCy', // Source
  'fld7W7fD2mlM9CO3I', // Summary
  'fldjvkxgXdiOOCTkH', // Detail
  'fldtlhhgTksnM9Enj', // Suggested Section
  'fldVvf0yUXUm2bNMM', // Suggested Urgent
  'fldtOHB8lPRkjDd63', // Found At
]);
const STATUS_FIELDS = new Set([ITEM_ID, 'fld25jJR1AMopuNxi', 'fldALdjmUxHFSSzFG', 'fldKgBZtCvn17zSTz']);
const MAX_TEXT = 5000;
const DETAIL = 'fldjvkxgXdiOOCTkH';
const SUMMARY = 'fld7W7fD2mlM9CO3I';

// Messages that are never saved, so they never reach the sheet at all:
// one-time sign-in or verification codes (they are secrets and never a
// to-do), and Elazar's own outgoing messages ("You: ..."). The extension
// treats a skipped message as saved, so it won't keep retrying it.
const CODE_WORDS = /\b(verification|security|secure|one[- ]?time|login|log[- ]in|sign[- ]?in|confirmation|access|authentication|auth|passcode|otp|2fa|mfa)\b[^\n]{0,40}\b(code|pin|passcode)\b|\b(code|passcode|pin)\b[^\n]{0,12}\b(is|:)\s*[A-Z]{0,2}-?\d{4,8}\b|\b[A-Z]{0,2}-?\d{4,8}\b[^\n]{0,6}\bis your\b|\b(do not|don't|never) share\b[^\n]{0,30}\bcode\b|\b[A-Za-z]{2,20} code:?\s*[A-Z]{0,2}-?\d{4,8}\b[^\n]{0,40}\b(share|expires?|valid)\b/i;
const HAS_DIGITS = /\d{4,8}/;

function previewOf(fields) {
  const detail = String(fields[DETAIL] || '');
  const m = detail.match(/Preview text: "([\s\S]*)"/);
  return m ? m[1] : '';
}

function shouldSkipFinding(fields) {
  const preview = previewOf(fields).trim();
  if (/^you:/i.test(preview)) return 'own message';
  const text = `${preview}\n${fields[SUMMARY] || ''}`;
  if (CODE_WORDS.test(text) && HAS_DIGITS.test(text)) return 'verification code';
  return null;
}

function authorized(req) {
  const key = process.env.CAPTURE_KEY || '';
  if (key.length < 24) return false; // refuse to run with no key or a weak one
  const header = String((req.headers && req.headers.authorization) || '');
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(a, b);
}

function fail(res, status, message) {
  res.status(status).json({ error: { type: 'CAPTURE_REFUSED', message } });
}

function cleanRecords(body, allowedFields, mergeField, check) {
  const up = body && body.performUpsert && body.performUpsert.fieldsToMergeOn;
  if (!Array.isArray(up) || up.length !== 1 || up[0] !== mergeField) return null;
  const records = Array.isArray(body.records) ? body.records : [];
  if (!records.length || records.length > 10) return null;
  const out = [];
  for (const r of records) {
    const fields = (r && r.fields) || {};
    if (r.id) return null;
    const keys = Object.keys(fields);
    if (!keys.includes(mergeField) || keys.some((k) => !allowedFields.has(k))) return null;
    for (const k of keys) {
      const v = fields[k];
      if (typeof v === 'string' && v.length > MAX_TEXT) return null;
      if (v !== null && typeof v === 'object') return null;
    }
    if (check && !check(fields)) return null;
    out.push({ fields });
  }
  return out;
}

const handler = async (req, res) => {
  if (!authorized(req)) return fail(res, 401, 'Missing or wrong capture key');
  const table = req.query && req.query.table;
  try {
    if (req.method === 'GET' && table === FINDINGS) {
      // The extension's "Test connection" button. Proves the key works and
      // storage is reachable, without handing back anything stored.
      await captureFetch(`/${FINDINGS}?maxRecords=1&returnFieldsByFieldId=true`);
      res.status(200).json({ records: [] });
      return;
    }
    if (req.method !== 'PATCH') return fail(res, 405, 'Only saving is allowed here');

    let body = req.body;
    if (!body || typeof body === 'string') {
      try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; }
    }

    let records = null;
    if (table === FINDINGS) {
      records = cleanRecords(body, FINDING_FIELDS, FINDING_KEY);
      if (records) {
        records = records.filter((r) => !shouldSkipFinding(r.fields));
        if (!records.length) { res.status(200).json({ records: [], skipped: true }); return; }
      }
    }
    else if (table === ITEMS) {
      records = cleanRecords(body, STATUS_FIELDS, ITEM_ID, (f) => /^status_[a-z_]{1,40}$/.test(String(f[ITEM_ID])));
    }
    if (!records) return fail(res, 400, 'This request is not one the capture extension makes');

    const result = await captureFetch(`/${table}`, {
      method: 'PATCH',
      body: JSON.stringify({ performUpsert: { fieldsToMergeOn: [table === FINDINGS ? FINDING_KEY : ITEM_ID] }, records, returnFieldsByFieldId: true }),
    });
    res.status(200).json({ records: (result.records || []).map((r) => ({ id: r.id })) });
  } catch (err) {
    fail(res, 500, 'Saving failed');
    console.error('[capture]', err);
  }
};

module.exports = handler;
module.exports.shouldSkipFinding = shouldSkipFinding;
