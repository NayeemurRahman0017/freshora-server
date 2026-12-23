import { Router } from 'express';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();

// Client sends a base64 data-URL; the ImgBB key stays on the server.
router.post(
  '/',
  protect,
  authorize('manager', 'admin'),
  asyncHandler(async (req, res) => {
    if (!process.env.IMGBB_API_KEY) throw httpError(501, 'Image upload is not configured. Paste an image URL instead.');
    const { image } = req.body;
    if (!image) throw httpError(400, 'Image is required');
    const base64 = String(image).replace(/^data:image\/\w+;base64,/, '');
    const r = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, {
      method: 'POST',
      body: new URLSearchParams({ image: base64 }),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok || !json?.data?.url) throw httpError(502, 'Image upload failed. Try a smaller image.');
    res.json({ url: json.data.display_url || json.data.url });
  })
);

export default router;
