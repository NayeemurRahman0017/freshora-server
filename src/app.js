import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { toNodeHandler } from 'better-auth/node';
import { connectDB } from './config/db.js';
import { auth } from './auth.js';
import { notFound, errorHandler } from './middleware/error.js';
import { publicCache } from './middleware/cache.js';
import authRoutes from './routes/auth.routes.js';
import roleRoutes from './routes/role.routes.js';
import productRoutes from './routes/product.routes.js';
import categoryRoutes from './routes/category.routes.js';
import orderRoutes from './routes/order.routes.js';
import paymentRoutes from './routes/payment.routes.js';
import adminRoutes from './routes/admin.routes.js';
import managerRoutes from './routes/manager.routes.js';
import reviewRoutes from './routes/review.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import aiRoutes from './routes/ai.routes.js';

const app = express();
app.set('trust proxy', 1);

const allowed = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

// SSLCommerz posts its callbacks from its own origin. They use no cookies and are
// verified against the gateway, so they skip both origin checks below.
const isGatewayCallback = (req) => req.path.startsWith('/api/payment/');

const corsCheck = cors({
  origin: (origin, cb) => (!origin || allowed.includes(origin) ? cb(null, true) : cb(new Error('Not allowed by CORS'))),
  credentials: true,
});
app.use((req, res, next) => (isGatewayCallback(req) ? next() : corsCheck(req, res, next)));

// Sessions now travel in cookies, so state-changing requests must come from our
// own front-end. Browsers always send Origin on cross-site POST/PUT/DELETE.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use((req, res, next) => {
  if (SAFE_METHODS.has(req.method) || isGatewayCallback(req)) return next();
  const origin = req.headers.origin;
  if (!origin || allowed.includes(origin.replace(/\/$/, ''))) return next();
  res.status(403).json({ message: 'Cross-origin request blocked' });
});

// Profile endpoints live under /api/auth/me and are registered before the
// Better Auth catch-all, which owns every other /api/auth/* path.
// Better Auth must also be mounted before any body parser (it reads the stream).
app.use('/api/auth/me', express.json({ limit: '8mb' }), authRoutes);
// Must be registered before the Better Auth catch-all below, which owns /api/auth/*.
app.use('/api/auth/role', express.json({ limit: '8mb' }), roleRoutes);
app.all('/api/auth/*splat', toNodeHandler(auth));

app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true })); // SSLCommerz callbacks are form-encoded

app.get('/', (_req, res) => res.json({ name: 'Freshora API', status: 'ok' }));

// Ensure DB is connected (cached; works for serverless)
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (e) {
    next(e);
  }
});

// Public catalogue reads are identical for every visitor, so a short TTL cache
// spares them a ~300ms round-trip to Atlas on each page load. /products/mine is
// deliberately excluded — it is per-user.
const catalogueCache = publicCache(15, (p) => p !== '/mine');

app.use('/api/products', catalogueCache, productRoutes);
app.use('/api/categories', publicCache(30), categoryRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/manager', managerRoutes);
app.use('/api/reviews', publicCache(15, (p) => p === '/featured' || p.startsWith('/product/')), reviewRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/ai', aiRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
