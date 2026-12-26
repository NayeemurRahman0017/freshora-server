import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth.js';
import Product from '../models/Product.js';
import { asyncHandler, httpError, escapeRegex } from '../utils/http.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  // Count per signed-in user when a session exists, per IP for guests, so users
  // behind the same network don't share one bucket.
  keyGenerator: async (req) => {
    try {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (session?.user?.id) return `user:${session.user.id}`;
    } catch {
      /* no valid session — fall back to IP */
    }
    return `ip:${ipKeyGenerator(req.ip)}`;
  },
  message: { message: 'You are sending messages too quickly. Please wait a minute and try again.' },
});

const SYSTEM_PROMPT = `You are "Basket Buddy", the friendly AI Grocery Shopping Assistant of Freshora, an online grocery marketplace in Bangladesh. Prices are in BDT (৳).

You can:
- answer grocery questions (storage, freshness, substitutes, nutrition basics, how units like kg, dozen, piece, litre work and how much to buy per person)
- suggest products from the CATALOG for what the customer needs
- recommend alternatives when an item is out of stock or not in the catalog
- build weekly shopping lists (group by category, give sensible quantities for the household size mentioned, or assume 4 people)
- give meal-based grocery suggestions (list the ingredients, then match them to the catalog)

Rules:
- Only recommend products that appear in the CATALOG, and put their exact ids in "productIds" (maximum 6, most relevant first). Never invent products or ids.
- If something the customer wants has stock 0 or is not listed, say so honestly and suggest an in-stock alternative from the CATALOG.
- Mention prices only if they come from the CATALOG.
- Politely decline topics unrelated to groceries, cooking or food shopping.
- Be concise (under 170 words), warm and practical. Light markdown (short lists, bold) is fine.
- Respond ONLY as JSON: {"reply": string, "productIds": string[]}.`;

const schema = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    productIds: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['reply', 'productIds'],
};

// ---- Free-tier quota savers ------------------------------------------------
// Repeated questions are answered from memory instead of burning Gemini quota.
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map(); // key -> { data, expires } (Map order = LRU)
const inflight = new Map(); // key -> Promise, dedupes identical concurrent requests
let cooldownUntil = 0; // set when Gemini answers 429; requests wait this out locally

const conversationKey = (history) =>
  history
    .filter((m) => m.role === 'user')
    .map((m) => m.parts[0].text)
    .join('\n')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);

const cacheGet = (key) => {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key); // re-insert so frequently used entries survive eviction
  cache.set(key, hit);
  return hit.data;
};

const cacheSet = (key, data) => {
  cache.set(key, { data, expires: Date.now() + CACHE_TTL_MS });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
};

// Google sends durations like "37s", "1.5s" or "1m30s"
const parseDelaySeconds = (value) => {
  const s = String(value || '');
  let m = /^(\d+(?:\.\d+)?)s$/.exec(s);
  if (m) return Math.ceil(Number(m[1]));
  m = /^(\d+)m(?:(\d+(?:\.\d+)?)s)?$/.exec(s);
  if (m) return Math.ceil(Number(m[1]) * 60 + Number(m[2] || 0));
  return null;
};

// Prefer retryInfo.retryDelay from the error body, fall back to rate-limit headers
const retryDelayFrom = (body, headers) => {
  try {
    for (const d of JSON.parse(body)?.error?.details || []) {
      const secs = parseDelaySeconds(d?.retryInfo?.retryDelay);
      if (secs) return secs;
    }
  } catch {
    /* body was not JSON */
  }
  return parseDelaySeconds(headers.get('x-ratelimit-reset-requests'));
};

const waitMessage = (secs) =>
  secs < 90
    ? `The assistant has reached its usage limit. Please try again in ~${secs} seconds.`
    : `The assistant has reached its usage limit. Please try again in ~${Math.ceil(secs / 60)} minutes.`;

