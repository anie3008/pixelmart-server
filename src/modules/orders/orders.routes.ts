import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import { createCheckoutOrder } from "./orders.controller.ts";
import { createCheckoutSession } from "../payments/payments.controller.ts";

export const checkoutRouter = Router();

checkoutRouter.post("/", requireSession, requireRole("buyer"), asyncHandler(createCheckoutOrder));
checkoutRouter.post("/session", requireSession, requireRole("buyer"), asyncHandler(createCheckoutSession));
