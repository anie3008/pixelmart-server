# PixelMart Server — AGENTS Guide

## 1. Purpose
This file defines how AI agents and contributors should work in `pixelmart-server`.
Follow these rules to keep the backend simple, secure, and aligned with the approved PixelMart MVP.

## 2. Tech & Project Constraints
- **Runtime/Framework:** Node.js + Express.js + **TypeScript**.
- **Database:** MongoDB Atlas with the **native MongoDB driver**.
- **Auth:** Better Auth **session-based** only.
- **Payments:** Stripe Test Mode.
- **Uploads:** Multer.
- **API style:** REST JSON.

### Hard constraints
- Do **not** introduce JWT/JWKS authentication.
- Do **not** implement a separate authentication system.
- Express must **independently validate sessions through Better Auth** before protected operations.
- Do **not** use Mongoose, Prisma, or PostgreSQL.
- Do **not** add Zod or additional validation libraries for now.
- Do **not** build the entire application at once.
- Do **not** add MVP-excluded features (seller earnings/commission, admin commission, wallet/payouts, Stripe Connect, automated payouts).

## 3. Coding Conventions
- Use **TypeScript** with simple, explicit types/interfaces.
- Keep modules small and readable; avoid deep abstraction.
- Use async/await and a shared async error wrapper for route handlers.
- Use consistent naming:
  - files: `feature.routes.ts`, `feature.controller.ts`, `feature.service.ts` (only when needed)
  - functions: `camelCase`
  - types/interfaces: `PascalCase`
  - constants/env keys: clear `UPPER_SNAKE_CASE` for env names
- Return consistent JSON responses and errors.
- Validate inputs with lightweight manual checks (required fields, types, ranges, allowed values) until a validation library is approved.
- Never log secrets, raw session tokens, or Stripe secrets.

## 4. Modular Backend Rules
- Primary organization is `src/modules/<feature>/`.
- Create only files needed for the current feature. A module can start with just routes + controller.
- Add `*.service.ts` only when logic is reused or complex (e.g., Stripe/payment logic).
- Shared infrastructure belongs in:
  - `src/config/` (env/auth/stripe)
  - `src/db/` (Mongo connection and collection access)
  - `src/middlewares/` (session, role, upload, errors)
  - `src/lib/` (small utilities)
  - `src/types/` (shared types)
- Do not create empty folders or unused layers.

## 5. Auth & Authorization Rules
- Use Better Auth session-based authentication.
- Before any protected operation, validate the session through Better Auth in Express middleware (`requireSession`).
- Attach authenticated user context to the request after session validation.
- Enforce role-based access with `requireRole` (`customer`, `seller`, `admin`).
- Enforce resource ownership where needed (seller owns product/order access; customer owns purchases/downloads/reviews).
- Require approved seller status for seller product/sales actions.
- Never trust client-provided role/ownership claims.

## 6. Database Rules
- Use MongoDB Atlas + native MongoDB driver only.
- Keep one shared Mongo client connection (`src/db/mongo.ts`).
- Access collections through typed helpers (`src/db/collections.ts`).
- Keep queries explicit and easy to read.
- Validate and convert IDs (`ObjectId`) at boundaries.
- Use purchase snapshots (`priceSnapshot`, product title snapshot) in order items.
- Add indexes when implementing related features (do not pre-create unused infrastructure).

## 7. Payments & File Security Rules
### Payments (Stripe Test Mode)
- Create pending order/payment records before or alongside checkout session creation as appropriate.
- Verify Stripe webhook signatures.
- Make webhook handling idempotent (safe on repeated events).
- Update order/payment status based on verified Stripe events.
- Keep Stripe-specific code isolated in `modules/payments/` and `config/stripe.ts`.

### Files (Multer + private storage)
- Accept uploads only through Multer-configured endpoints.
- Validate file type and size.
- Store product files/previews in private storage (`uploads/` for MVP), not public static paths.
- Store only file metadata/keys in MongoDB.
- For downloads, verify session + paid ownership before granting access.
- Use short-lived signed/tokenized download access or controlled streaming.

## 8. Development Workflow
1. **Inspect first** — understand existing code and patterns before changes.
2. **Work in small slices** — one feature/logical module at a time.
3. **Explain decisions** — briefly note important design choices.
4. **Keep changes scoped** — avoid unrelated refactors.
5. **Test before moving on** — verify endpoints/flows (success + key failure cases).
6. **Wait for approval** — proceed to next feature only after approval.

## 9. Do / Don't
### Do
- Keep code simple, readable, reusable, and maintainable.
- Follow the modular `modules/` structure.
- Enforce session validation and authorization on protected routes.
- Keep payment/file security rules explicit.

### Don't
- Don't add JWT/JWKS or a custom auth system.
- Don't add Mongoose/Prisma/PostgreSQL/Zod/unapproved libraries.
- Don't expose private files directly.
- Don't implement excluded MVP features.
- Don't create empty folders or overengineered layers.
- Don't modify unrelated code.