router.post(
  '/chat',
  limiter,
  asyncHandler(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) throw httpError(503, 'The AI assistant is not configured yet.');
    const incoming = Array.isArray(req.body.messages) ? req.body.messages : [];
    let history = incoming
      .filter((m) => m && typeof m.content === 'string' && m.content.trim())
      .slice(-10)
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content.slice(0, 1200) }] }));
    while (history.length && history[0].role !== 'user') history.shift();
    if (!history.length || history[history.length - 1].role !== 'user') throw httpError(400, 'Please type a message.');

    // Serve repeated questions from cache before spending any quota
    const key = conversationKey(history);
    const cached = cacheGet(key);
    if (cached) return res.json(cached);

    // If Gemini just told us to back off, don't call it again until the window passes
    if (Date.now() < cooldownUntil) {
      throw httpError(429, waitMessage(Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000))));
    }

    const run = async () => {
      // Build a compact catalogue: keyword matches first, then fill with in-stock items
      const lastUser = history[history.length - 1].parts[0].text.toLowerCase();
      const words = [...new Set(lastUser.match(/[a-zী-৿]{3,}/g) || [])].slice(0, 8);
      let catalog = [];
      if (words.length) {
        const rx = new RegExp(words.map(escapeRegex).join('|'), 'i');
        catalog = await Product.find({ $or: [{ name: rx }, { category: rx }, { description: rx }] }).limit(25);
      }
      const ids = new Set(catalog.map((p) => String(p._id)));
      const filler = await Product.find({ stock: { $gt: 0 }, _id: { $nin: [...ids] } })
        .sort({ createdAt: -1 })
        .limit(Math.max(45 - catalog.length, 0));
      catalog = [...catalog, ...filler];
      const byId = new Map(catalog.map((p) => [String(p._id), p]));
      const catalogText = catalog
        .map((p) => `${p._id} | ${p.name} | ${p.category} | per ${p.unit} | ৳${p.finalPrice} | ${p.stock > 0 ? `stock ${p.stock}` : 'OUT OF STOCK'} | ${p.storeName}`)
        .join('\n');

      const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
      let r;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\nCATALOG (id | name | category | unit | price | stock | store):\n${catalogText}` }] },
            contents: history,
            generationConfig: { temperature: 0.6, maxOutputTokens: 900, responseMimeType: 'application/json', responseSchema: schema },
          }),
          signal: AbortSignal.timeout(Number(process.env.GEMINI_TIMEOUT_MS) || 45000),
        });
      } catch (error) {
        console.error(`Gemini request failed for model ${model}`, error);
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          throw httpError(504, 'The assistant took too long to respond. Please try again.');
        }
        throw httpError(502, 'The AI assistant could not be reached. Please try again shortly.');
      }
      if (r.status === 429) {
        const body = await r.text().catch(() => '');
        console.error('Gemini rate limit hit (429)', body.slice(0, 400));
        const secs = retryDelayFrom(body, r.headers) || 60;
        cooldownUntil = Date.now() + secs * 1000;
        throw httpError(429, waitMessage(secs));
      }
      if (!r.ok) {
        console.error('Gemini error', r.status, await r.text().catch(() => ''));
        throw httpError(502, 'The AI assistant is unavailable right now. Please try again shortly.');
      }
      const data = await r.json();
      const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = { reply: raw || 'Sorry, I could not come up with an answer. Could you rephrase?', productIds: [] };
      }
      const products = (parsed.productIds || []).map((id) => byId.get(String(id))).filter(Boolean).slice(0, 6);
      return { reply: parsed.reply, products };
    };

    // Identical requests arriving together share a single upstream call
    let result;
    const pending = inflight.get(key);
    if (pending) {
      result = await pending;
    } else {
      const p = run().finally(() => inflight.delete(key));
      inflight.set(key, p);
      result = await p;
    }
    cacheSet(key, result);
    res.json(result);
  })
);

export default router;
