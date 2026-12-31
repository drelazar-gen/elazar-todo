// Calls the family hub's Apps Script bridge (apps-script/family/Code.gs),
// which runs as the sheet's owner. No Google key file is needed.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function familyBridge(action, params = {}) {
  const url = String(process.env.FAMILY_SCRIPT_URL || '').trim();
  const secret = String(process.env.FAMILY_SCRIPT_SECRET || '').trim();
  if (!url) throw new Error('FAMILY_SCRIPT_URL env var is not set');
  if (secret.length < 24) throw new Error('FAMILY_SCRIPT_SECRET env var is missing or too short');
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, action, params }),
    });
    const text = await res.text();
    let reply;
    try { reply = JSON.parse(text); } catch (e) {
      lastErr = new Error(`the family bridge did not answer with data (${res.status}); check its deployment is set to "Anyone"`);
      if (res.status < 500) break;
      await sleep(600 * 2 ** attempt);
      continue;
    }
    const status = Number(reply.status) || 502;
    if (status >= 200 && status < 300) return reply.body || {};
    lastErr = new Error((reply.body && reply.body.error) || `family bridge error ${status}`);
    lastErr.status = status;
    if (status !== 503) break;
    await sleep(600 * 2 ** attempt);
  }
  throw lastErr;
}

module.exports = { familyBridge };
