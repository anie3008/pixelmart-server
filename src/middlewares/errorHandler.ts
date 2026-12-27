import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../lib/httpError.ts";

interface MongoDuplicateKeyError {
  code?: number;
  keyPattern?: Record<string, unknown>;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  const mongoError = err as MongoDuplicateKeyError;
  if (mongoError && mongoError.code === 11000) {
    res.status(409).json({
      success: false,
      error: {
        message: "A conflicting record already exists.",
      },
    });
    return;
  }

  console.error("Unhandled error:", err);
  res.status(500).json({
    success: false,
    error: {
      message: "Internal server error.",
    },
  });
}
