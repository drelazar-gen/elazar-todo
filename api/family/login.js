const { createFamilyCookie, samePassword, readBody } = require('../../lib/familyAuth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const expected = process.env.FAMILY_PASSWORD;
  if (!expected) return res.status(500).json({ ok: false, error: 'The family password is not set up yet (FAMILY_PASSWORD).' });
  const body = readBody(req);
  if (!body.password || !samePassword(body.password, expected)) {
    await new Promise((r) => setTimeout(r, 600));
    return res.status(401).json({ ok: false, error: 'Wrong password' });
  }
  res.setHeader('Set-Cookie', createFamilyCookie());
  res.status(200).json({ ok: true });
};
