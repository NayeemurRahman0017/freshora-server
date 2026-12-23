import Product from '../models/Product.js';

export const makeOrderNumber = () =>
  `GB-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

export const makeTranId = () =>
  `GBTXN${Date.now()}${Math.floor(Math.random() * 1000)}`;

export async function restoreStock(order) {
  await Promise.all(
    order.items.map((i) => Product.updateOne({ _id: i.product }, { $inc: { stock: i.quantity } }))
  );
}

// Online orders only reach the manager after payment succeeds
export const managerVisible = (storeId) => ({
  store: storeId,
  $nor: [{ paymentMethod: 'SSLCommerz', paymentStatus: { $in: ['Unpaid', 'Failed'] } }],
});

// Fill the last N days (YYYY-MM-DD) so charts have no gaps
export function fillDays(rows, days = 7) {
  const map = new Map(rows.map((r) => [r._id, r]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const row = map.get(key);
    out.push({ date: key.slice(5), revenue: row?.revenue || 0, orders: row?.orders || 0 });
  }
  return out;
}