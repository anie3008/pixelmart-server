import type { Request, Response } from "express";
import { HttpError } from "../../lib/httpError.ts";
import { recommendProducts } from "./ai.service.ts";

const MIN_QUERY_LENGTH = 3;
const MAX_QUERY_LENGTH = 500;

function parseQuery(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "query is required and must be text.");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HttpError(400, "query is required.");
  }
  if (trimmed.length < MIN_QUERY_LENGTH) {
    throw new HttpError(400, `query must be at least ${MIN_QUERY_LENGTH} characters.`);
  }
  if (trimmed.length > MAX_QUERY_LENGTH) {
    throw new HttpError(400, `query must be ${MAX_QUERY_LENGTH} characters or fewer.`);
  }
  return trimmed;
}

export async function getAiRecommendations(req: Request, res: Response): Promise<void> {
  const query = parseQuery(req.body?.query);
  const result = await recommendProducts(query);

  res.status(200).json({
    success: true,
    message: result.message,
    data: {
      recommendations: result.recommendations,
    },
  });
}
