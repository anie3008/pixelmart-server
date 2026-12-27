import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import { downloadPurchasedProductFile } from "../orders/orders.purchases.controller.ts";

export const downloadsRouter = Router();

downloadsRouter.get(
  "/products/:productId/files/:fileIndex",
  requireSession,
  requireRole("buyer"),
  asyncHandler(downloadPurchasedProductFile),
);
