# PixelMart Server — Architecture

## 1. Overview
PixelMart is a multi-vendor digital marketplace initially targeting Bangladesh. This repository (`pixelmart-server`) is the **Express.js backend API**. It provides REST endpoints for authentication/session validation, product management, orders, Stripe payments, secure downloads, reviews, and admin operations.

The server is the source of truth for business rules, data, authorization, payment verification, and private file access.

## 2. Technology Stack
- **Runtime/Framework:** Node.js + Express.js
- **Language:** TypeScript (throughout)
- **Database:** MongoDB Atlas
- **DB Driver:** Native MongoDB Driver (`mongodb`) — no Mongoose
- **Authentication:** Better Auth (session-based)
- **Payments:** Stripe Test Mode
- **File Uploads:** Multer
- **API Style:** REST (JSON)

## 3. System Architecture
### Two-repository structure
- `pixelmart-client` — Next.js frontend
- `pixelmart-server` — Express.js backend (this repo)

### Responsibility boundaries
**Server (this repo):**
- Validate Better Auth sessions independently before protected operations.
- Enforce role-based and resource-ownership authorization.
- Manage MongoDB data access.
- Handle product file/image uploads (Multer) and private storage.
- Create Stripe Checkout sessions and process Stripe webhooks.
- Verify paid ownership before allowing digital downloads.

**Client (`pixelmart-client`):**
- Renders UI and calls server REST APIs.
- Uses session-aware UX but does not enforce security.

## 4. Folder Organization (modular)
The backend uses a **modular, feature-oriented** structure. Each module contains only the files it needs. No empty folders and no unnecessary layers.

```text
pixelmart-server/
  ARCHITECTURE.md
  AGENTS.md
  src/
    app.ts                      # Express app setup (middlewares, routes, error handler)
    server.ts                   # bootstrap env/db/auth and start server

    config/
      env.ts                    # environment variable loading/reading
      auth.ts                   # Better Auth server configuration
      stripe.ts                 # Stripe client setup

    db/
      mongo.ts                  # MongoClient connect/close/getDb
      collections.ts            # typed collection getters/helpers

    modules/
      auth/                     # auth routes/controllers/session helpers
        auth.routes.ts
        auth.controller.ts
      users/                    # user profile/admin user operations
        users.routes.ts
        users.controller.ts
      sellers/                  # seller registration/profile/approval flows
        sellers.routes.ts
        sellers.controller.ts
      products/                 # product CRUD/list/detail/moderation
        products.routes.ts
        products.controller.ts
      orders/                   # order creation/history/admin order views
        orders.routes.ts
        orders.controller.ts
      payments/                 # Stripe checkout + webhook
        payments.routes.ts
        payments.controller.ts
        payments.service.ts     # Stripe-specific logic (isolated)
      downloads/                # secure download endpoint
        downloads.routes.ts
        downloads.controller.ts
      reviews/                  # create/list/moderate reviews
        reviews.routes.ts
        reviews.controller.ts
      admin/                    # admin-only management endpoints (as needed)
        admin.routes.ts
        admin.controller.ts

    middlewares/
      requireSession.ts         # validates Better Auth session, attaches user/session
      requireRole.ts            # role-based authorization helpers
      upload.ts                 # Multer config (type/size limits)
      errorHandler.ts           # central error handling

    lib/
      asyncHandler.ts           # wraps async route handlers
      response.ts               # consistent JSON response helpers
      httpError.ts              # small error helper/type
      fileStorage.ts            # local private file save/path/signing helpers

    types/
      index.ts                  # shared backend types/interfaces

  uploads/                      # private local file storage (gitignored, MVP)
    products/
    previews/
```

**Organization rules:**
- `modules/` is the primary backend organization.
- A module may contain only `routes` + `controller` at first; add `service`/helper files only when logic is reused or becomes complex (e.g., payments).
- Shared infrastructure goes in `config/`, `db/`, `middlewares/`, and `lib/`.
- No repository/ORM abstraction layers.

## 5. Database Strategy (MongoDB Atlas + Native Driver)
- Use **MongoDB Atlas** with the official **native MongoDB driver**.
- No Mongoose, no Prisma, no PostgreSQL.
- `db/mongo.ts` manages a single MongoClient connection.
- `db/collections.ts` exposes typed collection accessors (e.g., `users()`, `products()`).
- Keep queries explicit and readable.
- Use indexes for key fields as features are implemented (e.g., user email, product slug, order buyer, payment provider IDs).
- Store IDs as MongoDB `ObjectId` where appropriate and convert/validate at API boundaries.

## 6. Core Data Collections (MVP)
Initial collections (minimal, MVP-focused):

### `users`
- `_id`, `name`, `email` (unique), `role` (`customer` | `seller` | `admin`), `status` (`active` | `suspended`), `createdAt`, `updatedAt`
- Authentication credentials/sessions are managed by Better Auth; this collection stores app user profile/role data as needed by the app.

