import { Router } from 'express';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User.js';
import Store from '../models/Store.js';
import { protect } from '../middleware/auth.js';
import { asyncHandler, httpError, clientUrl, PASSWORD_RULE } from '../utils/http.js';
import { signToken } from '../utils/token.js';
import { sendMail } from '../utils/mailer.js';

const router = Router();
const PASSWORD_MSG = 'Password must be at least 6 characters with one uppercase and one lowercase letter';

async function createAccount({ name, email, password, photoURL, role, authProvider }) {
  const user = await User.create({ name, email, password, photoURL, role, authProvider });
  if (role === 'manager') {
    const store = await Store.create({ name: `${name}'s Store`, manager: user._id });
    user.store = store._id;
    await user.save();
  }
  return user;
}

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { name, email, password, photoURL = '', role = 'customer' } = req.body;
    if (!name?.trim() || !email?.trim() || !password) throw httpError(400, 'Name, email and password are required');
    if (!PASSWORD_RULE.test(password)) throw httpError(400, PASSWORD_MSG);
    if (!['customer', 'manager'].includes(role)) throw httpError(400, 'Role must be Normal User or Store Manager');
    if (await User.exists({ email: email.toLowerCase() })) throw httpError(409, 'An account with this email already exists');
    const user = await createAccount({ name: name.trim(), email, password, photoURL, role, authProvider: 'local' });
    res.status(201).json({ message: 'Registration successful. Please log in.', user });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) throw httpError(400, 'Email and password are required');
    const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
    if (!user) throw httpError(401, 'Invalid email or password');
    if (!user.password) throw httpError(400, 'This account uses Google sign-in. Please continue with Google.');
    if (!(await user.comparePassword(password))) throw httpError(401, 'Invalid email or password');
    if (!user.isActive) throw httpError(403, 'Your account has been deactivated. Please contact support.');
    res.json({ token: signToken(user), user });
  })
);

router.post(
  '/google',
  asyncHandler(async (req, res) => {
    const { credential, role = 'customer' } = req.body;
    if (!credential) throw httpError(400, 'Google credential is required');
    if (!process.env.GOOGLE_CLIENT_ID) throw httpError(501, 'Google login is not configured on the server');
    const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
    let payload;
    try {
      const ticket = await client.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
      payload = ticket.getPayload();
    } catch {
      throw httpError(401, 'Google sign-in failed. Please try again.');
    }
    if (!payload?.email) throw httpError(401, 'Google account has no email');
    let user = await User.findOne({ email: payload.email.toLowerCase() });
    if (!user) {
      user = await createAccount({
        name: payload.name || payload.email.split('@')[0],
        email: payload.email,
        photoURL: payload.picture || '',
        role: role === 'manager' ? 'manager' : 'customer',
        authProvider: 'google',
      });
    }
    if (!user.isActive) throw httpError(403, 'Your account has been deactivated. Please contact support.');
    res.json({ token: signToken(user), user });
  })
);

router.get('/me', protect, (req, res) => res.json({ user: req.user }));

router.put(
  '/me',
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

router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = req.body;
    if (!email) throw httpError(400, 'Email is required');
    const generic = { message: 'If an account exists for this email, a reset link has been sent.' };
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.json(generic);
    const token = crypto.randomBytes(32).toString('hex');
    user.resetTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    user.resetTokenExpires = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();
    const link = `${clientUrl()}/reset-password/${token}`;
    const sent = await sendMail({
      to: user.email,
      subject: 'Reset your GreenBasket password',
      text: `Reset your password using this link (valid for 30 minutes): ${link}`,
      html: `<p>Hi ${user.name},</p><p>Click <a href="${link}">here</a> to reset your GreenBasket password. The link is valid for 30 minutes.</p>`,
    });
    // Only expose the link outside production when no SMTP is configured (local development)
    if (!sent && process.env.NODE_ENV !== 'production') return res.json({ ...generic, devResetLink: link });
    res.json(generic);
  })
);

router.post(
  '/reset-password/:token',
  asyncHandler(async (req, res) => {
    const { password } = req.body;
    if (!PASSWORD_RULE.test(password || '')) throw httpError(400, PASSWORD_MSG);
    const hash = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const user = await User.findOne({ resetTokenHash: hash, resetTokenExpires: { $gt: new Date() } }).select(
      '+resetTokenHash +resetTokenExpires'
    );
    if (!user) throw httpError(400, 'Reset link is invalid or has expired');
    user.password = password;
    user.resetTokenHash = undefined;
    user.resetTokenExpires = undefined;
    await user.save();
    res.json({ message: 'Password updated. You can now log in.' });
  })
);

export default router;