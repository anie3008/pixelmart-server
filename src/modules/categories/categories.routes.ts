import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import {
  createCategory,
  deleteCategory,
  getCategoryById,
  listCategories,
  updateCategory,
} from "./categories.controller.ts";

export const categoriesRouter = Router();
export const adminCategoriesRouter = Router();

categoriesRouter.get("/", asyncHandler(listCategories));
categoriesRouter.get("/:id", asyncHandler(getCategoryById));

adminCategoriesRouter.post(
  "/",
  requireSession,
  requireRole("admin"),
  asyncHandler(createCategory),
);

adminCategoriesRouter.patch(
  "/:id",
  requireSession,
  requireRole("admin"),
  asyncHandler(updateCategory),
);

adminCategoriesRouter.delete(
  "/:id",
  requireSession,
  requireRole("admin"),
  asyncHandler(deleteCategory),
);
