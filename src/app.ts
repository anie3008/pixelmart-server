import express, { type Express } from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./config/auth.ts";
import { routes } from "./routes/index.ts";
import { errorHandler } from "./middlewares/errorHandler.ts";

export const app: Express = express();

app.use(
  cors({
    origin: "http://localhost:3000",
    credentials: true,
  })
);

// Better Auth needs the raw Node request before express.json() consumes the body.
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());
app.use(routes);
app.use(errorHandler);
