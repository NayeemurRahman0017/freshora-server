import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import Product from '../models/Product.js';
import { asyncHandler, httpError, escapeRegex } from '../utils/http.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'You are sending messages too quickly. Please wait a minute and try again.' },
});

const SYSTEM_PROMPT = `You are "Basket Buddy", the friendly AI Grocery Shopping Assistant of GreenBasket, an online grocery marketplace in Bangladesh. Prices are in BDT (৳).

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

    // Build a compact catalogue: keyword matches first, then fill with in-stock items
    const lastUser = history[history.length - 1].parts[0].text.toLowerCase();
    const words = [...new Set(lastUser.match(/[a-z\u0980-\u09ff]{3,}/g) || [])].slice(0, 8);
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

    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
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
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      throw httpError(504, 'The assistant took too long to respond. Please try again.');
    }
    if (r.status === 429) throw httpError(429, 'The AI assistant has reached its usage limit. Please try again in a little while.');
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
    res.json({ reply: parsed.reply, products });
  })
);

export default router;