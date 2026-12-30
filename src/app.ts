import express, { type Express } from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { getAuth } from "./config/auth.ts";
import { env } from "./config/env.ts";
import { routes } from "./routes/index.ts";
import { errorHandler } from "./middlewares/errorHandler.ts";
import { paymentsWebhookRouter } from "./modules/payments/payments.routes.ts";

export const app: Express = express();

app.use(
  cors({
    origin: env.clientUrls,
    credentials: true,
  })
);

// Better Auth needs the raw Node request before express.json() consumes the body.
// The handler is resolved lazily so auth (and its MongoDB adapter) is only created after DB connect.
app.all("/api/auth/*splat", (req, res, next) => {
  Promise.resolve(toNodeHandler(getAuth())(req, res)).catch(next);
});

// Stripe webhook signature verification requires the raw request body.
app.use("/api/v1/payments/webhook", express.raw({ type: "application/json" }));

app.use(express.json());
app.use("/api/v1/payments/webhook", paymentsWebhookRouter);
app.use(routes);
app.use(errorHandler);