### `sellerProfiles`
- `_id`, `userId`, `displayName`, `bio`, `status` (`pending` | `approved` | `suspended`), `createdAt`, `updatedAt`

### `products`
- `_id`, `sellerId`, `title`, `slug`, `description`, `category`, `price` (integer minor units), `currency`, `previewImages` (metadata/paths/keys), `productFile` (private storage metadata), `status` (`draft` | `published` | `hidden`), `createdAt`, `updatedAt`

### `orders`
- `_id`, `buyerId`, `itemsSummary`, `totalAmount`, `currency`, `status` (`pending` | `paid` | `failed` | `cancelled`), `createdAt`, `updatedAt`

### `orderItems`
- `_id`, `orderId`, `productId`, `sellerId`, `productTitleSnapshot`, `priceSnapshot`, `createdAt`

### `payments`
- `_id`, `orderId`, `provider` (`stripe`), `stripeSessionId`, `stripePaymentIntentId`, `amount`, `currency`, `status` (`pending` | `succeeded` | `failed`), `createdAt`, `updatedAt`

### `reviews`
- `_id`, `productId`, `userId`, `rating`, `comment`, `createdAt`, `updatedAt`

**Notes:**
- Order item snapshots preserve purchase details.
- Ownership for downloads is derived from paid orders/order items.

## 7. Authentication & Authorization
- Authentication is **Better Auth session-based**.
- Express must **independently validate sessions through Better Auth** before protected operations.
- `requireSession` middleware validates the session and attaches the authenticated user context to the request.
- `requireRole` middleware enforces role access (`customer`, `seller`, `admin`).
- Seller-only actions also require an approved seller profile.
- Ownership checks are required for seller product/order operations and customer downloads.
- **No JWT/JWKS authentication. No separate authentication system.**

## 8. Payment Integration (Stripe Test Mode)
- Stripe runs in **Test Mode**.
- Payment flow:
  1. Client requests checkout.
  2. Server validates session/cart/products and creates pending `order`, `orderItems`, and `payment` records.
  3. Server creates Stripe Checkout Session and returns redirect URL/session data.
  4. Stripe webhook confirms payment result.
  5. Server verifies webhook signature and updates payment/order status idempotently.
- Stripe-specific logic is isolated in `modules/payments/` (and `config/stripe.ts`) so another provider can be added later.
- No seller payout/commission/Stripe Connect logic in MVP.

## 9. File Upload & Secure Download
- **Uploads:** Multer handles multipart uploads for product files and preview images.
  - Validate file presence, type, and size.
  - Store files in private local storage (`uploads/`) for MVP.
  - Save file metadata/keys in MongoDB (not public file paths).
- **Downloads:**
  - Client requests download through API.
  - Server validates session.
  - Server verifies the user purchased the product and payment/order is paid.
  - Server returns a secure, short-lived download mechanism (e.g., signed tokenized URL or controlled stream).
  - No direct public access to private product files.

## 10. Security Considerations
- Independent Better Auth session validation on every protected endpoint.
- Role and ownership authorization checks.
- Manual/lightweight request validation (no Zod/extra validation libs for now).
- Multer limits for file size/type.
- Private storage for digital assets; never expose raw storage paths.
- Stripe webhook signature verification and idempotent processing.
- Consistent error responses without leaking sensitive details.
- CORS configured for the client origin.

## 11. MVP Scope
### In scope
- Auth/session-protected APIs for customer/seller/admin flows.
- Seller registration and admin approval/suspension.
- Product CRUD, listing, search/filter.
- Stripe Test Mode checkout + webhook-confirmed orders/payments.
- Purchase history and secure downloads.
- Reviews for purchased products.
- Admin management for users/sellers/products/orders/reviews.

### Explicit exclusions (not in MVP)
- Seller earnings dashboard
- Marketplace commission calculation
- Admin commission management
- Seller wallet or payout requests
- Stripe Connect
- Automated seller payouts

## 12. Development Phases (feature-by-feature)
1. **Foundation** — Express+TS setup, env config, MongoDB Atlas connection, health route.
2. **Auth** — Better Auth session integration and session/role middlewares.
3. **Seller onboarding** — seller profile creation + admin approval/suspension.
4. **Products** — seller product CRUD and public product listing/detail APIs.
5. **Uploads** — Multer file/image upload and private storage metadata.
6. **Orders/Checkout** — cart checkout API, pending order/payment creation, Stripe session.
7. **Webhook & payments** — Stripe webhook verification and idempotent status updates.
8. **Downloads** — paid-ownership checks and secure download delivery.
9. **Reviews** — purchased-product review APIs.
10. **Admin** — moderation/management endpoints and hardening.

Each phase is implemented and tested before moving to the next.
