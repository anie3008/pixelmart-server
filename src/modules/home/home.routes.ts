import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { getHomeMarketplaceData } from "./home.controller.ts";

export const homeRouter = Router();

homeRouter.get("/", asyncHandler(getHomeMarketplaceData));
