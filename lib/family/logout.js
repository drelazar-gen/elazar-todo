const { clearFamilyCookie } = require('../familyAuth');

module.exports = async (req, res) => {
  res.setHeader('Set-Cookie', clearFamilyCookie());
  res.status(200).json({ ok: true });
};
