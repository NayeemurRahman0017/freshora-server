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
    let store = req.user.store ? await Store.findById(req.user.store) : null;
    if (!store) store = await Store.findOne({ manager: req.user._id });
    // A manager without a store (e.g. the sign-up hook failed) gets one on demand
    // so the dashboard keeps working.
    if (!store) store = await Store.create({ name: `${req.user.name}'s Store`, manager: req.user._id });
    if (!req.user.store || String(req.user.store) !== String(store._id)) {
      req.user.store = store._id;
      await req.user.save();
    }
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