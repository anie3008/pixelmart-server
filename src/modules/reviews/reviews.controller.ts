import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { Document } from "mongodb";
import { HttpError } from "../../lib/httpError.ts";
import {
  ensureProductIndexes,
  ensureReviewIndexes,
  orderItemsCollection,
  productsCollection,
  reviewsCollection,
} from "../../db/collections.ts";
import type { ReviewDocument, ReviewResponse } from "./reviews.types.ts";

const MIN_COMMENT_LENGTH = 3;
const MAX_COMMENT_LENGTH = 1000;

function parseObjectIdParam(value: unknown, fieldName: string): ObjectId {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    throw new HttpError(400, `Invalid ${fieldName}.`);
  }
  return new ObjectId(value);
}

function parseRating(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new HttpError(400, "rating must be an integer between 1 and 5.");
    }
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    if (!/^[1-5]$/.test(value.trim())) {
      throw new HttpError(400, "rating must be an integer between 1 and 5.");
    }
    return Number(value.trim());
  }
  throw new HttpError(400, "rating is required and must be an integer between 1 and 5.");
}

function parseComment(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "comment is required.");
  }
  const trimmed = value.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new HttpError(400, `comment must be at least ${MIN_COMMENT_LENGTH} characters.`);
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new HttpError(400, `comment must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
  }
  return trimmed;
}

function toReviewResponse(
  review: Pick<ReviewDocument, "_id" | "productId" | "rating" | "comment" | "createdAt" | "updatedAt">,
  reviewerName: string | null,
): ReviewResponse {
  return {
    id: review._id.toString(),
    productId: review.productId.toString(),
    rating: review.rating,
    comment: review.comment,
    reviewerName,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
  };
}

async function getApprovedProductOrThrow(productId: ObjectId): Promise<void> {
  const product = await productsCollection().findOne(
    { _id: productId, status: "approved" },
    { projection: { _id: 1 } },
  );
  if (!product) {
    throw new HttpError(404, "Product not found.");
  }
}

async function hasPaidPurchase(buyerId: string, productId: ObjectId): Promise<boolean> {
  const match = await orderItemsCollection()
    .aggregate<{ _id: ObjectId }>([
      { $match: { productId } },
      {
        $lookup: {
          from: "orders",
          localField: "orderId",
          foreignField: "_id",
          as: "order",
          pipeline: [
            { $match: { buyerId, status: "paid" } },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $unwind: "$order" },
      { $project: { _id: 1 } },
      { $limit: 1 },
    ])
    .next();
  return match !== null;
}

export async function listProductReviews(req: Request, res: Response): Promise<void> {
  await ensureProductIndexes();
  await ensureReviewIndexes();

  const productId = parseObjectIdParam(req.params.id, "product ID");
  await getApprovedProductOrThrow(productId);

  const pipeline: Document[] = [
    { $match: { productId } },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $lookup: {
        from: "user",
        let: { buyerId: "$buyerId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $eq: [
                  "$_id",
                  { $convert: { input: "$$buyerId", to: "objectId", onError: null, onNull: null } },
                ],
              },
            },
          },
          { $project: { _id: 0, name: 1 } },
        ],
        as: "reviewerArr",
      },
    },
    { $addFields: { reviewer: { $first: "$reviewerArr" } } },
    { $project: { reviewerArr: 0 } },
  ];

  const rows = await reviewsCollection()
    .aggregate<ReviewDocument & { reviewer?: { name?: string } | null }>(pipeline)
    .toArray();

  const reviews = rows.map((row) =>
    toReviewResponse(row, typeof row.reviewer?.name === "string" && row.reviewer.name.trim() ? row.reviewer.name : null),
  );

  const reviewCount = reviews.length;
  const averageRating =
    reviewCount === 0
      ? 0
      : Math.round((reviews.reduce((sum, review) => sum + review.rating, 0) / reviewCount) * 10) / 10;

  res.status(200).json({
    success: true,
    data: {
      averageRating,
      reviewCount,
      reviews,
    },
  });
}

export async function createProductReview(req: Request, res: Response): Promise<void> {
  await ensureProductIndexes();
  await ensureReviewIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectIdParam(req.params.id, "product ID");
  await getApprovedProductOrThrow(productId);

  if (req.body?.buyerId !== undefined || req.body?.productId !== undefined) {
    throw new HttpError(400, "buyerId and productId cannot be provided.");
  }

  const rating = parseRating(req.body?.rating);
  const comment = parseComment(req.body?.comment);

  const paid = await hasPaidPurchase(user.id, productId);
  if (!paid) {
    throw new HttpError(403, "You can only review products you have purchased.");
  }

  const now = new Date();
  const doc: Omit<ReviewDocument, "_id"> = {
    productId,
    buyerId: user.id,
    rating,
    comment,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await reviewsCollection().insertOne(doc as ReviewDocument);
    const created: ReviewDocument = { _id: result.insertedId, ...doc };

    res.status(201).json({
      success: true,
      message: "Review submitted successfully.",
      data: toReviewResponse(created, typeof user.name === "string" && user.name.trim() ? user.name : null),
    });
  } catch (error) {
    const mongoError = error as { code?: number };
    if (mongoError.code === 11000) {
      throw new HttpError(409, "You have already reviewed this product.");
    }
    throw error;
  }
}

export async function updateMyProductReview(req: Request, res: Response): Promise<void> {
  await ensureProductIndexes();
  await ensureReviewIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectIdParam(req.params.id, "product ID");
  await getApprovedProductOrThrow(productId);

  if (req.body?.buyerId !== undefined || req.body?.productId !== undefined) {
    throw new HttpError(400, "buyerId and productId cannot be changed.");
  }

  const rating = parseRating(req.body?.rating);
  const comment = parseComment(req.body?.comment);

  const updated = await reviewsCollection().findOneAndUpdate(
    { productId, buyerId: user.id },
    { $set: { rating, comment, updatedAt: new Date() } },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new HttpError(404, "Review not found.");
  }

  res.status(200).json({
    success: true,
    message: "Review updated successfully.",
    data: toReviewResponse(updated, typeof user.name === "string" && user.name.trim() ? user.name : null),
  });
}
