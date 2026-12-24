import mongoose from 'mongoose';

/**
 * A review can only be written by a customer who actually bought the product
 * (enforced in review.routes.js against the orders collection), so the homepage
 * testimonial wall and the product rating are backed by real purchases only.
 */
const reviewSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    productName: { type: String, required: true, trim: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Denormalised so the public endpoints never need to join the users collection.
    customerName: { type: String, required: true, trim: true },
    rating: {
      type: Number,
      required: [true, 'Rating is required'],
      min: [1, 'Rating must be between 1 and 5'],
      max: [5, 'Rating must be between 1 and 5'],
    },
    comment: {
      type: String,
      required: [true, 'Please write a short review'],
      trim: true,
      maxlength: [600, 'Review cannot exceed 600 characters'],
    },
  },
  { timestamps: true }
);

// One review per customer per product — submitting again updates the existing one.
reviewSchema.index({ product: 1, customer: 1 }, { unique: true });

export default mongoose.model('Review', reviewSchema);
