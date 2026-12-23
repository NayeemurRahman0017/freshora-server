import mongoose from 'mongoose';

export const ORDER_STATUSES = ['Pending', 'Confirmed', 'Cancelled', 'Ready for Delivery', 'Out for Delivery', 'Delivered'];
export const PAYMENT_STATUSES = ['Paid', 'Unpaid', 'Failed', 'Refunded'];

const itemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: String,
    image: String,
    unit: String,
    price: { type: Number, required: true }, // price actually charged per unit
    originalPrice: { type: Number, required: true },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    storeName: { type: String, required: true },
    items: { type: [itemSchema], validate: (v) => v.length > 0 },
    subtotal: Number,
    discount: Number,
    deliveryCharge: Number,
    total: { type: Number, required: true },
    delivery: {
      name: { type: String, required: true },
      phone: { type: String, required: true },
      address: { type: String, required: true },
    },
    paymentMethod: { type: String, enum: ['COD', 'SSLCommerz'], required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'Unpaid' },
    orderStatus: { type: String, enum: ORDER_STATUSES, default: 'Pending' },
    transactionId: { type: String, required: true, unique: true },
    valId: String,
    paidAt: Date,
  },
  { timestamps: true }
);

export default mongoose.model('Order', orderSchema);