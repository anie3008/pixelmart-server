import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import { productUploadFields } from "../../middlewares/upload.ts";
import {
  approveProductAdmin,
  createProduct,
  deleteMyProduct,
  getMyProductById,
  getProductByIdAdmin,
  getPublicProductBySlug,
  listMyProducts,
  listProductsAdmin,
  listPublicProducts,
  rejectProductAdmin,
  updateMyProduct,
} from "./products.controller.ts";

export const publicProductsRouter = Router();
export const sellerProductsRouter = Router();
export const adminProductsRouter = Router();

sellerProductsRouter.post(
  "/",
  requireSession,
  requireRole("seller"),
  productUploadFields,
  asyncHandler(createProduct),
);

sellerProductsRouter.get(
  "/",
  requireSession,
  requireRole("seller"),
  asyncHandler(listMyProducts),
);

sellerProductsRouter.get(
  "/:id",
  requireSession,
  requireRole("seller"),
  asyncHandler(getMyProductById),
);

sellerProductsRouter.patch(
  "/:id",
  requireSession,
  requireRole("seller"),
  productUploadFields,
  asyncHandler(updateMyProduct),
);

sellerProductsRouter.delete(
  "/:id",
  requireSession,
  requireRole("seller"),
  asyncHandler(deleteMyProduct),
);

adminProductsRouter.get(
  "/",
  requireSession,
  requireRole("admin"),
  asyncHandler(listProductsAdmin),
);

adminProductsRouter.get(
  "/:id",
  requireSession,
  requireRole("admin"),
  asyncHandler(getProductByIdAdmin),
);

adminProductsRouter.patch(
  "/:id/approve",
  requireSession,
  requireRole("admin"),
  asyncHandler(approveProductAdmin),
);

adminProductsRouter.patch(
  "/:id/reject",
  requireSession,
  requireRole("admin"),
  asyncHandler(rejectProductAdmin),
);

publicProductsRouter.get("/", asyncHandler(listPublicProducts));
publicProductsRouter.get("/:slug", asyncHandler(getPublicProductBySlug));
