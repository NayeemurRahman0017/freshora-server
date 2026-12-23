import { Router } from 'express';
import SSLCommerzPayment from 'sslcommerz-lts';
import Order from '../models/Order.js';
import { asyncHandler, clientUrl } from '../utils/http.js';
import { restoreStock } from '../utils/orders.js';

const router = Router();

const redirect = (res, path, order) => {
  const qs = order ? `?order=${encodeURIComponent(order.orderNumber)}&tran=${encodeURIComponent(order.transactionId)}` : '';
  res.redirect(`${clientUrl()}/payment/${path}${qs}`);
};

// Failed or cancelled -> release reserved stock exactly once
async function failOrder(tranId, paymentStatus) {
  const order = await Order.findOneAndUpdate(
    { transactionId: tranId, paymentStatus: 'Unpaid', orderStatus: 'Pending', paymentMethod: 'SSLCommerz' },
    { paymentStatus, orderStatus: 'Cancelled' },
    { new: true }
  );
  if (order) await restoreStock(order);
  return order || (await Order.findOne({ transactionId: tranId }));
}

// SSLCommerz posts to these URLs from the customer's browser, so we accept any method.
router.all(
  '/success/:tranId',
  asyncHandler(async (req, res) => {
    const { tranId } = req.params;
    const order = await Order.findOne({ transactionId: tranId });
    if (!order) return redirect(res, 'fail');
    if (order.paymentStatus === 'Paid') return redirect(res, 'success', order);

    const valId = req.body?.val_id || req.query?.val_id;
    let verified = false;
    if (valId) {
      try {
        const sslcz = new SSLCommerzPayment(
          process.env.SSLCZ_STORE_ID,
          process.env.SSLCZ_STORE_PASSWORD,
          process.env.SSLCZ_IS_LIVE === 'true'
        );
        const v = await sslcz.validate({ val_id: valId });
        verified =
          ['VALID', 'VALIDATED'].includes(v?.status) &&
          v.tran_id === tranId &&
          Math.abs(Number(v.amount) - order.total) < 1;
      } catch (e) {
        console.error('SSLCommerz validation error:', e.message);
      }
    }

    if (!verified) {
      const failed = await failOrder(tranId, 'Failed');
      return redirect(res, 'fail', failed);
    }
    order.paymentStatus = 'Paid';
    order.valId = valId;
    order.paidAt = new Date();
    await order.save();
    redirect(res, 'success', order);
  })
);

router.all(
  '/fail/:tranId',
  asyncHandler(async (req, res) => redirect(res, 'fail', await failOrder(req.params.tranId, 'Failed')))
);

router.all(
  '/cancel/:tranId',
  asyncHandler(async (req, res) => redirect(res, 'cancel', await failOrder(req.params.tranId, 'Unpaid')))
);

export default router;