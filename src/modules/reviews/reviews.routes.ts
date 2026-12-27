import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import {
  createProductReview,
  listProductReviews,
  updateMyProductReview,
} from "./reviews.controller.ts";

export const productReviewsRouter = Router();

productReviewsRouter.get("/:id/reviews", asyncHandler(listProductReviews));
productReviewsRouter.post(
  "/:id/reviews",
  requireSession,
  requireRole("buyer"),
  asyncHandler(createProductReview),
);
productReviewsRouter.patch(
  "/:id/reviews/me",
  requireSession,
  requireRole("buyer"),
  asyncHandler(updateMyProductReview),
);
