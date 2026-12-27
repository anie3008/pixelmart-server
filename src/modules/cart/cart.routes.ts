import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { requireSession } from "../../middlewares/requireSession.ts";
import { requireRole } from "../../middlewares/requireRole.ts";
import {
  addCartItem,
  clearCart,
  getMyCart,
  removeCartItem,
} from "./cart.controller.ts";

export const cartRouter = Router();

cartRouter.get("/", requireSession, requireRole("buyer"), asyncHandler(getMyCart));
cartRouter.post("/items", requireSession, requireRole("buyer"), asyncHandler(addCartItem));
cartRouter.delete("/items/:productId", requireSession, requireRole("buyer"), asyncHandler(removeCartItem));
cartRouter.delete("/", requireSession, requireRole("buyer"), asyncHandler(clearCart));
