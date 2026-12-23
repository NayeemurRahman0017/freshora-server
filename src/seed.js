import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import User from './models/User.js';
import Store from './models/Store.js';
import Category from './models/Category.js';
import Product from './models/Product.js';

const categories = [
  ['Fruits', '🍎'], ['Vegetables', '🥦'], ['Dairy & Eggs', '🥛'], ['Meat & Fish', '🐟'],
  ['Bakery', '🍞'], ['Beverages', '🧃'], ['Snacks', '🍪'], ['Staples', '🍚'],
];

const img = (kw, n) => `https://loremflickr.com/640/480/${kw}?lock=${n}`;

// [name, category, unit, price, discountPrice|null, stock, imageKeywords, description]
const catalog = [
  ['Fresh Red Apples', 'Fruits', 'kg', 280, 240, 60, 'apple,fruit', 'Crisp and juicy red apples, hand-picked and sorted for quality.'],
  ['Sweet Bananas', 'Fruits', 'dozen', 120, null, 80, 'banana', 'Naturally ripened sweet bananas, perfect for breakfast or smoothies.'],
  ['Alphonso Mangoes', 'Fruits', 'kg', 220, 190, 8, 'mango', 'Fragrant seasonal mangoes with a rich, honey-sweet flavour.'],
  ['Green Grapes', 'Fruits', 'kg', 350, null, 25, 'grapes', 'Seedless green grapes, sweet with a refreshing snap.'],
  ['Fresh Tomatoes', 'Vegetables', 'kg', 70, 60, 120, 'tomato', 'Firm, ripe tomatoes for salads, curries and sauces.'],
  ['Organic Spinach', 'Vegetables', 'bundle', 40, null, 45, 'spinach', 'Tender organic spinach leaves, washed and ready to cook.'],
  ['Carrots', 'Vegetables', 'kg', 90, 75, 70, 'carrot', 'Sweet, crunchy carrots rich in beta-carotene.'],
  ['Potatoes', 'Vegetables', 'kg', 45, null, 200, 'potato', 'All-purpose potatoes, great for frying, boiling or mashing.'],
  ['Farm Fresh Eggs', 'Dairy & Eggs', 'dozen', 150, 135, 90, 'eggs', 'Farm fresh eggs from free-range hens.'],
  ['Full Cream Milk', 'Dairy & Eggs', 'litre', 95, null, 100, 'milk', 'Pasteurised full cream milk, rich and creamy.'],
  ['Plain Yogurt', 'Dairy & Eggs', 'pack', 85, 70, 6, 'yogurt', 'Thick set yogurt made from fresh milk, no added sugar.'],
  ['Salted Butter', 'Dairy & Eggs', 'pack', 260, null, 0, 'butter', 'Creamy salted butter for baking and spreading.'],
  ['Rohu Fish (Cleaned)', 'Meat & Fish', 'kg', 380, 350, 30, 'fish', 'Fresh river rohu, cleaned and cut into curry pieces.'],
  ['Chicken Breast', 'Meat & Fish', 'kg', 340, null, 40, 'chicken', 'Skinless boneless chicken breast, hygienically packed.'],
  ['Whole Wheat Bread', 'Bakery', 'pack', 80, 65, 50, 'bread', 'Soft whole wheat sandwich bread baked fresh daily.'],
  ['Butter Croissants', 'Bakery', 'pack', 180, null, 20, 'croissant', 'Flaky, buttery croissants, pack of 4.'],
  ['Orange Juice', 'Beverages', 'litre', 210, 180, 35, 'orange,juice', '100% pressed orange juice with no added sugar.'],
  ['Green Tea Bags', 'Beverages', 'pack', 190, null, 60, 'green,tea', 'Refreshing green tea, 50 bags per pack.'],
  ['Mineral Water', 'Beverages', 'litre', 25, null, 300, 'water,bottle', 'Purified drinking water, 1 litre bottle.'],
  ['Salted Potato Chips', 'Snacks', 'pack', 60, 50, 150, 'potato,chips', 'Crunchy salted potato chips, family pack.'],
  ['Roasted Almonds', 'Snacks', 'pack', 450, 399, 4, 'almonds', 'Lightly roasted almonds, 250g pack.'],
  ['Miniket Rice', 'Staples', 'kg', 82, null, 500, 'rice', 'Premium polished miniket rice, aromatic and fluffy.'],
  ['Masoor Dal', 'Staples', 'kg', 140, 125, 150, 'lentils', 'Quality red lentils, quick-cooking and protein rich.'],
  ['Soybean Oil', 'Staples', 'litre', 185, 170, 90, 'cooking,oil', 'Refined soybean oil for everyday cooking.'],
  ['Whole Wheat Flour (Atta)', 'Staples', 'kg', 65, null, 130, 'flour', 'Stone-ground whole wheat atta for soft rotis.'],
];

async function upsertUser(data, storeName) {
  let user = await User.findOne({ email: data.email });
  if (!user) user = await User.create(data);
  if (data.role === 'manager') {
    let store = await Store.findOne({ manager: user._id });
    if (!store) store = await Store.create({ name: storeName, manager: user._id, address: 'Dhaka, Bangladesh', description: `${storeName} – fresh groceries delivered to your door.` });
    user.store = store._id;
    await user.save();
    return { user, store };
  }
  return { user };
}

await connectDB();

for (const [name, icon] of categories) await Category.updateOne({ name }, { name, icon }, { upsert: true });

await upsertUser({ name: 'GreenBasket Admin', email: 'admin@greenbasket.com', password: 'Admin@123', role: 'admin', photoURL: '' });
await upsertUser({ name: 'Customer Demo', email: 'customer@greenbasket.com', password: 'Customer@123', role: 'customer', phone: '01700000000', address: 'House 12, Road 5, Dhanmondi, Dhaka' });
const m1 = await upsertUser({ name: 'Rahim Uddin', email: 'manager@greenbasket.com', password: 'Manager@123', role: 'manager' }, 'Fresh Mart Dhaka');
const m2 = await upsertUser({ name: 'Nusrat Jahan', email: 'manager2@greenbasket.com', password: 'Manager@123', role: 'manager' }, 'Green Valley Grocers');

await Product.deleteMany({ store: { $in: [m1.store._id, m2.store._id] } });
const docs = catalog.map((c, i) => {
  const store = i % 2 === 0 ? m1.store : m2.store;
  return { name: c[0], category: c[1], unit: c[2], price: c[3], discountPrice: c[4], stock: c[5], image: img(c[6], i + 1), description: c[7], store: store._id, storeName: store.name };
});
await Product.create(docs); // create() so the pricing hook runs for each doc

console.log(`Seeded ${categories.length} categories, 4 users, 2 stores and ${docs.length} products.`);
console.log('Admin    admin@greenbasket.com    / Admin@123');
console.log('Manager  manager@greenbasket.com  / Manager@123');
console.log('Customer customer@greenbasket.com / Customer@123');
await mongoose.disconnect();