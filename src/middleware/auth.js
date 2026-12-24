import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth.js';
import User from '../models/User.js';
import { asyncHandler, httpError } from '../utils/http.js';

export const protect = asyncHandler(async (req, _res, next) => {
  let session;
  try {
    session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  } catch {
    session = null;
  }
  if (!session?.user) throw httpError(401, 'Authentication required');
  // Keep serving the Mongoose document: routes rely on .save(), .toJSON() and role fields.
  const user = await User.findById(session.user.id);
  if (!user) throw httpError(401, 'User no longer exists');
  if (!user.isActive) throw httpError(403, 'Your account has been deactivated. Please contact support.');
  req.user = user;
  next();
});

export const authorize = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(httpError(403, 'You do not have permission to perform this action'));
