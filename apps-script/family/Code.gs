/**
 * Family hub app: bridge to the Family Hub Google Sheet.
 *
 * Paste this whole file into Extensions > Apps Script of the Family Hub sheet
 * (not the to-do sheet). It lets the family hub app on Vercel read and write
 * this one sheet, read the Family calendar, and read or save kid photos in the
 * "Family photos" Drive folder, without any Google key file. The app sends each
 * request here with a shared secret, and this script does it as you.
 *
 * It only does the requests listed in doPost. Anything else is refused.
 *
 * Setup (once):
 *   1. Choose "setup" in the toolbar's function menu, press Run, allow access.
 *      The execution log shows the secret for Vercel's FAMILY_SCRIPT_SECRET.
 *   2. Deploy > New deployment > Web app. Execute as: Me. Who has access:
 *      Anyone. Copy the web app URL into Vercel's FAMILY_SCRIPT_URL.
 * After you paste a newer version of this file: Deploy > Manage deployments >
 * edit (pencil) > Version: New version > Deploy. The URL stays the same.
 * To make a new secret later, run "newSecret" and update Vercel to match.
 */

var SECRET_KEY = 'FAMILY_APP_SECRET';
var FAMILY_CALENDAR = 'family13973110989919234892@group.calendar.google.com';
var PHOTOS_FOLDER = '1QyZn0N4pnVUhsJ6lNDujmkzyZJCI-5JA'; // "Family photos", one subfolder per child

// Tabs the app may read, and how many rows of each (newest rows are at the bottom).
var READ_TABS = {
  'Supplies': 400, 'Purchases': 3000, 'Kids': 60, 'Highlights': 3000,
  'Trips': 300, 'Family To-dos': 1500, 'Receipts': 3000
};
// Tabs the app may add rows to.
var APPEND_TABS = { 'Purchases': 7, 'Highlights': 8, 'Trips': 5, 'Receipts': 7, 'Kids': 5 };
// Cells the app may change in place (never a cell that holds a formula).
var SET_COLUMNS = { 'Supplies': 'CDEFGHJLMNOPQR', 'Kids': 'ABDE' };

function setup() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty(SECRET_KEY);
  if (!secret) {
    secret = makeSecret_();
    props.setProperty(SECRET_KEY, secret);
  }
  // Touch each service once so Google asks for every permission now.
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cal = CalendarApp.getCalendarById(FAMILY_CALENDAR);
  var folder = DriveApp.getFolderById(PHOTOS_FOLDER);
  Logger.log('Sheet: ' + ss.getName() + '. Calendar found: ' + !!cal + '. Photos folder: ' + folder.getName() + '.');
  Logger.log('Put this in Vercel as FAMILY_SCRIPT_SECRET (keep it private): ' + secret);
}

function newSecret() {
  var secret = makeSecret_();
  PropertiesService.getScriptProperties().setProperty(SECRET_KEY, secret);
  Logger.log('New secret. Update FAMILY_SCRIPT_SECRET in Vercel to: ' + secret);
}

