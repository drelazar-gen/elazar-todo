// Changes to the family hub. Each kind of change maps to one request of the
// Apps Script bridge, which checks again which tabs and cells may change.
const { isFamilyAuthenticated, readBody } = require('../../lib/familyAuth');
const { familyBridge } = require('../../lib/familyBridge');

const OPS = {
  append: (b) => ['append', { tab: b.tab, rows: b.rows }],
  set: (b) => ['set', { tab: b.tab, row: b.row, cells: b.cells, expect: b.expect }],
  addSupply: (b) => ['addSupply', { values: b.values }],
  todoDone: (b) => ['todoDone', { id: b.id, done: b.done }],
  savePhoto: (b) => ['savePhoto', { kid: b.kid, data: b.data, mime: b.mime }],
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isFamilyAuthenticated(req)) return res.status(401).json({ ok: false, error: 'Not signed in' });
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  const body = readBody(req);
  const op = OPS[body.op];
  if (!op) return res.status(400).json({ ok: false, error: 'Unknown change' });
  try {
    const [action, params] = op(body);
    res.status(200).json({ ok: true, ...(await familyBridge(action, params)) });
  } catch (err) {
    console.error('family write', body.op, err);
    const msg = err.status && err.status < 500 ? err.message : 'That change did not save. Try again in a moment.';
    res.status(err.status && err.status < 500 ? 400 : 502).json({ ok: false, error: msg });
  }
};
