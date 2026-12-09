// Vercel serverless function. Everything lives in Upstash Redis, split so that coaches
// saving different things at the same time never clash:
//   gu:season, gu:coaches, gu:modules  one JSON value each, with a revision number (gu:rev:<name>)
//   gu:avail                           hash, field "<date>|<coachId>" -> yes | maybe | no
//   gu:plans                           hash, field "<date>" -> JSON plan, revisions in gu:planrev
//   gu:history                         the last 50 overwritten values, as an undo safety net
//
//   GET  /api/data                                          -> { season, coaches, modules, avail, plans }
//   POST /api/data { action:'avail', date, coachId, value } -> { ok }    (value null clears it)
//   POST /api/data { action:'doc', name, rev, data }        -> { rev }   (409 if rev is stale)
//   POST /api/data { action:'plan', date, rev, plan }       -> { rev }   (plan null deletes; 409 if stale)
// No login: anyone with the link can read and write. Env: the Upstash REST URL/token that the
// Vercel Marketplace integration sets (KV_REST_API_* or UPSTASH_REDIS_REST_*).

const DOCS = { season: 'gu:season', coaches: 'gu:coaches', modules: 'gu:modules' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9-]{1,40}$/;

// Compare-and-set in one step, so two saves can't both win.
// KEYS: value key (or hash), revision key (or hash), history list. ARGV: expected rev, new value ('' deletes), hash field or ''.
const CAS = `
local f = ARGV[3]
local rev, cur
if f == '' then rev = tonumber(redis.call('GET', KEYS[2]) or '0'); cur = redis.call('GET', KEYS[1])
else rev = tonumber(redis.call('HGET', KEYS[2], f) or '0'); cur = redis.call('HGET', KEYS[1], f) end
if rev ~= tonumber(ARGV[1]) then return {0, rev} end
if cur then redis.call('LPUSH', KEYS[3], (f == '' and KEYS[1] or f) .. ' ' .. cur); redis.call('LTRIM', KEYS[3], 0, 49) end
if f == '' then redis.call('SET', KEYS[1], ARGV[2]); redis.call('SET', KEYS[2], rev + 1)
elseif ARGV[2] == '' then redis.call('HDEL', KEYS[1], f); redis.call('HSET', KEYS[2], f, rev + 1)
else redis.call('HSET', KEYS[1], f, ARGV[2]); redis.call('HSET', KEYS[2], f, rev + 1) end
return {1, rev + 1}`;

function redisConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function redis(cfg, path, body) {
  const r = await fetch(cfg.url + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('Storage error ' + r.status);
  return r.json();
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const pairs = arr => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1]; return o; };
const parse = s => { try { return JSON.parse(s); } catch (e) { return null; } };

const str = (v, max) => typeof v === 'string' && v.length <= max;
const VALID = {
  season: d => d && DATE.test(d.start) && DATE.test(d.end) && Array.isArray(d.removed) && Array.isArray(d.festivals) &&
    d.removed.concat(d.festivals).every(x => DATE.test(x)),
  coaches: d => Array.isArray(d) && d.length <= 50 && d.every(c => c && ID.test(c.id) && str(c.name, 60) && c.name.trim()),
  modules: d => Array.isArray(d) && d.length <= 300 && d.every(m => m && ID.test(m.id) && str(m.title, 120) && m.title.trim() &&
    str(m.desc || '', 2000) && Number.isInteger(m.mins) && m.mins >= 1 && m.mins <= 90)
};
const validPlan = p => p && Array.isArray(p.blocks) && p.blocks.length <= 40 &&
  p.blocks.every(b => b && ID.test(b.moduleId) && Number.isInteger(b.mins) && b.mins >= 1 && b.mins <= 90) &&
  (p.lead == null || ID.test(p.lead)) && str(p.editedBy || '', 40);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const cfg = redisConfig();
  if (!cfg) return res.status(500).json({ error: 'Storage is not connected. Add Upstash Redis to this Vercel project.' });

  try {
    if (req.method === 'GET') {
      const out = await redis(cfg, '/pipeline', [
        ['GET', DOCS.season], ['GET', 'gu:rev:season'],
        ['GET', DOCS.coaches], ['GET', 'gu:rev:coaches'],
        ['GET', DOCS.modules], ['GET', 'gu:rev:modules'],
        ['HGETALL', 'gu:avail'], ['HGETALL', 'gu:plans'], ['HGETALL', 'gu:planrev']
      ]);
      const r = out.map(x => x.result);
      const doc = i => ({ rev: Number(r[i + 1] || 0), data: r[i] ? parse(r[i]) : null });
      const plans = {}, revs = pairs(r[8]);
      for (const [date, v] of Object.entries(pairs(r[7]))) plans[date] = { rev: Number(revs[date] || 0), data: parse(v) };
      // a deleted plan keeps its revision, so the next save has to know about the delete
      for (const [date, v] of Object.entries(revs)) if (!plans[date]) plans[date] = { rev: Number(v), data: null };
      return res.status(200).json({ season: doc(0), coaches: doc(2), modules: doc(4), avail: pairs(r[6]), plans });
    }

    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }); }

    let body;
    try { body = await readBody(req); } catch (e) { return res.status(400).json({ error: 'Body is not JSON' }); }

    if (body.action === 'avail') {
      if (!DATE.test(body.date || '') || !ID.test(body.coachId || '')) return res.status(400).json({ error: 'Bad date or coach' });
      const field = body.date + '|' + body.coachId;
      if (body.value == null) await redis(cfg, '', ['HDEL', 'gu:avail', field]);
      else if (['yes', 'maybe', 'no'].includes(body.value)) await redis(cfg, '', ['HSET', 'gu:avail', field, body.value]);
      else return res.status(400).json({ error: 'Answer must be yes, maybe or no' });
      return res.status(200).json({ ok: true });
    }

    let keys, value, field;
    if (body.action === 'doc') {
      if (!DOCS[body.name]) return res.status(400).json({ error: 'Unknown document' });
      if (!VALID[body.name](body.data)) return res.status(400).json({ error: 'That ' + body.name + ' data is not valid' });
      keys = [DOCS[body.name], 'gu:rev:' + body.name]; value = JSON.stringify(body.data); field = '';
    } else if (body.action === 'plan') {
      if (!DATE.test(body.date || '')) return res.status(400).json({ error: 'Bad date' });
      if (body.plan !== null && !validPlan(body.plan)) return res.status(400).json({ error: 'That plan is not valid' });
      keys = ['gu:plans', 'gu:planrev']; value = body.plan === null ? '' : JSON.stringify(body.plan); field = body.date;
    } else {
      return res.status(400).json({ error: 'Unknown action' });
    }
    const { result } = await redis(cfg, '', ['EVAL', CAS, 3, ...keys, 'gu:history', String(Number(body.rev) || 0), value, field]);
    if (!result[0]) return res.status(409).json({ error: 'Changed by someone else', rev: result[1] });
    return res.status(200).json({ rev: result[1] });
  } catch (e) {
    return res.status(502).json({ error: e.message || 'Storage error' });
  }
};
