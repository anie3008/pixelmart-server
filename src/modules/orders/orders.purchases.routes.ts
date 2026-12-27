import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import { listMyPurchases } from "./orders.purchases.controller.ts";

export const ordersRouter = Router();

ordersRouter.get("/my-purchases", requireSession, requireRole("buyer"), asyncHandler(listMyPurchases));
