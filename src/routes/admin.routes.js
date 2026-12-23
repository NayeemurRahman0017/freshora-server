import { Router } from 'express';
import User from '../models/User.js';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import Order, { ORDER_STATUSES } from '../models/Order.js';
import { protect, authorize } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';
import { fillDays } from '../utils/orders.js';

const router = Router();
router.use(protect, authorize('admin'));

// Dashboard analytics using MongoDB aggregation pipelines
router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const since = new Date();
    since.setDate(since.getDate() - 6);
    since.setHours(0, 0, 0, 0);

    const [users, [ord], totalStores, totalProducts] = await Promise.all([
      User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
      Order.aggregate([
        {
          $facet: {
            byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
            revenue: [{ $match: { paymentStatus: 'Paid' } }, { $group: { _id: null, total: { $sum: '$total' } } }],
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
      ]),
      Store.countDocuments(),
      Product.countDocuments(),
    ]);

    const u = Object.fromEntries(users.map((x) => [x._id, x.count]));
    const by = Object.fromEntries(ord.byStatus.map((s) => [s._id, s.count]));
    res.json({
      totalCustomers: u.customer || 0,
      totalManagers: u.manager || 0,
      totalStores,
      totalProducts,
      totalOrders: Object.values(by).reduce((a, b) => a + b, 0),
      pendingOrders: by.Pending || 0,
      deliveredOrders: by.Delivered || 0,
      totalRevenue: ord.revenue[0]?.total || 0,
      byStatus: ORDER_STATUSES.map((s) => ({ status: s, count: by[s] || 0 })),
      daily: fillDays(ord.daily, 7),
    });
  })
);

router.get(
  '/managers',
  asyncHandler(async (_req, res) => {
    res.json(await User.find({ role: 'manager' }).populate('store', 'name').sort({ createdAt: -1 }));
  })
);

router.patch(
  '/managers/:id/status',
  asyncHandler(async (req, res) => {
    const manager = await User.findOne({ _id: req.params.id, role: 'manager' });
    if (!manager) throw httpError(404, 'Store manager not found');
    manager.isActive = Boolean(req.body.isActive);
    await manager.save();
    res.json({ message: `Manager ${manager.isActive ? 'activated' : 'deactivated'}`, manager });
  })
);

router.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.query.status) filter.paymentStatus = req.query.status;
    const orders = await Order.find(filter).populate('customer', 'name email').sort({ createdAt: -1 });
    res.json(
      orders.map((o) => ({
        _id: o._id,
        transactionId: o.transactionId,
        orderNumber: o.orderNumber,
        customer: o.customer?.name || 'Deleted user',
        customerEmail: o.customer?.email,
        amount: o.total,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        date: o.paidAt || o.createdAt,
      }))
    );
  })
);

export default router;