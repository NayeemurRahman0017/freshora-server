import { Router } from 'express';
import Store from '../models/Store.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

// Mounted at /api/auth/role — Better Auth's catch-all owns every other /api/auth/* path.
//
// Why this exists: a Google sign-in builds the new account from Google's profile
// alone (Better Auth ignores `additionalData` on its idToken path), so the role the
// user picked on the Register page never reaches user creation and every Google
// signup would land as a customer. The client calls this right after the Google
// session is established to claim the manager role it asked for.
const router = Router();

router.post(
  '/',
  protect,
  asyncHandler(async (req, res) => {
    const { role } = req.body || {};
    if (role !== 'manager') throw httpError(400, 'Only the manager role can be claimed here');
    if (req.user.role !== 'customer') throw httpError(403, `You are already a ${req.user.role}`);

    req.user.role = 'manager';
    await req.user.save();

    // Same store rule as the sign-up hook: every manager owns exactly one store.
    let store = await Store.findOne({ manager: req.user._id });
    if (!store) store = await Store.create({ name: `${req.user.name}'s Store`, manager: req.user._id });

    res.json({ message: 'Welcome, Store Manager!', user: req.user, store });
  })
);

export default router;
