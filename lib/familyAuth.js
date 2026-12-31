// Sign-in for the family hub (/family). Separate from the to-do list's sign-in:
// the family password (FAMILY_PASSWORD) opens only the family hub, never the
// to-do list. Someone already signed in to the to-do list can open the hub too.
const crypto = require('crypto');
const { isAuthenticated } = require('./auth');

const COOKIE_NAME = 'family';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // 180 days, so phones stay signed in

// A different key from the to-do cookie, so a family cookie can never pass as a to-do one.
function key() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  return crypto.createHmac('sha256', secret).update('family-hub-cookie-v1').digest();
}

function sign(payload) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', key()).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = Buffer.from(crypto.createHmac('sha256', key()).update(b64).digest('base64url'));
  const got = Buffer.from(sig || '');
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (payload.scope !== 'family' || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

function createFamilyCookie() {
  const token = sign({ scope: 'family', exp: Date.now() + MAX_AGE_SECONDS * 1000 });
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SECONDS}`;
}

function clearFamilyCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

function isFamilyAuthenticated(req) {
  if (verify(readCookie(req, COOKIE_NAME))) return true;
  try { return isAuthenticated(req); } catch (e) { return false; }
}

function samePassword(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readBody(req) {
  let body = req.body;
  if (!body || typeof body === 'string') {
    try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; }
  }
  return body;
}

module.exports = { createFamilyCookie, clearFamilyCookie, isFamilyAuthenticated, samePassword, readBody };
