// A read-only check of the Google Sheets setup, for use before switching the
// list over. Open /api/sheets-check while logged in. It never shows the
// script address or the secret, and it changes nothing: it only asks the
// sheet for its tab names.
const { isAuthenticated } = require('../lib/auth');
const { TABLES } = require('../lib/sheetsSchema');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function checkUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return [false, 'GOOGLE_SCRIPT_URL is not set in Vercel, or the app was not redeployed after you added it.'];
  if (!/^https:\/\/script\.google\.com\//.test(url)) return [false, 'GOOGLE_SCRIPT_URL is set, but it does not start with https://script.google.com/. Paste the Web app URL from Apps Script\'s Deploy screen.'];
  if (/\/dev$/.test(url)) return [false, 'GOOGLE_SCRIPT_URL ends in /dev, which is the test address. Use the Web app URL that ends in /exec.'];
  if (!/\/exec$/.test(url)) return [false, 'GOOGLE_SCRIPT_URL should end in /exec. Copy the whole Web app URL again.'];
  if (url !== String(raw)) return [true, 'GOOGLE_SCRIPT_URL looks right (it had extra spaces around it, which the app ignores).'];
  return [true, 'GOOGLE_SCRIPT_URL looks right.'];
}

function checkSecret(raw) {
  const secret = String(raw || '').trim();
  if (!secret) return [false, 'GOOGLE_SCRIPT_SECRET is not set in Vercel, or the app was not redeployed after you added it.'];
  if (/\s/.test(secret) || /vercel|google_script|secret/i.test(secret)) {
    return [false, 'GOOGLE_SCRIPT_SECRET looks like the whole log line. Edit it in Vercel so it holds only the long code of letters and numbers at the end of that line.'];
  }
  if (!/^[0-9a-f]{64}$/.test(secret)) return [false, `GOOGLE_SCRIPT_SECRET is ${secret.length} characters, but the script makes a 64-character code of digits and the letters a to f. Copy just that code from the Apps Script log.`];
  return [true, 'GOOGLE_SCRIPT_SECRET is the right shape.'];
}

async function checkBridge() {
  const { sheetsCallRaw } = require('../lib/sheetsStore')._test;
  try {
    const meta = await sheetsCallRaw('?fields=sheets.properties.title');
    const tabs = (meta.sheets || []).map((s) => s.properties.title);
    const wanted = Object.values(TABLES).map((t) => t.tab);
    const missing = wanted.filter((t) => !tabs.includes(t));
    const note = missing.length === wanted.length
      ? 'The list\'s four tabs are not there yet; they get added when your list is copied in.'
      : missing.length ? `Missing tab(s): ${missing.join(', ')}.` : 'All four of the list\'s tabs are there.';
    return [true, `The app reached your sheet through the script. Tabs it found: ${tabs.join(', ') || 'none'}. ${note}`];
  } catch (e) {
    const m = String(e.message || e);
    if (/\(401\)/.test(m)) return [false, 'The script answered but refused the secret. The secret in Vercel does not match the one in the Apps Script log. Copy it again, save, and redeploy.'];
    if (/did not answer with data/.test(m)) return [false, 'The script address did not answer with data. In Apps Script, check Deploy > Manage deployments: it should be a Web app, Execute as Me, Who has access Anyone.'];
    if (/Google Sheets API under Services|Sheets is not defined/i.test(m)) return [false, 'The script runs, but the Google Sheets API is not added under Services in Apps Script.'];
    return [false, `The script could not be reached: ${m}`];
  }
}

module.exports = async (req, res) => {
  if (!isAuthenticated(req)) {
    res.status(401).send('Log in to your to-do list first, then open this page again.');
    return;
  }
  const store = String(process.env.DATA_STORE || '').toLowerCase() === 'sheets'
    ? [true, 'DATA_STORE is "sheets": the list is running on Google Sheets.']
    : [true, 'DATA_STORE is not set: your list is still running on Airtable, as it should until the copy is done.'];
  const url = checkUrl(process.env.GOOGLE_SCRIPT_URL);
  const secret = checkSecret(process.env.GOOGLE_SCRIPT_SECRET);
  const bridge = url[0] && secret[0] ? await checkBridge() : [false, 'Not tried yet: fix the setting(s) above first.'];
  const rows = [store, url, secret, bridge];
  const allGood = rows.every((r) => r[0]);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sheets setup check</title>
<body style="font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px">
<h2>${allGood ? 'Google Sheets setup: all good' : 'Google Sheets setup: something to fix'}</h2>
<ul style="list-style:none;padding:0">${rows.map(([ok, text]) => `<li style="margin:10px 0">${ok ? '✅' : '❌'} ${esc(text)}</li>`).join('')}</ul>
<p style="color:#666">This page only reads. It never shows your script address or secret.</p></body>`);
};
