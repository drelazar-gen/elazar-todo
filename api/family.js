// The family hub's one serverless function (the Hobby plan allows 12 in all).
// /api/family?a=login | logout | data | write | scan
const handlers = {
  login: require('../lib/family/login'),
  logout: require('../lib/family/logout'),
  data: require('../lib/family/data'),
  write: require('../lib/family/write'),
  scan: require('../lib/family/scan'),
};

module.exports = async (req, res) => {
  const h = handlers[String((req.query && req.query.a) || '')];
  if (!h) return res.status(404).json({ ok: false, error: 'Not found' });
  return h(req, res);
};
