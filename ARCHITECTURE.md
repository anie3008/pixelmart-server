# PixelMart Server — Architecture

## 1. Overview
PixelMart is a multi-vendor digital marketplace initially targeting Bangladesh. This repository (`pixelmart-server`) is the **Express.js backend API**. It provides REST endpoints for authentication/session validation, seller applications, product management, orders, Stripe payments, secure downloads, reviews, seller sales/earnings reporting, and admin operations.

The server is the source of truth for business rules, data, authorization, payment verification, and private file access.

## 2. Technology Stack
- **Runtime/Framework:** Node.js + Express.js
- **Language:** TypeScript (throughout)
- **Database:** MongoDB Atlas
- **DB Driver:** Native MongoDB Driver (`mongodb`) — no Mongoose
- **Authentication:** Better Auth (session-based, MongoDB Adapter)
- **Payments:** Stripe Test Mode
- **File Uploads:** Multer
- **API Style:** REST (JSON), base path `/api/v1`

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
- Compute seller sales/earnings reporting with the fixed 10% PixelMart platform fee.
- Verify paid ownership before allowing digital downloads.

**Client (`pixelmart-client`):**
- Renders UI and calls server REST APIs.
- Uses session-aware UX but does not enforce security.

## 4. Folder Organization (modular)
The backend uses a **modular, feature-oriented** structure. Each module contains only the files it needs. No empty folders and no unnecessary layers.

### Current implemented structure (foundation)
```text
pixelmart-server/
  ARCHITECTURE.md
  AGENTS.md
  package.json
  tsconfig.json
  tsconfig.build.json
  src/
    app.ts                      # Express app setup (middlewares, route mounting)
    server.ts                   # server startup / port listening
    config/
      env.ts                    # environment variable loading/reading
    routes/
      index.ts                  # central route registration (/ and /api/v1 mount point)
```

### Target structure (as features are implemented)
Directories/files below are created only when the related feature is implemented.

