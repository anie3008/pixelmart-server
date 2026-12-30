import { Router, type NextFunction, type Request, type Response } from "express";
import { asyncHandler } from "../../lib/asyncHandler.ts";
import { getAiRecommendations } from "./ai.controller.ts";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const MAX_TRACKED_IPS = 1000;

const requestBuckets = new Map<string, { count: number; resetAt: number }>();

// Lightweight in-memory rate limit for the AI endpoint (no extra dependency).
function aiRateLimit(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || "unknown";
  let bucket = requestBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    requestBuckets.set(key, bucket);
  }

  if (requestBuckets.size > MAX_TRACKED_IPS) {
    for (const [ip, entry] of requestBuckets) {
      if (entry.resetAt <= now) requestBuckets.delete(ip);
    }
  }

  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX_REQUESTS) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfter));
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many AI searches. Please wait a moment and try again.",
      },
    });
    return;
  }

  next();
}

export const aiRouter = Router();

aiRouter.post("/recommendations", aiRateLimit, asyncHandler(getAiRecommendations));
