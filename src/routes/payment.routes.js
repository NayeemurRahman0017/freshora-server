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

// Validate with retries. A *returned* status (VALID / INVALID_TRANSACTION / ...) is
// definitive; a *thrown* error means the validation API was unreachable (transient),
// so we retry before giving up. This stops a network hiccup from failing a paid order.
async function verifyPayment(tranId, valId, order) {
  const sslcz = new SSLCommerzPayment(
    process.env.SSLCZ_STORE_ID,
    process.env.SSLCZ_STORE_PASSWORD,
    process.env.SSLCZ_IS_LIVE === 'true'
  );
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const v = await sslcz.validate({ val_id: valId });
      const verified =
        ['VALID', 'VALIDATED'].includes(v?.status) &&
        v.tran_id === tranId &&
        Math.abs(Number(v.amount) - order.total) < 1;
      if (!verified) console.error('SSLCommerz validation rejected', { tranId, status: v?.status, tran_id: v?.tran_id, amount: v?.amount });
      return { verified, definitive: true };
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  console.error('SSLCommerz validation unreachable after 3 attempts:', lastErr?.message);
  return { verified: false, definitive: false };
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
    const result = valId
      ? await verifyPayment(tranId, valId, order)
      : { verified: false, definitive: true };

    if (!result.definitive) {
      // Could not confirm either way: leave the order untouched (stock still
      // reserved) so the IPN below can still complete it. Never fail it blindly.
      console.error('SSLCommerz success callback unverified, waiting for IPN', tranId);
      return redirect(res, 'fail', order);
    }
    if (!result.verified) {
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

// IPN: SSLCommerz's server-to-server notification — the safety net for when the
// customer pays but the browser never reaches /success (closed tab, dropped
// connection). Responds 200 when handled; 503 when validation is unreachable so
// SSLCommerz resends later.
router.all(
  '/ipn',
  asyncHandler(async (req, res) => {
    const tranId = req.body?.tran_id || req.query?.tran_id;
    const valId = req.body?.val_id || req.query?.val_id;
    const ipnStatus = String(req.body?.status || req.query?.status || '').toUpperCase();
    if (!tranId) return res.status(400).send('MISSING_TRAN_ID');

    const order = await Order.findOne({ transactionId: tranId });
    if (!order) return res.status(404).send('UNKNOWN_TRANSACTION');
    if (order.paymentStatus === 'Paid') return res.status(200).send('OK');

    if (!valId) {
      // Failed / cancelled / expired notifications carry no val_id — nothing to verify
      if (['FAILED', 'CANCELLED', 'EXPIRED', 'UNATTEMPTED'].includes(ipnStatus)) {
        await failOrder(tranId, ipnStatus === 'CANCELLED' ? 'Unpaid' : 'Failed');
        return res.status(200).send('OK');
      }
      return res.status(400).send('MISSING_VAL_ID');
    }

    const result = await verifyPayment(tranId, valId, order);
    if (!result.definitive) return res.status(503).send('VALIDATION_UNREACHABLE');
    if (!result.verified) {
      await failOrder(tranId, 'Failed');
      return res.status(200).send('INVALID');
    }
    order.paymentStatus = 'Paid';
    order.valId = valId;
    order.paidAt = new Date();
    await order.save();
    console.log('IPN: order marked as paid', tranId);
    res.status(200).send('OK');
  })
);

export default router;
