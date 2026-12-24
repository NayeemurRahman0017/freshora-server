import { Router } from 'express';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

// Mounted at /api/auth/me — Better Auth handles every other /api/auth/* path.
const router = Router();

router.get('/', protect, (req, res) => res.json({ user: req.user }));

router.put(
  '/',
  protect,
  asyncHandler(async (req, res) => {
    const { name, photoURL, phone, address } = req.body;
    if (name !== undefined) {
      if (!name.trim()) throw httpError(400, 'Name cannot be empty');
      req.user.name = name.trim();
    }
    if (photoURL !== undefined) req.user.photoURL = photoURL;
    if (phone !== undefined) req.user.phone = phone;
    if (address !== undefined) req.user.address = address;
    await req.user.save();
    res.json({ message: 'Profile updated', user: req.user });
  })
);

export default router;
