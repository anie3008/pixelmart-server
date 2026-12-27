import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import { createCheckoutOrder } from "./orders.controller.ts";

export const checkoutRouter = Router();

checkoutRouter.post("/", requireSession, requireRole("buyer"), asyncHandler(createCheckoutOrder));