function makeSecret_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function doGet() {
  return reply_(405, { error: 'POST only' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return reply_(400, { error: 'request is not JSON' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty(SECRET_KEY);
  if (!secret || secret.length < 24 || !sameSecret_(String(req.secret || ''), secret)) {
    return reply_(401, { error: 'wrong or missing secret' });
  }
  var p = req.params || {};
  try {
    switch (String(req.action || '')) {
      case 'load': return reply_(200, load_());
      case 'calendar': return reply_(200, { events: events_(Number(p.days) || 14) });
      case 'photos': return reply_(200, { photos: photos_() });
      case 'append': return reply_(200, append_(p.tab, p.rows));
      case 'set': return reply_(200, set_(p.tab, p.row, p.cells, p.expect));
      case 'addSupply': return reply_(200, addSupply_(p.values));
      case 'todoDone': return reply_(200, todoDone_(p.id, p.done));
      case 'savePhoto': return reply_(200, savePhoto_(p.kid, p.data, p.mime));
    }
    return reply_(400, { error: 'this request is not allowed' });
  } catch (err) {
    var text = String(err && err.message || err);
    var busy = /quota|rate limit|429|backend error|internal error|unavailable|timed out|try again|lock/i.test(text);
    return reply_(busy ? 503 : 400, { error: text });
  }
}

/* ---------------- reading ---------------- */

function sheet_(tab) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab);
  if (!sh) throw new Error('tab not found: ' + tab);
  return sh;
}

// Whole tab as shown in the sheet (same text you see), header row first.
function readTab_(tab) {
  var sh = sheet_(tab);
  var last = Math.min(sh.getLastRow(), READ_TABS[tab] + 1);
  var cols = sh.getLastColumn();
  if (last < 1 || cols < 1) return [];
  return sh.getRange(1, 1, last, cols).getDisplayValues();
}

function load_() {
  var tabs = {};
  Object.keys(READ_TABS).forEach(function (t) { tabs[t] = readTab_(t); });
  var events = [];
  try { events = events_(14); } catch (err) { events = null; }
  return { tabs: tabs, events: events, tz: Session.getScriptTimeZone() };
}

function events_(days) {
  days = Math.max(1, Math.min(days, 60));
  var cal = CalendarApp.getCalendarById(FAMILY_CALENDAR);
  if (!cal) throw new Error('Family calendar not found');
  var start = new Date(); start.setHours(0, 0, 0, 0);
  var end = new Date(start.getTime() + days * 864e5);
  var tz = Session.getScriptTimeZone();
  return cal.getEvents(start, end).map(function (ev) {
    var s = ev.isAllDayEvent()
      ? { date: Utilities.formatDate(ev.getAllDayStartDate(), tz, 'yyyy-MM-dd') }
      : { dateTime: Utilities.formatDate(ev.getStartTime(), tz, "yyyy-MM-dd'T'HH:mm:ssXXX") };
    return { summary: ev.getTitle(), start: s };
  });
}

// Newest photo of each child, as a small picture the app can show directly.
function photos_() {
  var cache = CacheService.getScriptCache();
  var out = {};
  var subs = DriveApp.getFolderById(PHOTOS_FOLDER).getFolders();
  while (subs.hasNext()) {
    var f = subs.next();
    var best = null;
    var it = f.searchFiles("mimeType contains 'image/' and trashed = false");
    while (it.hasNext()) {
      var file = it.next();
      if (!best || file.getDateCreated() > best.getDateCreated()) best = file;
    }
    if (!best) continue;
    var key = 'thumb_' + best.getId();
    var data = cache.get(key);
    if (!data) {
      var blob = best.getThumbnail();
      if (!blob) continue;
      data = 'data:' + (blob.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(blob.getBytes());
      if (data.length < 95000) cache.put(key, data, 21600);
    }
    out[f.getName()] = { src: data, id: best.getId() };
  }
  return out;
}

/* ---------------- writing ---------------- */

// Text that starts like a formula is stored as plain text.
function cell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  v = String(v).slice(0, 2000);
  return /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? "'" + v : v;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function append_(tab, rows) {
  var width = APPEND_TABS[tab];
  if (!width) throw new Error('adding rows to that tab is not allowed');
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw new Error('send 1 to 50 rows');
  var clean = rows.map(function (r) {
    var out = [];
    for (var i = 0; i < width; i++) out.push(cell_(r && r[i]));
    return out;
  });
  return withLock_(function () {
    var sh = sheet_(tab);
    var first = lastFilledRow_(sh) + 1;
    sh.getRange(first, 1, clean.length, width).setValues(clean);
    return { firstRow: first, rows: clean.length };
  });
}

// Last row with something in column A (ignores formatted but empty rows).
function lastFilledRow_(sh) {
  var last = sh.getLastRow();
  if (last < 1) return 0;
  var col = sh.getRange(1, 1, last, 1).getValues();
  for (var i = col.length - 1; i >= 0; i--) if (String(col[i][0]) !== '') return i + 1;
  return 0;
}

// Changes cells in one row. cells is a list of { col: 'C', values: [..] }, each run
// starting at that column. Every cell must be in SET_COLUMNS and hold no formula.
function set_(tab, row, cells, expect) {
  var allowed = SET_COLUMNS[tab];
  if (!allowed) throw new Error('changing that tab is not allowed');
  row = Number(row);
  if (!(row >= 2 && row <= 2000)) throw new Error('bad row');
  if (!Array.isArray(cells) || !cells.length || cells.length > 12) throw new Error('bad cells');
  var runs = cells.map(function (c) {
    var col = String(c && c.col || '').toUpperCase();
    var values = c && c.values;
    if (col.length !== 1 || col < 'A' || col > 'Z') throw new Error('bad column');
    if (!Array.isArray(values) || !values.length || values.length > 15) throw new Error('bad values');
    var start = col.charCodeAt(0) - 64;
    for (var i = 0; i < values.length; i++) {
      if (allowed.indexOf(String.fromCharCode(64 + start + i)) < 0) throw new Error('that column cannot be changed here');
    }
    return { start: start, values: values.map(cell_) };
  });
  return withLock_(function () {
    var sh = sheet_(tab);
    // The row must still be the item the app thinks it is.
    if (expect !== undefined && expect !== null && String(sh.getRange(row, 1).getDisplayValue()) !== String(expect)) {
      throw new Error('the sheet changed; reload and try again');
    }
    var ranges = runs.map(function (r) { return sh.getRange(row, r.start, 1, r.values.length); });
    ranges.forEach(function (range) {
      var f = range.getFormulas()[0];
      for (var j = 0; j < f.length; j++) if (f[j]) throw new Error('that cell holds a formula and was left as is');
    });
    ranges.forEach(function (range, k) { range.setValues([runs[k].values]); });
    return { ok: true };
  });
}

// New supply row: the app sends the typed columns; formula columns copy row 2's formulas.
function addSupply_(values) {
  if (!values || typeof values !== 'object') throw new Error('bad values');
  var name = String(values.Item || '').trim();
  if (!name) throw new Error('item name is missing');
  return withLock_(function () {
    var sh = sheet_('Supplies');
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    var names = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).getDisplayValues().map(function (r) { return r[0].toLowerCase(); });
    if (names.indexOf(name.toLowerCase()) >= 0) throw new Error('that item is already on the list');
    var r = lastFilledRow_(sh) + 1;
    var tmpl = sh.getRange(2, 1, 1, head.length);
    var formulas = tmpl.getFormulasR1C1()[0];
    head.forEach(function (h, i) {
      var c = sh.getRange(r, i + 1);
      if (formulas[i]) c.setFormulaR1C1(formulas[i]);
      else if (values[h] !== undefined) c.setValue(cell_(values[h]));
    });
    return { row: r };
  });
}

function todoDone_(id, done) {
  id = String(id || '');
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(id)) throw new Error('bad id');
  return withLock_(function () {
    var sh = sheet_('Family To-dos');
    var data = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    var h = data[0];
    var ci = function (n) { var i = h.indexOf(n); if (i < 0) throw new Error('column missing: ' + n); return i + 1; };
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][0]) === id) {
        sh.getRange(i + 1, ci('Done')).setValue(done === false ? false : true);
        sh.getRange(i + 1, ci('Done at')).setValue(done === false ? '' : new Date().toISOString());
        sh.getRange(i + 1, ci('Synced')).setValue(false);
        return { ok: true };
      }
    }
    throw new Error('to-do not found');
  });
}

// Saves a photo into the child's subfolder of "Family photos".
function savePhoto_(kid, data, mime) {
  kid = String(kid || '').trim();
  var kids = readTab_('Kids').slice(1).map(function (r) { return String(r[0]).trim(); });
  if (!kid || kids.indexOf(kid) < 0) throw new Error('unknown child');
  if (!/^image\/(jpeg|png|webp|heic)$/.test(String(mime))) throw new Error('not a picture');
  var bytes = Utilities.base64Decode(String(data || ''));
  if (!bytes.length || bytes.length > 4500000) throw new Error('picture is empty or too big');
  var root = DriveApp.getFolderById(PHOTOS_FOLDER);
  var it = root.getFoldersByName(kid);
  var folder = it.hasNext() ? it.next() : root.createFolder(kid);
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
  var ext = mime.split('/')[1].replace('jpeg', 'jpg');
  var file = folder.createFile(Utilities.newBlob(bytes, mime, kid + ' ' + stamp + '.' + ext));
  return { id: file.getId() };
}

/* ---------------- helpers ---------------- */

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
