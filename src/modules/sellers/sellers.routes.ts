import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import {
  approveSellerApplication,
  getMySellerApplication,
  getSellerApplicationById,
  listSellerApplications,
  rejectSellerApplication,
  submitSellerApplication,
} from "./sellers.controller.ts";

export const sellerApplicationsRouter = Router();
export const adminSellerApplicationsRouter = Router();

sellerApplicationsRouter.post(
  "/",
  requireSession,
  requireRole("buyer"),
  asyncHandler(submitSellerApplication),
);

sellerApplicationsRouter.get(
  "/me",
  requireSession,
  asyncHandler(getMySellerApplication),
);

adminSellerApplicationsRouter.get(
  "/",
  requireSession,
  requireRole("admin"),
  asyncHandler(listSellerApplications),
);

adminSellerApplicationsRouter.get(
  "/:id",
  requireSession,
  requireRole("admin"),
  asyncHandler(getSellerApplicationById),
);

adminSellerApplicationsRouter.patch(
  "/:id/approve",
  requireSession,
  requireRole("admin"),
  asyncHandler(approveSellerApplication),
);

adminSellerApplicationsRouter.patch(
  "/:id/reject",
  requireSession,
  requireRole("admin"),
  asyncHandler(rejectSellerApplication),
);
