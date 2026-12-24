import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import User from './models/User.js';
import { ensureCredentialAccount } from './utils/accounts.js';

/**
 * One-off: brings accounts created before Better Auth over to it.
 * Safe to re-run — every step is idempotent.
 *
 *   npm run migrate:auth
 */
await connectDB();

const users = await User.find({}).select('+password');
let credentials = 0;
let verified = 0;
let normalized = 0;

const VALID_ROLES = ['admin', 'manager', 'customer'];

for (const user of users) {
  let dirty = false;
  if (await ensureCredentialAccount(user)) credentials++;
  if (!VALID_ROLES.includes(user.role)) {
    // Accounts predating the role enum (e.g. role: "user") would fail
    // Mongoose validation and block the whole migration.
    console.log(`  normalizing role "${user.role}" of ${user.email} -> "customer"`);
    user.role = 'customer';
    normalized++;
    dirty = true;
  }
  if (user.emailVerified !== true) {
    user.emailVerified = true;
    verified++;
    dirty = true;
  }
  if (dirty) await user.save();
}

console.log(
  `Better Auth migration finished: ${users.length} user(s) checked, ` +
    `${credentials} credential account(s) created, ${verified} marked as email-verified` +
    (normalized ? `, ${normalized} role(s) normalized.` : '.')
);

await mongoose.disconnect();
