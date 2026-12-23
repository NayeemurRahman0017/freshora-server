import { Router } from 'express';
import Category from '../models/Category.js';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await Category.find().sort({ name: 1 }));
  })
);

router.post(
  '/',
  protect,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    if (!req.body.name?.trim()) throw httpError(400, 'Category name is required');
    res.status(201).json(await Category.create({ name: req.body.name.trim(), icon: req.body.icon || '🛒' }));
  })
);

router.delete(
  '/:id',
  protect,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    await Category.findByIdAndDelete(req.params.id);
    res.json({ message: 'Category deleted' });
  })
);

export default router;