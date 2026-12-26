import { Router } from 'express';
import mongoose from 'mongoose';
import SSLCommerzPayment from 'sslcommerz-lts';
import Order, { ORDER_STATUSES } from '../models/Order.js';
import Product from '../models/Product.js';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';
import { calcTotals } from '../utils/pricing.js';
import { makeOrderNumber, makeTranId, restoreStock, managerVisible, fillDays } from '../utils/orders.js';

const router = Router();

// ---------- Customer: place order ----------
router.post(
  '/',
  protect,
  authorize('customer'),
  asyncHandler(async (req, res) => {
    const { items, delivery, paymentMethod } = req.body;
    if (!Array.isArray(items) || items.length === 0) throw httpError(400, 'Your cart is empty');
    if (!delivery?.name?.trim() || !delivery?.phone?.trim() || !delivery?.address?.trim())
      throw httpError(400, 'Name, contact number and delivery address are required');
    if (!/^[+\d][\d\s-]{6,}$/.test(delivery.phone.trim())) throw httpError(400, 'Enter a valid contact number');
    if (!['COD', 'SSLCommerz'].includes(paymentMethod)) throw httpError(400, 'Choose a valid payment method');

    // Merge duplicates, load products from DB (never trust client prices)
    const qtyById = new Map();
    for (const i of items) {
      const q = Math.floor(Number(i.quantity));
      if (!mongoose.isValidObjectId(i.productId) || !(q > 0)) throw httpError(400, 'Invalid cart item');
      qtyById.set(String(i.productId), (qtyById.get(String(i.productId)) || 0) + q);
    }
    const products = await Product.find({ _id: { $in: [...qtyById.keys()] } });
    if (products.length !== qtyById.size) throw httpError(400, 'Some products are no longer available');
    if (new Set(products.map((p) => String(p.store))).size > 1)
      throw httpError(400, 'An order can only contain products from a single store');

    // Reserve stock atomically (roll back if any line fails)
    const reserved = [];
    try {
      for (const p of products) {
        const qty = qtyById.get(String(p._id));
        const r = await Product.updateOne({ _id: p._id, stock: { $gte: qty } }, { $inc: { stock: -qty } });
        if (r.modifiedCount !== 1) throw httpError(400, `"${p.name}" does not have enough stock`);
        reserved.push({ product: p._id, quantity: qty });
      }
    } catch (e) {
      await restoreStock({ items: reserved });
      throw e;
    }

    const orderItems = products.map((p) => ({
      product: p._id,
      name: p.name,
      image: p.image,
      unit: p.unit,
      price: p.finalPrice,
      originalPrice: p.price,
      quantity: qtyById.get(String(p._id)),
    }));
    const totals = calcTotals(orderItems);

    let order;
    try {
      order = await Order.create({
        orderNumber: makeOrderNumber(),
        transactionId: makeTranId(),
        customer: req.user._id,
        store: products[0].store,
        storeName: products[0].storeName,
        items: orderItems,
        ...totals,
        delivery: { name: delivery.name.trim(), phone: delivery.phone.trim(), address: delivery.address.trim() },
        paymentMethod,
      });
    } catch (e) {
      await restoreStock({ items: reserved });
      throw e;
    }

    if (paymentMethod === 'COD') return res.status(201).json({ order });

    // ---- SSLCommerz ----
    try {
      const server = (process.env.SERVER_URL || '').replace(/\/$/, '');
      const sslcz = new SSLCommerzPayment(
        process.env.SSLCZ_STORE_ID,
        process.env.SSLCZ_STORE_PASSWORD,
        process.env.SSLCZ_IS_LIVE === 'true'
      );
      const init = await sslcz.init({
        total_amount: order.total,
        currency: 'BDT',
        tran_id: order.transactionId,
        success_url: `${server}/api/payment/success/${order.transactionId}`,
        fail_url: `${server}/api/payment/fail/${order.transactionId}`,
        cancel_url: `${server}/api/payment/cancel/${order.transactionId}`,
        ipn_url: `${server}/api/payment/ipn`,
        shipping_method: 'Courier',
        product_name: `Freshora order ${order.orderNumber}`,
        product_category: 'Grocery',
        product_profile: 'general',
        cus_name: delivery.name,
        cus_email: req.user.email,
        cus_add1: delivery.address,
        cus_city: 'Dhaka',
        cus_country: 'Bangladesh',
        cus_phone: delivery.phone,
        ship_name: delivery.name,
        ship_add1: delivery.address,
        ship_city: 'Dhaka',
        ship_postcode: 1000,
        ship_country: 'Bangladesh',
      });
      if (!init?.GatewayPageURL) throw new Error('No gateway URL');
      return res.status(201).json({ order, gatewayUrl: init.GatewayPageURL });
    } catch (e) {
      order.orderStatus = 'Cancelled';
      order.paymentStatus = 'Failed';
      await order.save();
      await restoreStock(order);
      throw httpError(502, 'Could not start the online payment. Please try again or choose Cash on Delivery.');
    }
  })
);

