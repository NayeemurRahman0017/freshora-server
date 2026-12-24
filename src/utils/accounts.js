import mongoose from 'mongoose';

/**
 * Better Auth keeps credentials in its own `account` collection
 * (`providerId: "credential"` for email/password users).
 */
const accountSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerId: { type: String, required: true },
    accountId: { type: String, required: true },
    password: { type: String },
  },
  { timestamps: true, collection: 'account' }
);

// eslint-disable-next-line new-cap
export const Account = mongoose.models.Account || mongoose.model('Account', accountSchema, 'account');

/**
 * Make sure a user that already exists in `users` can sign in through Better Auth.
 * Idempotent: only inserts when no credential account is present yet, so a password
 * changed through Better Auth is never overwritten by the legacy hash.
 *
 * The user must be loaded with `.select('+password')`.
 *
 * @returns {Promise<boolean>} true when a new account row was created
 */
export async function ensureCredentialAccount(user) {
  if (!user?._id || !user.password) return false;
  const res = await Account.updateOne(
    { userId: user._id, providerId: 'credential' },
    { $setOnInsert: { accountId: String(user._id), password: user.password } },
    { upsert: true }
  );
  return res.upsertedCount > 0;
}
