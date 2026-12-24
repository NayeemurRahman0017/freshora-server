import { Router } from 'express';
import Product from '../models/Product.js';
import Store from '../models/Store.js';
import Review from '../models/Review.js';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError, escapeRegex } from '../utils/http.js';

const router = Router();

const SORTS = {
  newest: { createdAt: -1 },
  'price-asc': { finalPrice: 1 },
  'price-desc': { finalPrice: -1 },
  name: { name: 1 },
  discount: { discountPercent: -1 },
};

// Public: advanced search + filtering + pagination
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { q, category, store, min, max, sort = 'newest', stock, offer } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 12, 1), 48);

    const filter = {};
    if (q?.trim()) {
      const rx = new RegExp(escapeRegex(q.trim()), 'i');
      filter.$or = [{ name: rx }, { description: rx }, { category: rx }, { storeName: rx }];
    }
    if (category) filter.category = { $in: String(category).split(',') };
    if (store) filter.store = store;
    if (min || max) {
      filter.finalPrice = {};
      if (min) filter.finalPrice.$gte = Number(min);
      if (max) filter.finalPrice.$lte = Number(max);
    }
    if (stock === 'true') filter.stock = { $gt: 0 };
    if (offer === 'true') filter.discountPercent = { $gt: 0 };

    const [products, total] = await Promise.all([
      Product.find(filter)
        .sort(SORTS[sort] || SORTS.newest)
        .skip((page - 1) * limit)
        .limit(limit),
      Product.countDocuments(filter),
    ]);
    res.json({ products, total, page, pages: Math.max(Math.ceil(total / limit), 1) });
  })
);

router.get(
  '/featured',
  asyncHandler(async (_req, res) => {
    res.json(await Product.find({ stock: { $gt: 0 } }).sort({ createdAt: -1 }).limit(8));
  })
);

router.get(
  '/offers',
  asyncHandler(async (_req, res) => {
    res.json(await Product.find({ discountPercent: { $gt: 0 }, stock: { $gt: 0 } }).sort({ discountPercent: -1 }).limit(6));
  })
);

router.get(
  '/stores',
  asyncHandler(async (_req, res) => {
    res.json(await Store.find().select('name address').sort({ name: 1 }));
  })
);

// Manager: only products of own store
router.get(
  '/mine',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    res.json(await Product.find({ store: req.user.store }).sort({ createdAt: -1 }));
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id).populate('store', 'name address description');
    if (!product) throw httpError(404, 'Product not found');
    res.json(product);
  })
);

async function resolveStore(user, storeName) {
  let store = user.store ? await Store.findById(user.store) : null;
  if (!store) {
    store = await Store.create({ name: storeName || `${user.name}'s Store`, manager: user._id });
    user.store = store._id;
    await user.save();
  }
  if (storeName?.trim() && storeName.trim() !== store.name) {
    store.name = storeName.trim();
    await store.save();
    await Product.updateMany({ store: store._id }, { storeName: store.name });
  }
  return store;
}

const pick = (b) => ({
  name: b.name,
  description: b.description,
  image: b.image,
  category: b.category,
  unit: b.unit,
  price: Number(b.price),
  discountPrice: b.discountPrice === '' || b.discountPrice == null ? null : Number(b.discountPrice),
  stock: Number(b.stock),
});

router.post(
  '/',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    const store = await resolveStore(req.user, req.body.storeName);
    const data = pick(req.body);
    if (data.discountPrice != null && data.discountPrice >= data.price)
      throw httpError(400, 'Discounted price must be lower than the regular price');
    const product = await Product.create({ ...data, store: store._id, storeName: store.name });
    res.status(201).json({ message: 'Product added successfully', product });
  })
);

router.put(
  '/:id',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) throw httpError(404, 'Product not found');
    if (String(product.store) !== String(req.user.store)) throw httpError(403, 'You can only manage products of your own store');
    const store = await resolveStore(req.user, req.body.storeName);
    const data = pick(req.body);
    if (data.discountPrice != null && data.discountPrice >= data.price)
      throw httpError(400, 'Discounted price must be lower than the regular price');
    const previousName = product.name;
    product.set({ ...data, storeName: store.name });
    await product.save();
    // Keep the denormalised product name on existing reviews in step with the rename.
    if (product.name !== previousName)
      await Review.updateMany({ product: product._id }, { productName: product.name });
    res.json({ message: 'Product updated successfully', product });
  })
);

router.delete(
  '/:id',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) throw httpError(404, 'Product not found');
    if (String(product.store) !== String(req.user.store)) throw httpError(403, 'You can only manage products of your own store');
    await product.deleteOne();
    // A deleted product must not leave orphaned reviews behind.
    await Review.deleteMany({ product: product._id });
    res.json({ message: 'Product deleted' });
  })
);

export default router;