# Freshora – Smart Grocery Marketplace & Delivery System (Backend)

Freshora is an online grocery ordering and delivery platform that connects customers with local grocery stores. Customers browse products, search and filter the catalogue, add items to a cart, check out, and pay by Cash on Delivery or SSLCommerz. Store Managers manage the products, inventory and orders of their own store, while Administrators monitor stores, managers, customers, products, orders and payment transactions.

This repository is the **Express + MongoDB API** that powers Freshora. The React front-end lives in [freshora-client](https://github.com/NayeemurRahman0017/freshora-client) and is deployed on Vercel.

## Live URL

- **Frontend (Vercel):** https://freshora-client.vercel.app
- **Backend API (Vercel):** https://freshora-server.vercel.app
- **Health check:** `GET /` → `{"name":"Freshora API","status":"ok"}`

## Key Features

- **Authentication & role-based authorization** with Better Auth (email/password + Google sign-in), sessions stored in MongoDB, and `customer` / `manager` / `admin` roles enforced by middleware.
- **Product catalogue** with advanced search, category filtering, discount filtering, sorting and page pagination.
- **Store isolation** — a store is created automatically for every manager, and managers can only read and write their own store's products and orders.
- **Orders & checkout** with stock reservation, restoration on failure/cancellation, order status workflow and per-store order queues.
- **Payments** — SSLCommerz gateway integration with server-side `val_id` validation (retried 3× on network errors so a transient failure never fails a paid order), `/success`, `/fail` and `/cancel` callbacks plus an **IPN endpoint** that completes orders whose browser redirect never arrived, transaction id + payment status + paid-at persisted in MongoDB.
- **Admin analytics** built on MongoDB aggregation pipelines (`$facet`, `$group`, `$match`, `$dateToString`) for customer/manager/store/product/order counts, pending vs delivered orders, revenue and a 7-day revenue chart.
- **Manager & customer dashboard statistics** generated the same way — no hard-coded numbers anywhere.
- **AI grocery assistant** — a Gemini-powered chat endpoint with a grocery-specific system prompt that receives the live product catalogue, so it can suggest products, alternatives, weekly shopping lists and meal-based baskets. Handles missing keys (503), rate limits (429) and timeouts (504). Free-tier friendly: replies are cached for 10 minutes, identical concurrent requests share one upstream call, and a cooldown skips calls that would 429 anyway while telling users the exact retry time.
- **Product reviews** — customers can rate and review products they bought.
- **Product image upload** through the server (IMGBB), so no credentials ever reach the browser.
- **Mail** — password-reset mail is sent through SMTP; when SMTP is not configured the endpoint degrades gracefully instead of failing.
- **Production hardening** — CORS restricted to configured origins, `trust proxy` for correct protocol detection behind the proxy, structured 404/500 error handling, rate limiting on the AI assistant, and a serverless-friendly cached database connection.

## npm Packages

| Package | Purpose |
| --- | --- |
| `express` | HTTP server and routing |
| `mongoose` / `mongodb` | MongoDB ODM and native driver |
| `better-auth` + `@better-auth/mongo-adapter` | Authentication, sessions, OAuth, password reset |
| `bcryptjs` | Password hashing |
| `sslcommerz-lts` | SSLCommerz payment gateway + validation |
| `nodemailer` | Transactional e-mail (password reset) |
| `cors` | Cross-origin policy for the Vercel front-end |
| `express-rate-limit` | Rate limiting for the AI assistant |
| `dotenv` | Environment variable loading |

Dev: `nodemon` (auto-reload during development).

## Environment Variables

Set these in **Vercel → Project → Settings → Environment Variables** (a local `.env` is used only for development and is gitignored — never commit it).

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | ✅ | `production` (enables `SameSite=None; Secure` cookies). |
| `SERVER_URL` | ✅ | Public backend Vercel URL, no trailing slash. Drives the Better Auth base URL **and** the SSLCommerz success/fail/cancel URLs. |
| `CLIENT_URL` | ✅ | Public frontend Vercel URL. Comma-separated list supported; also used as the CORS allow-list. |
| `MONGODB_URI` | ✅ | Must include the database name, e.g. `...mongodb.net:27017/freshora?ssl=true&replicaSet=...&authSource=admin` |
| `BETTER_AUTH_SECRET` | ✅ | Long random string. |
| `GOOGLE_CLIENT_ID` | ⬜ | Google OAuth web client ID. Leaving it empty disables the Google button. |
| `GEMINI_API_KEY` | ⬜ | Google AI Studio key for the AI assistant. Leaving it empty returns `503`. |
| `GEMINI_MODEL` | ⬜ | Defaults to `gemini-3.5-flash-lite` (faster responses). |
| `GEMINI_TIMEOUT_MS` | ⬜ | Upstream Gemini request timeout in ms. Defaults to `45000`. |
| `SSLCZ_STORE_ID` / `SSLCZ_STORE_PASSWORD` / `SSLCZ_IS_LIVE` | ⬜ | SSLCommerz credentials; keep `SSLCZ_IS_LIVE=false` while testing. |
| `IMGBB_API_KEY` | ⬜ | Server-side image hosting for product photos. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` | ⬜ | **Intentionally left empty** — the Forgot Password flow and page work, only the e-mail delivery is skipped and the link is logged instead. |
| `PORT` | — | Not needed on Vercel; only used by `node index.js` for local development. |

## Scripts

```bash
npm install
npm run dev     # nodemon, http://localhost:5000
npm start       # production (local / any Node host)
npm run migrate:auth   # one-off: bring pre-Better-Auth accounts over (idempotent)
npm run admin:create -- <email>                      # promote an existing user to admin
npm run admin:create -- <email> <password> "<name>"   # create a new admin
```

## API Overview

| Prefix | Endpoints |
| --- | --- |
| `/api/auth/*` | Better Auth handlers (sign-up, sign-in, social, session, reset) |
| `/api/auth/me` | Current user profile (GET) and profile update (PUT) |
| `/api/auth/role` | Claim the manager role after Google sign-up |
| `/api/products` | Public list with search/filter/sort/pagination, featured, discount, details; manager create/update/delete |
| `/api/categories` | Public list; admin create/delete |
| `/api/orders` | Customer checkout, my-orders, cancel; manager queue + status updates; admin/manager statistics |
| `/api/payment` | `success/:tranId`, `fail/:tranId`, `cancel/:tranId` callbacks and `ipn` |
| `/api/admin` | Aggregated platform statistics, manager list, activate/deactivate, transactions |
| `/api/manager` | Store details and update |
| `/api/reviews` | Featured and per-product reviews; customer review submission |
| `/api/upload` | Server-side image upload |
| `/api/ai` | Gemini grocery assistant |

## Deployment (Vercel)

1. Import this repository as a Vercel project (framework preset: **Other**).
2. The Express app is exported from `api/index.js`; `vercel.json` rewrites every path to it, so the API is served at `/api/*` **and** `/` (health check) with no extra configuration.
3. Install command `npm ci`, build command is not required.
4. Set the environment variables above (`NODE_ENV=production`, the real backend URL in `SERVER_URL`, the real frontend URL in `CLIENT_URL`).
5. In MongoDB Atlas, allow Vercel's egress IPs (**IP Access List**, or `0.0.0.0/0` for a study project), otherwise every write fails from production.
6. Deploy the front-end on Vercel with `VITE_API_URL=<backend-url>/api` and add **both** Vercel domains to the Google Cloud Console **Authorized JavaScript origins**.

### Vercel limits to keep in mind

- **Request body is capped at ~4.5 MB**, even though Express is configured for 8 MB. Keep product photos below ~3 MB (or downscale them in the browser before uploading).
- **Function duration** — `vercel.json` raises `maxDuration` for the AI endpoint; if Gemini replies are cut off on the Hobby plan, shorten the prompt/history or upgrade the plan.
- **Connection caching** — `src/config/db.js` stores the connection on `globalThis`, so warm invocations reuse it instead of re-connecting on every request.

## Database

Single database (`freshora`) holding `users`, `stores`, `products`, `categories`, `orders` plus the Better Auth `account`, `session` and `verification` collections.
