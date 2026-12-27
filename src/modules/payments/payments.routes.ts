import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { handleStripeWebhook } from "./payments.controller.ts";

export const paymentsWebhookRouter = Router();

// Raw body is provided by app-level express.raw() middleware for this path.
paymentsWebhookRouter.post("/", asyncHandler(handleStripeWebhook));