```text
pixelmart-server/
  ARCHITECTURE.md
  AGENTS.md
  src/
    app.ts                      # Express app setup (middlewares, routes, error handler)
    server.ts                   # bootstrap env/db/auth and start server

    config/
      env.ts                    # environment variable loading/reading
      auth.ts                   # Better Auth server configuration (MongoDB Adapter)
      imgbb.ts                  # server-side imgbb API config/upload helper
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
      sellers/                  # seller applications, approval, sales/earnings summary
        sellers.routes.ts
        sellers.controller.ts
      categories/               # admin-only category management
        categories.routes.ts
        categories.controller.ts
      products/                 # product CRUD/submit/review/moderation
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

    routes/
      index.ts                  # central API route registration (mounts module routers)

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
      earnings.ts               # fixed 10% PixelMart fee / seller earnings calculation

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
- `routes/index.ts` is the central place to mount feature routers (including the `/api/v1` base path).
- No repository/ORM abstraction layers.
- Do not create empty folders or placeholder files before they are needed.

## 5. Database Strategy (MongoDB Atlas + Native Driver)
- Use **MongoDB Atlas** with the official **native MongoDB driver**.
- No Mongoose, no Prisma, no PostgreSQL.
- `db/mongo.ts` manages a single MongoClient connection; `db/collections.ts` exposes typed collection accessors.
- Keep queries explicit and readable; validate/convert `ObjectId` at API boundaries.
- All app collections include `createdAt` and `updatedAt`.
- Money is stored as integer minor units (e.g., paisa for BDT) to avoid floating-point errors.
- Add indexes when implementing related features; avoid unused pre-created infrastructure.

## 6. Database Design (Collections, Fields & Indexes)

### Better Auth collections (managed by Better Auth MongoDB Adapter)
- `user`: Better Auth auth fields plus **additional fields** declared in `config/auth.ts`:
  - `role` (`buyer` | `seller` | `admin`, default `buyer`) — **Admin-approved only**; never self-assigned.
  - `status` (`active` | `suspended`, default `active`).
  - `image` (optional imgbb profile photo URL).
- `session`, `account`, `verification`: standard Better Auth collections.
- **Email verification is not implemented** in this version; registration signs the user in immediately.
- Passwords are hashed and managed exclusively by Better Auth; no plain-text passwords are stored.

### `sellerApplications`
- `_id`, `userId` (ObjectId ref `user`), `storeName` (required), `storeDescription` (required), `contactInfo` (required), `status` (`pending` | `approved` | `rejected`), `reviewedBy?` (ObjectId ref admin `user`), `reviewNote?`, `createdAt`, `updatedAt`
- Store information lives here, **separate from the user's personal profile** (no separate seller-store collection in this version).
- `storeName` must be unique among active (approved) seller applications/stores; enforced by backend validation.
- Submitted applications always start as `pending`; submitting never changes `user.role`.
- Application status is **not** a stakeholder role; only Admin changes status. Approval changes `user.role` from `buyer` to `seller`; rejection keeps `buyer`.

### `categories` (Admin-managed)
- `_id`, `name`, `slug` (unique), `createdAt`, `updatedAt`
- Indexes: `{ slug: 1 }` unique.
- Each product references one primary category.

### `products`
- `_id`, `sellerId` (ObjectId ref `user` with role `seller`), `title`, `slug` (unique), `description`, `categoryId` (ObjectId ref `categories`), `tags` (optional string[]), `price` (regular, integer minor units), `discountPrice?` (integer, must be lower than `price`), `currency` (`BDT`), `thumbnail` `{ key, url, name }`, `previewImages` `[{ key, url, name }]`, `files` `[{ key, originalName, size, mimeType }]` (private), `status` (`pending` | `approved` | `rejected`), `rejectionReason?`, `createdAt`, `updatedAt`
- **No `draft` status:** creating a product submits it directly with `pending` status.
- Indexes: `{ slug: 1 }` unique, `{ sellerId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`, `{ categoryId: 1, status: 1 }`, simple search index on `title`, `description`, `tags` for MVP.

### `orders`
- `_id`, `buyerId` (ObjectId ref `user`), `totalAmount` (integer minor units), `currency`, `status` (`pending` | `paid` | `failed` | `cancelled`), `stripeSessionId?`, `createdAt`, `updatedAt`
- Indexes: `{ buyerId: 1, createdAt: -1 }`, `{ status: 1 }`, `{ stripeSessionId: 1 }`.

### `orderItems`
- `_id`, `orderId` (ObjectId ref `orders`), `productId` (ObjectId ref `products`), `sellerId` (ObjectId ref `user`), `productTitleSnapshot`, `priceSnapshot` (integer minor units), `platformFeeSnapshot` (integer, 10% of `priceSnapshot`), `sellerEarningsSnapshot` (integer, 90% of `priceSnapshot`), `createdAt`
- Snapshots preserve purchase details and fixed seller earnings even if product prices change later.
- Indexes: `{ orderId: 1 }`, `{ productId: 1 }`, `{ sellerId: 1 }`.

### `payments`
- `_id`, `orderId` (ObjectId ref `orders`), `buyerId` (Better Auth user ID string), `provider` (`stripe`), `stripeSessionId`, `stripePaymentIntentId?`, `amount`, `currency`, `status` (`pending` | `succeeded` | `failed`), `lastProcessedEventId?`, `createdAt`, `updatedAt`
- Indexes: `{ stripeSessionId: 1 }` unique, `{ orderId: 1 }`, `{ buyerId: 1, createdAt: -1 }`, `{ stripePaymentIntentId: 1 }`.

### Stripe Test Mode integration
- `src/config/stripe.ts` creates the reusable Stripe client from `STRIPE_SECRET_KEY`; `STRIPE_PUBLISHABLE_KEY` is not exposed by the backend.
- `POST /api/v1/checkout/session` verifies Better Auth session + buyer role + order ownership, reads orderItems and price snapshots from MongoDB, and creates/reuses a Stripe Checkout Session. Line items use `priceSnapshot` only (BDT minor units); platform fee/earnings snapshots remain unchanged.
- `POST /api/v1/payments/webhook` receives the raw body (`express.raw` before `express.json()`) and verifies `stripe-signature` with `STRIPE_WEBHOOK_SECRET`.
- Webhook events (`checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`) are processed idempotently with atomic payment status transitions; MongoDB transactions are used when supported with a non-transactional fallback.
- Only confirmed successful payment updates payment to `succeeded` / order to `paid` and removes the purchased `productId`s from the buyer's cart; unrelated cart items remain untouched.

### `carts`
- `_id`, `buyerId` (Better Auth user ID string, unique), `items` (`[{ productId: ObjectId ref products, addedAt: Date }]`), `createdAt`, `updatedAt`
- Indexes: `{ buyerId: 1 }` unique, `{ "items.productId": 1 }`.
- One cart per buyer; a product can appear only once (quantity is always 1 for digital products).

### `reviews`
- `_id`, `productId` (ObjectId ref `products`), `buyerId` (ObjectId ref `user`), `rating` (1–5), `comment`, `createdAt`, `updatedAt`
- Indexes: `{ productId: 1, buyerId: 1 }` unique, `{ productId: 1, createdAt: -1 }`.

### Reporting calculation (fixed 10% PixelMart platform fee)
- On successful payment confirmation, each paid `orderItem` records:
  - `platformFeeSnapshot = Math.round(priceSnapshot * 0.10)`
  - `sellerEarningsSnapshot = priceSnapshot - platformFeeSnapshot`
- Seller **total sales** = sum of `priceSnapshot` for the seller's `orderItems` in `paid` orders.
- Seller **earnings** = sum of `sellerEarningsSnapshot` for the same items.
- Reporting is display-only; no seller wallet, payout requests, or automated payouts in MVP.

## 7. Authentication, User Management & Authorization
- Authentication is **Better Auth session-based**, configured with the **Better Auth MongoDB Adapter** (MongoDB Atlas).
- **Email verification is not implemented.** Newly registered users are signed in immediately.
- Express must **independently validate sessions through Better Auth** before protected operations.
- `requireSession` middleware validates the session and attaches the authenticated user context (including `role` and `status`) to the request.
- `requireRole` middleware enforces role access (`buyer`, `seller`, `admin`).
- `user.role` and `user.status` are additional fields on the Better Auth `user` document; `role` is Admin-approved only, never accepted from client registration/application input.
- Ownership checks are required for seller product/order/sales operations and buyer downloads/reviews.
- **No JWT/JWKS authentication. No separate authentication system.**

### Registration & validation
- Fields: `name` (required), `email` (required, valid format, unique), `password` (required, minimum 6 characters, at least one uppercase and one lowercase letter), optional `image` (profile photo).
- Validate required fields and password strength on the backend (as well as frontend); return clear, user-friendly messages including duplicate-email errors.
- Better Auth performs secure password hashing and account creation; never store plain-text passwords.
- Optional profile photo: client uploads to imgbb through a server endpoint; imgbb API credentials stay server-side (`config/imgbb.ts`, env vars) and the resulting URL is stored in `user.image`.
- Every new account receives `buyer` role by default and is redirected to the Buyer homepage after registration.

### Roles & seller approval
- Exactly three stakeholder roles: `admin`, `seller`, `buyer`.
- Never trust client-supplied roles or permissions; only an authorized Admin can change roles via trusted server-side endpoints.
- Seller approval workflow:
  1. A `buyer` submits a seller application via "Become a Seller" with required `storeName`, `storeDescription`, `contactInfo`; `storeName` must be unique among approved seller applications (backend-enforced).
  2. Store information is kept in `sellerApplications`, separate from the user's personal profile. No separate seller-store collection exists in this version.
  3. Submitted applications start as `pending`; submitting an application never grants Seller permissions.
  4. Admin reviews pending applications and is the only actor allowed to approve or reject them.
  5. On approval, the backend changes `user.role` from `buyer` to `seller`; on rejection, the user remains `buyer`.
  6. Application status (`pending` | `approved` | `rejected`) is separate from stakeholder role.
- All role changes and seller approvals require server-side Admin authorization and session validation.

## 8. Payment Integration (Stripe Test Mode)
- Stripe runs in **Test Mode**.
- Payment flow:
  1. Client requests checkout.
  2. Server validates session/cart/products and creates pending `order`, `orderItems`, and `payment` records.
  3. Server creates a Stripe Checkout Session and returns the redirect URL/session data.
  4. Stripe webhook confirms payment result.
  5. Server verifies webhook signature and updates payment/order status idempotently; on paid confirmation, computes `platformFeeSnapshot` (10%) and `sellerEarningsSnapshot` (90%) per `orderItem`.
- Stripe-specific logic is isolated in `modules/payments/` and `config/stripe.ts` so another provider can be added later.
- No seller wallet, payout requests, automated payouts, or Stripe Connect in MVP.

## 9. Product Management & Approval Workflow
- **Ownership:** Sellers may create, edit, resubmit, and delete only their own products; the backend verifies `product.sellerId` matches the authenticated seller on every mutation.
- **Categories:** Admin-only create/rename/delete. One primary category per product; Sellers select an existing `categoryId`.
- **Tags:** Optional; searchable; Admin can moderate inappropriate/misleading tags.
- **Pricing:** Seller sets `price`; optional `discountPrice` must be strictly lower than `price`. No min/max price limits, no discount scheduling/expiry, no Admin approval needed for price changes.
- **Statuses:** `pending` | `approved` | `rejected` (**no `draft` status**).
  1. Seller creates a product -> saved directly with `pending` status for Admin review.
  2. Admin approves -> `approved` (publicly discoverable), or rejects -> `rejected` with an optional rejection reason (unpublished).
  3. Rejected products can be edited and resubmitted by the Seller (`pending`).
  4. Editing an `approved` product saves changes that become publicly visible immediately; no additional Admin review required.
- **Public visibility:** Only `approved` products appear in public marketplace listings/details.
- **Admin moderation:** Admin can moderate published products and remove products when necessary.
- **Deferred decisions:** exact maximum upload size, final downloadable file-format allowlist, file-storage provider, product deletion behavior for products with existing purchases, and buyer download-access policy after product deletion.

## 10. File Upload & Secure Download
- **Uploads:** Multer handles multipart uploads for one required thumbnail, optional multiple preview images, and multiple downloadable product files.
  - Validate file presence, type, and size (exact size limit and final file allowlist decided during technical planning; target formats include ZIP, PDF, PNG, JPG, PSD, AI, FIG, and source-code archives).
  - Store original downloadable files in private local storage (`uploads/`) for MVP; preview images and thumbnail are publicly visible.
  - Save file metadata/keys in MongoDB (not public file paths for private files).
- **Downloads:**
  - Client requests download through API.
  - Server validates session.
  - Server verifies the user purchased the product and payment/order is paid (multiple files per product supported).
  - Server returns a secure, short-lived download mechanism (e.g., signed tokenized URL or controlled stream).
  - Guests and buyers without a valid purchase cannot access original files; no direct public access to private product files.

## 11. REST API Design (`/api/v1`)

### Response conventions
- Success: `{ "success": true, "data": ..., "message": "..." }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": ... } }`
- Pagination/filtering: query params such as `page`, `limit`, `status`, `category`, `search`, `sort`.
- Protected routes require `requireSession` (+ role/ownership checks). Validation is lightweight manual checks (no Zod yet).
- File uploads use `multipart/form-data` (Multer); private files are never served statically.

### Auth & users
| Method | Path | Access | Purpose |
|---|---|---|---|
| `ALL` | `/api/auth/*` | Public/Auth | Better Auth handler (sign up, sign in, sign out, session). No email verification. |
| `GET` | `/api/v1/me` | Authenticated | Current user profile (`name`, `email`, `image`, `role`, `status`). |
| `PATCH` | `/api/v1/me` | Authenticated | Update allowed profile fields (`name`, `image` URL after imgbb upload). |
| `POST` | `/api/v1/uploads/profile-photo` | Authenticated | Upload to imgbb via server; returns image URL. |
| `GET` | `/api/v1/admin/users` | Admin | List users. |
| `PATCH` | `/api/v1/admin/users/:id/status` | Admin | Activate/suspend user. |
| `PATCH` | `/api/v1/admin/users/:id/role` | Admin | Trusted Admin-only role change (e.g., granting seller/admin). |

### Seller applications & sales reporting
| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/seller-applications` | Buyer | Submit "Become a Seller" (`storeName`, `storeDescription`, `contactInfo`) -> `pending`. |
| `GET` | `/api/v1/seller-applications/me` | Authenticated | Current user's application/status/store info. |
| `GET` | `/api/v1/admin/seller-applications?status=pending` | Admin | List seller applications. |
| `PATCH` | `/api/v1/admin/seller-applications/:id/approve` | Admin | Approve -> `user.role = seller`. |
| `PATCH` | `/api/v1/admin/seller-applications/:id/reject` | Admin | Reject with optional note; role stays `buyer`. |
| `GET` | `/api/v1/seller/sales-summary` | Seller | Seller total sales, 10% PixelMart platform fee total, and net earnings (from paid orders). |

### Categories
| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/categories` | Public | List categories. |
| `POST` | `/api/v1/admin/categories` | Admin | Create category. |
| `PATCH` | `/api/v1/admin/categories/:id` | Admin | Rename/update category. |
| `DELETE` | `/api/v1/admin/categories/:id` | Admin | Delete category (guard if in use). |

### Products
| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/products` | Public | List `approved` products (`search`, `category`, `tag`, `minPrice`, `maxPrice`, `sort`, `page`). |
| `GET` | `/api/v1/products/:slug` | Public | Approved product detail. |
| `POST` | `/api/v1/seller/products` | Seller | Create product directly with `pending` status (multipart upload supported). |
| `GET` | `/api/v1/seller/products` | Seller | List own products (all statuses). |
| `GET` | `/api/v1/seller/products/:id` | Seller (owner) | Get own product. |
| `PATCH` | `/api/v1/seller/products/:id` | Seller (owner) | Edit own product; approved-product edits go live immediately. |
| `POST` | `/api/v1/seller/products/:id/resubmit` | Seller (owner) | Resubmit a `rejected` product -> `pending`. |
| `DELETE` | `/api/v1/seller/products/:id` | Seller (owner) | Delete own product (behavior with existing purchases deferred). |
| `GET` | `/api/v1/admin/products?status=pending` | Admin | List products for moderation. |
| `PATCH` | `/api/v1/admin/products/:id/approve` | Admin | Approve product -> `approved`. |
| `PATCH` | `/api/v1/admin/products/:id/reject` | Admin | Reject product with reason -> `rejected`. |
| `PATCH` | `/api/v1/admin/products/:id` | Admin | Moderate published product. |

### Shopping cart & checkout
| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/cart` | Buyer | Get cart with current product information. |
| `POST` | `/api/v1/cart/items` | Buyer | Add an approved product (`productId`) from an active seller; unique per cart. |
| `DELETE` | `/api/v1/cart/items/:productId` | Buyer | Remove an item from cart. |
| `DELETE` | `/api/v1/cart` | Buyer | Clear cart. |
| `POST` | `/api/v1/checkout` | Buyer | Revalidate cart/prices, create pending order + orderItems with 10% fee snapshots (no Stripe/payment records; cart retained). |

### Checkout, orders & payments
| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/checkout` | Buyer | Revalidate cart/prices, create pending order + orderItems with 10% fee snapshots (no Stripe/payment records; cart retained). |
| `POST` | `/api/v1/checkout/session` | Buyer | Create Stripe Checkout Session for an existing pending/failed order (`orderId`). Verifies ownership, fetches orderItems from DB, uses server-side snapshots only, creates pending payment record, returns Stripe Checkout URL. |
| `GET` | `/api/v1/orders/me` | Buyer | Purchase history. |
| `GET` | `/api/v1/orders/:id` | Buyer (owner) | Order detail. |
| `GET` | `/api/v1/seller/orders` | Seller | Orders containing seller's products (includes per-item gross, 10% fee, earnings). |
| `GET` | `/api/v1/admin/orders` | Admin | All orders. |
| `POST` | `/api/v1/payments/webhook` | Stripe signature | Verify Stripe webhook signature (raw body + `STRIPE_WEBHOOK_SECRET`) and update payment/order idempotently. No session auth. |
| `GET` | `/api/v1/payments/session/:sessionId` | Buyer (owner) | Payment status lookup for success/cancel page. |

### Downloads & reviews
| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/orders/:orderId/downloads` | Buyer (owner, paid) | List downloadable files for a paid order. |
| `GET` | `/api/v1/downloads/:productId/:fileKey` | Buyer (owner, paid) | Authorized file download / short-lived signed URL. |
| `GET` | `/api/v1/products/:productId/reviews` | Public | List reviews for a product. |
| `POST` | `/api/v1/products/:productId/reviews` | Buyer (paid purchase) | Create review (one per product). |
| `DELETE` | `/api/v1/admin/reviews/:id` | Admin | Moderate/remove review. |

## 12. Security Considerations
- Independent Better Auth session validation on every protected endpoint.
- Role and ownership authorization checks (seller product/order/sales ownership, admin-only approval/category management, admin-only role changes).
- Backend validation of registration fields/password strength; Better Auth password hashing; imgbb credentials kept server-side only; email verification intentionally not implemented.
- Only `approved` products are publicly discoverable; all status transitions are enforced server-side.
- Private original files; purchase-based download authorization.
- Manual/lightweight request validation (no Zod/extra validation libs for now).
- Multer limits for file size/type.
- Private storage for digital assets; never expose raw storage paths.
- Stripe webhook signature verification and idempotent processing.
- Consistent error responses without leaking sensitive details.
- CORS configured for the client origin.

## 13. MVP Scope
### In scope
- Auth/session-protected APIs for buyer/seller/admin flows (no email verification).
- Registration (email/password validation, optional imgbb profile photo), buyer default role, seller application submission ("Become a Seller") with store info in the application and unique active store name, Admin approval/rejection with role change, Admin user management.
- Admin category management; Seller product CRUD, rejection-resubmission; Admin approval/rejection with reasons and moderation.
- Public listing/search/filter of approved products only.
- Stripe Test Mode checkout + webhook-confirmed orders/payments.
- Seller total sales and earnings reporting with fixed 10% PixelMart platform fee (display-only).
- Purchase history and secure downloads.
- Reviews for purchased products.
- Admin management for users/sellers/products/orders/reviews.

### Explicit exclusions (not in MVP)
- Admin commission management (10% is fixed)
- Seller wallet or payout requests
- Stripe Connect
- Automated seller payouts
- Email verification
- Separate seller-store collection
- Product `draft` status
- Discount scheduling/expiry dates
- Demo videos and live demo links

## 14. Development Phases (feature-by-feature)
1. **Foundation** — Express+TS setup, env config, MongoDB Atlas connection, health route.
2. **Auth & user management** — Better Auth + MongoDB Adapter (`user.role`/`status` additional fields, no email verification), registration validation, imgbb photo upload, session/role middlewares, seller application + Admin approval/role change.
3. **User management** — Admin user listing, role/suspension management.
4. **Categories & Products** — admin category CRUD; seller product CRUD (created as `pending`, resubmit rejected); approval workflow; public listing/detail of approved products.
5. **Uploads** — Multer thumbnail/preview/multiple private file uploads and storage metadata.
6. **Orders/Checkout** — cart checkout API, pending order/payment creation, Stripe session.
7. **Webhook & payments** — Stripe webhook verification, idempotent status updates, 10% fee/earnings snapshots.
8. **Seller sales/earnings** — total sales, platform fee, and net earnings summary/order views.
9. **Downloads** — paid-ownership checks and secure download delivery.
10. **Reviews** — purchased-product review APIs.
11. **Admin** — moderation/management endpoints and hardening.

Each phase is implemented and tested before moving to the next.