// ---------- Customer ----------
router.get(
  '/mine',
  protect,
  authorize('customer'),
  asyncHandler(async (req, res) => {
    res.json(await Order.find({ customer: req.user._id }).sort({ createdAt: -1 }));
  })
);

router.get(
  '/stats/customer',
  protect,
  authorize('customer'),
  asyncHandler(async (req, res) => {
    const [agg] = await Order.aggregate([
      { $match: { customer: req.user._id } },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
          spent: [{ $match: { paymentStatus: 'Paid' } }, { $group: { _id: null, total: { $sum: '$total' } } }],
        },
      },
    ]);
    const by = Object.fromEntries(agg.byStatus.map((s) => [s._id, s.count]));
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    const recent = await Order.find({ customer: req.user._id }).sort({ createdAt: -1 }).limit(5);
    res.json({
      totalOrders: total,
      pendingOrders: (by.Pending || 0) + (by.Confirmed || 0) + (by['Ready for Delivery'] || 0) + (by['Out for Delivery'] || 0),
      completedOrders: by.Delivered || 0,
      cancelledOrders: by.Cancelled || 0,
      totalSpent: agg.spent[0]?.total || 0,
      byStatus: ORDER_STATUSES.map((s) => ({ status: s, count: by[s] || 0 })),
      recent,
    });
  })
);

router.patch(
  '/:id/cancel',
  protect,
  authorize('customer'),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id });
    if (!order) throw httpError(404, 'Order not found');
    if (!['Pending', 'Confirmed'].includes(order.orderStatus))
      throw httpError(400, 'This order can no longer be cancelled');
    order.orderStatus = 'Cancelled';
    if (order.paymentStatus === 'Paid') order.paymentStatus = 'Refunded';
    await order.save();
    await restoreStock(order);
    res.json({ message: 'Order cancelled', order });
  })
);

// ---------- Store manager ----------
router.get(
  '/manager',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    res.json(await Order.find(managerVisible(req.user.store)).populate('customer', 'name email').sort({ createdAt: -1 }));
  })
);

router.get(
  '/stats/manager',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    const since = new Date();
    since.setDate(since.getDate() - 6);
    since.setHours(0, 0, 0, 0);
    const [prod] = await Product.aggregate([
      { $match: { store: req.user.store } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          available: { $sum: { $cond: [{ $gt: ['$stock', 0] }, 1, 0] } },
          low: { $sum: { $cond: [{ $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', 10] }] }, 1, 0] } },
          out: { $sum: { $cond: [{ $eq: ['$stock', 0] }, 1, 0] } },
        },
      },
    ]);
    const [ord] = await Order.aggregate([
      { $match: managerVisible(req.user.store) },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
          sales: [{ $match: { paymentStatus: 'Paid' } }, { $group: { _id: null, total: { $sum: '$total' } } }],
          daily: [
            { $match: { paymentStatus: 'Paid', createdAt: { $gte: since } } },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                revenue: { $sum: '$total' },
                orders: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]);
    const by = Object.fromEntries(ord.byStatus.map((s) => [s._id, s.count]));
    res.json({
      totalProducts: prod?.total || 0,
      availableProducts: prod?.available || 0,
      lowStockProducts: prod?.low || 0,
      outOfStockProducts: prod?.out || 0,
      totalOrders: Object.values(by).reduce((a, b) => a + b, 0),
      pendingOrders: by.Pending || 0,
      completedOrders: by.Delivered || 0,
      totalSales: ord.sales[0]?.total || 0,
      byStatus: ORDER_STATUSES.map((s) => ({ status: s, count: by[s] || 0 })),
      daily: fillDays(ord.daily.map((d) => ({ _id: d._id, revenue: d.revenue, orders: d.orders })), 7),
    });
  })
);

router.patch(
  '/:id/status',
  protect,
  authorize('manager'),
  asyncHandler(async (req, res) => {
    const { status } = req.body;
    if (!ORDER_STATUSES.includes(status)) throw httpError(400, 'Invalid order status');
    const order = await Order.findOne({ _id: req.params.id, ...managerVisible(req.user.store) });
    if (!order) throw httpError(404, 'Order not found');
    if (['Delivered', 'Cancelled'].includes(order.orderStatus))
      throw httpError(400, `A ${order.orderStatus.toLowerCase()} order cannot be changed`);
    if (status === order.orderStatus) return res.json({ message: 'No change', order });

    if (status === 'Cancelled') {
      await restoreStock(order);
      if (order.paymentStatus === 'Paid') order.paymentStatus = 'Refunded';
    }
    if (status === 'Delivered' && order.paymentMethod === 'COD') {
      order.paymentStatus = 'Paid';
      order.paidAt = new Date();
    }
    order.orderStatus = status;
    await order.save();
    await order.populate('customer', 'name email');
    res.json({ message: `Order marked as ${status}`, order });
  })
);

export default router;