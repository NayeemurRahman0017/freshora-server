import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Product name is required'], trim: true },
    description: { type: String, default: '', trim: true },
    image: { type: String, required: [true, 'Product image is required'] },
    category: { type: String, required: [true, 'Category is required'], index: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    storeName: { type: String, required: true },
    unit: { type: String, required: [true, 'Unit is required'], trim: true },
    price: { type: Number, required: [true, 'Price is required'], min: [1, 'Price must be greater than 0'] },
    discountPrice: { type: Number, default: null },
    // derived – kept in sync by the validate hook so we can filter/sort efficiently
    finalPrice: { type: Number, index: true },
    discountPercent: { type: Number, default: 0 },
    stock: { type: Number, required: [true, 'Stock is required'], min: [0, 'Stock cannot be negative'], default: 0 },
    // denormalised from the reviews collection so cards can show an average rating
    rating: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// Every listing sorts newest-first — index it so the sort never scans.
productSchema.index({ createdAt: -1 });

productSchema.index({ name: 'text', description: 'text', category: 'text' });

productSchema.pre('validate', async function () {
  const hasDiscount = this.discountPrice && this.discountPrice > 0 && this.discountPrice < this.price;
  if (!hasDiscount) this.discountPrice = null;
  this.finalPrice = hasDiscount ? this.discountPrice : this.price;
  this.discountPercent = hasDiscount ? Math.round((1 - this.discountPrice / this.price) * 100) : 0;
});

export default mongoose.model('Product', productSchema);