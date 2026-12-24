import { Router } from 'express';
import mongoose from 'mongoose';
import Review from '../models/Review.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();

/** Never leak e-mail addresses or ids we do not need on a public wall. */
const shape = (r) => ({
  _id: r._id,
  rating: r.rating,
  comment: r.comment,
  productName: r.productName,
  customerName: r.customerName,
  createdAt: r.createdAt,
});

/** Keeps products.rating / products.ratingCount in step with the reviews collection. */
async function refreshProductRating(productId) {
  const oid = productId instanceof mongoose.Types.ObjectId ? productId : new mongoose.Types.ObjectId(String(productId));
  const [agg] = await Review.aggregate([
    { $match: { product: oid } },
    { $group: { _id: '$product', avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Product.updateOne(
    { _id: oid },
    { $set: { rating: agg ? Math.round(agg.avg * 10) / 10 : 0, ratingCount: agg ? agg.count : 0 } }
  );
}

async function statsFor(productId) {
  const oid = new mongoose.Types.ObjectId(String(productId));
  const [agg] = await Review.aggregate([
    { $match: { product: oid } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  return { average: agg ? Math.round(agg.avg * 10) / 10 : 0, count: agg?.count || 0 };
}

/** Rejects malformed ids up-front so callers get a 400 instead of a 500. */
function requireValidId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw httpError(400, `${label} is not a valid id`);
  return value;
}

// Public wall for the homepage — real reviews from real customers.
router.get(
  '/featured',
  asyncHandler(async (_req, res) => {
    res.json((await Review.find({ comment: { $ne: '' } }).sort({ createdAt: -1 }).limit(6)).map(shape));
  })
);

// Public: every review of one product plus its average.
router.get(
  '/product/:productId',
  asyncHandler(async (req, res) => {
    requireValidId(req.params.productId, 'Product id');
    const [reviews, stats] = await Promise.all([
      Review.find({ product: req.params.productId }).sort({ createdAt: -1 }).limit(50),
      statsFor(req.params.productId),
    ]);
    res.json({ reviews: reviews.map(shape), ...stats });
  })
);

// Create or update a review. Only customers who bought the product may post.
router.post(
  '/',
  protect,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'customer') throw httpError(403, 'Only customers can review products');

    const { productId, rating, comment } = req.body || {};
    if (!productId) throw httpError(400, 'Product is required');
    requireValidId(productId, 'Product id');

    const value = Number(rating);
    if (!Number.isInteger(value) || value < 1 || value > 5)
      throw httpError(400, 'Rating must be a whole number between 1 and 5');

    const text = String(comment ?? '').trim();
    if (!text) throw httpError(400, 'Please write a short review');
    if (text.length > 600) throw httpError(400, 'Review cannot exceed 600 characters');

    const product = await Product.findById(productId);
    if (!product) throw httpError(404, 'Product not found');

    // Proof of purchase: the customer has at least one order that was not cancelled
    // and actually contains this product.
    const purchased = await Order.exists({
      customer: req.user._id,
      orderStatus: { $ne: 'Cancelled' },
      'items.product': product._id,
    });
    if (!purchased) throw httpError(403, 'You can only review products you have purchased');

    let review = await Review.findOne({ product: product._id, customer: req.user._id });
    if (review) {
      review.rating = value;
      review.comment = text;
      review.productName = product.name;
      review.store = product.store;
      review.customerName = req.user.name;
      await review.save();
    } else {
      review = await Review.create({
        product: product._id,
        productName: product.name,
        store: product.store,
        customer: req.user._id,
        customerName: req.user.name,
        rating: value,
        comment: text,
      });
    }

    await refreshProductRating(product._id);
    res.status(201).json({ message: 'Review saved', review: shape(review) });
  })
);

export default router;
