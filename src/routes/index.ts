import { Router, type Request, type Response } from "express";

export const routes = Router();
export const apiV1Router = Router();

// Existing welcome endpoint (preserved).
routes.get("/", (_req: Request, res: Response) => {
  res.send("Welcome to the Pixelmart");
});

// Feature routes will be mounted on apiV1Router as modules are implemented.
// Example: apiV1Router.use("/products", productRoutes);
routes.use("/api/v1", apiV1Router);
