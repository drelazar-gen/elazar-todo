// Reads the family hub: sheet tabs and Family calendar (default), or kid photos (?part=photos).
const { isFamilyAuthenticated } = require('../../lib/familyAuth');
const { familyBridge } = require('../../lib/familyBridge');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isFamilyAuthenticated(req)) return res.status(401).json({ ok: false, error: 'Not signed in' });
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  try {
    const part = String((req.query && req.query.part) || '');
    if (part === 'photos') return res.status(200).json({ ok: true, ...(await familyBridge('photos')) });
    const data = await familyBridge('load');
    res.status(200).json({ ok: true, ...data, scan: !!process.env.ANTHROPIC_API_KEY });
  } catch (err) {
    console.error('family data', err);
    res.status(502).json({ ok: false, error: 'Could not read the Family Hub sheet right now.' });
  }
};
