import { Router, type Request, type Response } from "express";
import {
  adminSellerApplicationsRouter,
  sellerApplicationsRouter,
} from "../modules/sellers/sellers.routes.ts";
import {
  adminCategoriesRouter,
  categoriesRouter,
} from "../modules/categories/categories.routes.ts";
import {
  adminProductsRouter,
  publicProductsRouter,
  sellerProductsRouter,
} from "../modules/products/products.routes.ts";
import { cartRouter } from "../modules/cart/cart.routes.ts";
import { checkoutRouter } from "../modules/orders/orders.routes.ts";
import { ordersRouter } from "../modules/orders/orders.purchases.routes.ts";
import { downloadsRouter } from "../modules/orders/downloads.routes.ts";
import { productReviewsRouter } from "../modules/reviews/reviews.routes.ts";
import { homeRouter } from "../modules/home/home.routes.ts";
import { aiRouter } from "../modules/ai/ai.routes.ts";

export const routes = Router();
export const apiV1Router = Router();

// Existing welcome endpoint (preserved).
routes.get("/", (_req: Request, res: Response) => {
  res.send("Welcome to the Pixelmart");
});

apiV1Router.use("/home", homeRouter);
apiV1Router.use("/ai", aiRouter);
apiV1Router.use("/seller-applications", sellerApplicationsRouter);
apiV1Router.use("/admin/seller-applications", adminSellerApplicationsRouter);
apiV1Router.use("/categories", categoriesRouter);
apiV1Router.use("/admin/categories", adminCategoriesRouter);
apiV1Router.use("/products", productReviewsRouter);
apiV1Router.use("/products", publicProductsRouter);
apiV1Router.use("/seller/products", sellerProductsRouter);
apiV1Router.use("/admin/products", adminProductsRouter);
apiV1Router.use("/cart", cartRouter);
apiV1Router.use("/checkout", checkoutRouter);
apiV1Router.use("/orders", ordersRouter);
apiV1Router.use("/downloads", downloadsRouter);

routes.use("/api/v1", apiV1Router);
