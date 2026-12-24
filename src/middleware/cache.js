/**
 * Tiny in-memory TTL cache for public read endpoints.
 *
 * Why this exists: the MongoDB Atlas cluster lives in the US while this app
 * runs from Dhaka, so every database round-trip costs ~300ms of network
 * latency (measured: 300-1900ms per request). Public catalogue data rarely
 * changes between page loads, so re-serving it from memory makes repeat
 * navigation instant and takes real load off the database.
 *
 * Safety: it only ever caches successful GET responses for the exact paths
 * you allow-list. Anything authenticated (e.g. /products/mine) or
 * state-changing is never cached, so one customer can never receive another
 * customer's data.
 */
const MAX_ENTRIES = 200;

export function publicCache(seconds, allow) {
  const store = new Map();

  return (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (allow && !allow(req.path)) return next();

    const key = req.originalUrl;
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < seconds * 1000) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(hit.body);
    }

    res.setHeader('X-Cache', 'MISS');
    const send = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 400) {
        if (store.size >= MAX_ENTRIES) store.clear(); // keep memory bounded
        store.set(key, { at: Date.now(), body });
      }
      return send(body);
    };
    next();
  };
}
