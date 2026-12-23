export const DELIVERY_CHARGE = 60;
export const FREE_DELIVERY_ABOVE = 1500;

const r2 = (n) => Math.round(n * 100) / 100;

// items: [{ price (effective), originalPrice, quantity }]
export function calcTotals(items) {
  const subtotal = items.reduce((s, i) => s + i.originalPrice * i.quantity, 0);
  const payable = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const deliveryCharge = items.length === 0 || payable >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_CHARGE;
  return {
    subtotal: r2(subtotal),
    discount: r2(subtotal - payable),
    deliveryCharge,
    total: r2(payable + deliveryCharge),
  };
}