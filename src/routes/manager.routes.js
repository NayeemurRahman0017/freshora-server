import { Router } from 'express';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(protect, authorize('manager'));

router.get(
  '/store',
  asyncHandler(async (req, res) => {
    const store = await Store.findById(req.user.store);
    if (!store) throw httpError(404, 'No store assigned');
    res.json(store);
  })
);

router.put(
  '/store',
  asyncHandler(async (req, res) => {
    const store = await Store.findById(req.user.store);
    if (!store) throw httpError(404, 'No store assigned');
    const { name, address, description } = req.body;
    if (name?.trim()) store.name = name.trim();
    if (address !== undefined) store.address = address;
    if (description !== undefined) store.description = description;
    await store.save();
    await Product.updateMany({ store: store._id }, { storeName: store.name });
    res.json({ message: 'Store updated', store });
  })
);

export default router;