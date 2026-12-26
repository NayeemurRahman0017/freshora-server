import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import User from './models/User.js';
import { ensureCredentialAccount } from './utils/accounts.js';

/**
 * Create or promote an admin account. Admins are never self-served by the
 * registration flow (see SELF_SERVE_ROLES in src/auth.js), so this script is
 * the supported way to get the first one.
 *
 *   node src/create-admin.js <email>                     promote an existing user
 *   node src/create-admin.js <email> <password> <name>   create a new admin
 *
 * or: npm run admin:create -- <email>
 *
 * Safe to re-run: an existing admin is left untouched.
 */
const [email, password, name] = process.argv.slice(2);

if (!email) {
  console.error('Usage: node src/create-admin.js <email> [password name]');
  process.exit(1);
}

await connectDB();

try {
  const normalized = String(email).toLowerCase().trim();
  const existing = await User.findOne({ email: normalized }).select('+password');

  if (existing) {
    if (existing.role === 'admin') {
      console.log(`${existing.email} is already an admin.`);
    } else {
      const was = existing.role;
      existing.role = 'admin';
      await existing.save();
      console.log(`Promoted ${existing.email}: ${was} -> admin.`);
    }
    // Idempotent: only adds the credential row if the user has a legacy hash
    // and no Better Auth account yet — never overwrites an existing password.
    await ensureCredentialAccount(existing);
    await mongoose.disconnect();
    process.exit(0);
  }

  if (!password || !name) {
    console.error(`No user with that email. To create one:\n  node src/create-admin.js ${normalized} <password> "<name>"`);
    process.exit(1);
  }

  // The User pre-save hook bcrypt-hashes `password` (legacy field), then
  // ensureCredentialAccount copies that hash into Better Auth's account row.
  const user = await User.create({
    name: name.trim(),
    email: normalized,
    password,
    role: 'admin',
    emailVerified: true, // this app runs no email-verification flow
  });
  await ensureCredentialAccount(user);
  console.log(`Admin created: ${user.email} — sign in at /login.`);
} catch (e) {
  console.error('Failed:', e.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
