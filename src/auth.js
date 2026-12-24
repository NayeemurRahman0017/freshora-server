import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { connectDB } from './config/db.js';
import User from './models/User.js';
import Store from './models/Store.js';
import { sendMail } from './utils/mailer.js';
import { clientUrl, PASSWORD_RULE } from './utils/http.js';

export const PASSWORD_MSG = 'Password must be at least 6 characters with one uppercase and one lowercase letter';
// Roles a visitor may pick when registering. Admin accounts are never self-served.
export const SELF_SERVE_ROLES = ['customer', 'manager'];

// Better Auth reads and writes the very same collections as the Mongoose models,
// so the connection has to be open before the instance is created.
await connectDB();
const db = mongoose.connection.getClient().db(mongoose.connection.name);

const originList = (value) =>
  (value || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);

const baseURL = (process.env.SERVER_URL || 'http://localhost:5000').replace(/\/$/, '');
const clientOrigins = originList(process.env.CLIENT_URL);

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL,
  trustedOrigins: [...new Set([...clientOrigins, baseURL])],
  database: mongodbAdapter(db),
  user: {
    // Reuse the existing `users` collection instead of creating a parallel one.
    modelName: 'users',
    fields: { image: 'photoURL' },
    additionalFields: {
      role: { type: 'string', defaultValue: 'customer' },
      // Never settable from the API: new accounts are always active and the
      // store id is managed by our hooks (the client only sees it).
      isActive: { type: 'boolean', defaultValue: true, input: false },
      phone: { type: 'string', defaultValue: '' },
      address: { type: 'string', defaultValue: '' },
      store: { type: 'string', required: false, input: false },
      authProvider: { type: 'string', defaultValue: 'local' },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    resetPasswordTokenExpiresIn: 30 * 60,
    revokeSessionsOnPasswordReset: true,
    // Keep bcrypt so passwords hashed by the previous auth keep working.
    password: {
      hash: (password) => bcrypt.hash(password, 10),
      verify: ({ hash, password }) => bcrypt.compare(password, hash),
    },
    sendResetPassword: async ({ user, token }) => {
      const link = `${clientUrl()}/reset-password/${token}`;
      await sendMail({
        to: user.email,
        subject: 'Reset your GreenBasket password',
        text: `Reset your password using this link (valid for 30 minutes): ${link}`,
        html: `<p>Hi ${user.name},</p><p>Click <a href="${link}">here</a> to reset your GreenBasket password. The link is valid for 30 minutes.</p>`,
      });
    },
  },
  ...(process.env.GOOGLE_CLIENT_ID
    ? { socialProviders: { google: { clientId: process.env.GOOGLE_CLIENT_ID } } }
    : {}),
  databaseHooks: {
    user: {
      create: {
        before: async (user) => ({
          data: {
            ...user,
            // Only customers and managers can self-register.
            role: SELF_SERVE_ROLES.includes(user.role) ? user.role : 'customer',
            // This app never runs an email verification flow; marking accounts as
            // verified keeps Google sign-in able to link to an existing email.
            emailVerified: true,
            authProvider: user.authProvider || 'local',
          },
        }),
        after: async (user) => {
          // Managers get their own store, like the old /auth/register did.
          if (user.role !== 'manager') return;
          try {
            if (await Store.exists({ manager: user.id })) return;
            const store = await Store.create({ name: `${user.name}'s Store`, manager: user.id });
            await User.updateOne({ _id: user.id }, { $set: { store: store._id } });
          } catch (err) {
            console.error(`Could not create a store for ${user.email}:`, err.message);
          }
        },
      },
    },
    session: {
      create: {
        // Deactivated accounts must not receive a new session.
        before: async (session) => {
          const user = await User.findById(session.userId).select('isActive');
          if (!user || !user.isActive) return false;
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // /reset-password names the field `newPassword`, everywhere else `password`
      const password =
        ctx.path === '/reset-password' ? (ctx.body?.newPassword ?? ctx.body?.password) : ctx.body?.password;
      if (
        (ctx.path === '/sign-up/email' || ctx.path === '/reset-password') &&
        typeof password === 'string' &&
        !PASSWORD_RULE.test(password)
      ) {
        throw new APIError('BAD_REQUEST', { message: PASSWORD_MSG });
      }
      if (ctx.path === '/sign-in/email' && ctx.body?.email) {
        const user = await User.findOne({ email: String(ctx.body.email).toLowerCase() }).select('isActive');
        if (user && !user.isActive)
          throw new APIError('FORBIDDEN', { message: 'Your account has been deactivated. Please contact support.' });
      }
    }),
  },
  advanced: {
    // A cross-origin SPA needs SameSite=None cookies (production is HTTPS).
    ...(process.env.NODE_ENV === 'production'
      ? { defaultCookieAttributes: { sameSite: 'none', secure: true } }
      : {}),
  },
});
