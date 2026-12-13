/**
 * Elazar's to-do list: Google Sheets bridge.
 *
 * Paste this whole file into Extensions > Apps Script of the to-do sheet.
 * It lets the to-do app (on Vercel) read and write this one sheet without any
 * Google key file: the app sends each Sheets request here with a shared
 * secret, and this script makes it as the sheet's owner.
 *
 * It only does the five kinds of request the app makes, only on this sheet:
 *   read whole tabs, add rows at the bottom, write cells, list the tab names,
 *   and add a missing tab. Anything else is refused.
 *
 * Setup (once):
 *   1. Services (the + beside "Services" on the left) > Google Sheets API > Add.
 *   2. Choose "setup" in the toolbar's function menu, press Run, allow access.
 *      The execution log shows the secret for Vercel's GOOGLE_SCRIPT_SECRET.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access:
 *      Anyone. Copy the web app URL into Vercel's GOOGLE_SCRIPT_URL.
 * To make a new secret later, run "newSecret" and update Vercel to match.
 */

var SECRET_KEY = 'APP_SECRET';

function setup() {
  if (typeof Sheets === 'undefined') {
    throw new Error('Add the Google Sheets API under Services first (step 1), then run setup again.');
  }
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty(SECRET_KEY);
  if (!secret) {
    secret = makeSecret_();
    props.setProperty(SECRET_KEY, secret);
  }
  var id = SpreadsheetApp.getActiveSpreadsheet().getId();
  var tabs = Sheets.Spreadsheets.get(id, { fields: 'sheets.properties.title' }).sheets || [];
  Logger.log('Bridge is ready. This sheet has ' + tabs.length + ' tab(s).');
  Logger.log('Put this in Vercel as GOOGLE_SCRIPT_SECRET (keep it private): ' + secret);
}

function newSecret() {
  var secret = makeSecret_();
  PropertiesService.getScriptProperties().setProperty(SECRET_KEY, secret);
  Logger.log('New secret. Update GOOGLE_SCRIPT_SECRET in Vercel to: ' + secret);
}

function makeSecret_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function doGet() {
  return reply_(405, { error: { message: 'POST only' } });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return reply_(400, { error: { message: 'request is not JSON' } });
  }
  var secret = PropertiesService.getScriptProperties().getProperty(SECRET_KEY);
  if (!secret || secret.length < 24 || !sameSecret_(String(req.secret || ''), secret)) {
    return reply_(401, { error: { message: 'wrong or missing secret' } });
  }
  var id = SpreadsheetApp.getActiveSpreadsheet().getId();
  var method = String(req.method || 'GET');
  var path = String(req.path || '');
  var body = req.body || null;
  if (/\.\.|#|\\/.test(path)) return reply_(400, { error: { message: 'bad path' } });

  try {
    var m;
    // Read whole tabs
    if (method === 'GET' && path.indexOf('/values:batchGet?') === 0) {
      var q = parseQuery_(path.slice(path.indexOf('?') + 1));
      var ranges = q.ranges || [];
      if (!ranges.length) return reply_(400, { error: { message: 'no ranges' } });
      return reply_(200, Sheets.Spreadsheets.Values.batchGet(id, {
        ranges: ranges,
        valueRenderOption: (q.valueRenderOption || ['UNFORMATTED_VALUE'])[0],
        majorDimension: 'ROWS'
      }));
    }
    // Add rows at the bottom of a tab, stored exactly as sent
    m = path.match(/^\/values\/([^?:]+):append\?valueInputOption=RAW&insertDataOption=INSERT_ROWS$/);
    if (method === 'POST' && m && body && body.values) {
      var range = decodeURIComponent(m[1]);
      return reply_(200, Sheets.Spreadsheets.Values.append({ values: body.values }, id, range, {
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS'
      }));
    }
    // Write individual cells, stored exactly as sent
    if (method === 'POST' && path === '/values:batchUpdate' && body && body.data) {
      return reply_(200, Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'RAW', data: body.data }, id));
    }
    // List the tab names
    if (method === 'GET' && path === '?fields=sheets.properties.title') {
      return reply_(200, Sheets.Spreadsheets.get(id, { fields: 'sheets.properties.title' }));
    }
    // Add missing tabs (nothing else is allowed here)
    if (method === 'POST' && path === ':batchUpdate' && body && body.requests && body.requests.length) {
      var onlyAdd = body.requests.every(function (r) {
        return Object.keys(r).length === 1 && r.addSheet && r.addSheet.properties && r.addSheet.properties.title;
      });
      if (!onlyAdd) return reply_(400, { error: { message: 'only adding tabs is allowed' } });
      return reply_(200, Sheets.Spreadsheets.batchUpdate({ requests: body.requests }, id));
    }
    return reply_(400, { error: { message: 'this request is not allowed' } });
  } catch (err) {
    var text = String(err && err.message || err);
    var busy = /quota|rate limit|429|backend error|internal error|unavailable|timed out|try again/i.test(text);
    return reply_(busy ? 503 : 400, { error: { message: text } });
  }
}

function parseQuery_(qs) {
  var out = {};
  qs.split('&').forEach(function (pair) {
    if (!pair) return;
    var i = pair.indexOf('=');
    var k = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
    var v = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    (out[k] = out[k] || []).push(v);
  });
  return out;
}

function sameSecret_(a, b) {
  var ha = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a);
  var hb = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b);
  var diff = 0;
  for (var i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

function reply_(status, body) {
  return ContentService.createTextOutput(JSON.stringify({ status: status, body: body }))
    .setMimeType(ContentService.MimeType.JSON);
}
