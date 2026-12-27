import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { Document } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  ensureOrderIndexes,
  ensureProductIndexes,
  ensureReviewIndexes,
  ensureSellerApplicationIndexes,
  orderItemsCollection,
  reviewsCollection,
} from "../../db/collections.ts";
import {
  buildPublicProductPipeline,
  toPublicProductResponse,
  type PublicProductAggregateResult,
} from "../products/products.controller.ts";
import type { PublicProductResponse } from "../products/products.types.ts";

export interface FeaturedCreatorResponse {
  id: string;
  name: string;
  image: string | null;
  storeName: string;
  publishedProductCount: number;
}

export interface CustomerReviewResponse {
  id: string;
  reviewerName: string;
  rating: number;
  comment: string;
  productName: string;
  productSlug: string;
  productId: string;
  createdAt: Date;
}

export interface HomeMarketplaceResponse {
  featuredProducts: PublicProductResponse[];
  trendingProducts: PublicProductResponse[];
  featuredCreators: FeaturedCreatorResponse[];
  recentProducts: PublicProductResponse[];
  customerReviews: CustomerReviewResponse[];
}

const FEATURED_LIMIT = 6;
const TRENDING_LIMIT = 6;
const RECENT_LIMIT = 6;
const FEATURED_CREATOR_LIMIT = 4;
const CUSTOMER_REVIEW_LIMIT = 4;

async function ensureIndexes(): Promise<void> {
  await Promise.all([
    ensureSellerApplicationIndexes(),
    ensureProductIndexes(),
    ensureOrderIndexes(),
    ensureReviewIndexes(),
  ]);
}

async function getPublicProducts(
  match: Document,
  sort: Document,
  limit: number,
): Promise<PublicProductResponse[]> {
  const rows = await productsAggregate(match, sort, limit);
  return rows.map(toPublicProductResponse);
}

async function productsAggregate(
  match: Document,
  sort: Document,
  limit: number,
): Promise<PublicProductAggregateResult[]> {
  return getDb()
    .collection("products")
    .aggregate<PublicProductAggregateResult>([
      ...buildPublicProductPipeline(match, sort),
      { $limit: limit },
    ])
    .toArray();
}

async function getTrendingProducts(): Promise<PublicProductResponse[]> {
  // Count paid order items per product in a single aggregation.
  const sales = await orderItemsCollection()
    .aggregate<{ _id: ObjectId; sales: number }>([
      {
        $lookup: {
          from: "orders",
          localField: "orderId",
          foreignField: "_id",
          as: "orderArr",
          pipeline: [
            { $match: { status: "paid" } },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $match: { "orderArr.0": { $exists: true } } },
      { $group: { _id: "$productId", sales: { $sum: 1 } } },
      { $sort: { sales: -1, _id: 1 } },
      { $limit: TRENDING_LIMIT },
    ])
    .toArray();

  if (sales.length === 0) {
    return [];
  }

  const salesByProductId = new Map(sales.map((row) => [row._id.toHexString(), row.sales]));
  const productIds = sales.map((row) => row._id);
  const rows = await productsAggregate(
    { status: "approved", _id: { $in: productIds } },
    { createdAt: -1, _id: -1 },
    TRENDING_LIMIT,
  );

  return rows
    .sort((a, b) => (salesByProductId.get(b._id.toHexString()) ?? 0) - (salesByProductId.get(a._id.toHexString()) ?? 0))
    .map(toPublicProductResponse);
}

async function getFeaturedCreators(): Promise<FeaturedCreatorResponse[]> {
  const rows = await getDb()
    .collection<{ _id: ObjectId; name?: string; image?: string | null }>("user")
    .aggregate<{
      _id: ObjectId;
      name?: string;
      image?: string | null;
      storeName: string;
      publishedProductCount: number;
    }>([
      { $match: { status: "active", role: "seller" } },
      {
        $lookup: {
          from: "sellerApplications",
          let: { userIdStr: { $toString: "$_id" } },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$userId", "$$userIdStr"] },
                    { $eq: ["$status", "approved"] },
                  ],
                },
              },
            },
            { $project: { _id: 0, storeName: 1 } },
            { $limit: 1 },
          ],
          as: "appArr",
        },
      },
      { $addFields: { app: { $first: "$appArr" } } },
      { $match: { "app.storeName": { $type: "string" } } },
      {
        $lookup: {
          from: "products",
          let: { userIdStr: { $toString: "$_id" } },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$sellerId", "$$userIdStr"] },
                    { $eq: ["$status", "approved"] },
                  ],
                },
              },
            },
            { $group: { _id: null, publishedProductCount: { $sum: 1 } } },
          ],
          as: "statsArr",
        },
      },
      {
        $addFields: {
          publishedProductCount: {
            $ifNull: [{ $first: "$statsArr.publishedProductCount" }, 0],
          },
        },
      },
      { $match: { publishedProductCount: { $gt: 0 } } },
      { $sort: { publishedProductCount: -1, _id: 1 } },
      { $limit: FEATURED_CREATOR_LIMIT },
      {
        $project: {
          _id: 1,
          name: 1,
          image: 1,
          storeName: "$app.storeName",
          publishedProductCount: 1,
        },
      },
    ])
    .toArray();

  return rows.map((row) => ({
    id: row._id.toHexString(),
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : row.storeName,
    image: typeof row.image === "string" && row.image.trim() ? row.image.trim() : null,
    storeName: row.storeName,
    publishedProductCount: row.publishedProductCount,
  }));
}

async function getCustomerReviews(): Promise<CustomerReviewResponse[]> {
  const rows = await reviewsCollection()
    .aggregate<{
      _id: ObjectId;
      rating: number;
      comment: string;
      createdAt: Date;
      reviewerName: string | null;
      productTitle: string;
      productSlug: string;
      productId: ObjectId;
    }>([
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 12 },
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
      {
        // Verify the review belongs to a paid purchase of this product.
        $lookup: {
          from: "orderItems",
          let: { productId: "$productId", buyerId: "$buyerId" },
          pipeline: [
            { $match: { $expr: { $eq: ["$productId", "$$productId"] } } },
            {
              $lookup: {
                from: "orders",
                let: { orderId: "$orderId" },
                pipeline: [
                  {
                    $match: {
                      $expr: {
                        $and: [
                          { $eq: ["$_id", "$$orderId"] },
                          { $eq: ["$status", "paid"] },
                          { $eq: ["$buyerId", "$$buyerId"] },
                        ],
                      },
                    },
                  },
                  { $project: { _id: 1 } },
                ],
                as: "paidOrderArr",
              },
            },
            { $match: { "paidOrderArr.0": { $exists: true } } },
            { $limit: 1 },
          ],
          as: "paidPurchaseArr",
        },
      },
      { $match: { "paidPurchaseArr.0": { $exists: true } } },
      {
        $lookup: {
          from: "products",
          localField: "productId",
          foreignField: "_id",
          pipeline: [
            { $match: { status: "approved" } },
            {
              $lookup: {
                from: "user",
                let: { sellerId: "$sellerId" },
                pipeline: [
                  {
                    $match: {
                      $expr: {
                        $eq: [
                          "$_id",
                          { $convert: { input: "$$sellerId", to: "objectId", onError: null, onNull: null } },
                        ],
                      },
                    },
                  },
                  { $match: { status: "active" } },
                  { $project: { _id: 1 } },
                ],
                as: "sellerUserArr",
              },
            },
            { $match: { "sellerUserArr.0": { $exists: true } } },
            { $project: { _id: 1, title: 1, slug: 1 } },
          ],
          as: "productArr",
        },
      },
      { $unwind: "$productArr" },
      { $limit: CUSTOMER_REVIEW_LIMIT },
      {
        $project: {
          _id: 1,
          rating: 1,
          comment: 1,
          createdAt: 1,
          productId: "$productArr._id",
          productTitle: "$productArr.title",
          productSlug: "$productArr.slug",
          reviewerName: { $ifNull: ["$reviewer.name", null] },
        },
      },
    ])
    .toArray();

  return rows.map((row) => ({
    id: row._id.toHexString(),
    reviewerName:
      typeof row.reviewerName === "string" && row.reviewerName.trim()
        ? row.reviewerName.trim()
        : "PixelMart buyer",
    rating: row.rating,
    comment: row.comment,
    productId: row.productId.toHexString(),
    productName: row.productTitle,
    productSlug: row.productSlug,
    createdAt: row.createdAt,
  }));
}

export async function getHomeMarketplaceData(_req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const [featuredProducts, trendingProducts, featuredCreators, recentProducts, customerReviews] =
    await Promise.all([
      getPublicProducts(
        { status: "approved" },
        { "reviewStats.reviewCount": -1, "reviewStats.averageRating": -1, createdAt: -1, _id: -1 },
        FEATURED_LIMIT,
      ),
      getTrendingProducts(),
      getFeaturedCreators(),
      getPublicProducts({ status: "approved" }, { createdAt: -1, _id: -1 }, RECENT_LIMIT),
      getCustomerReviews(),
    ]);

  res.status(200).json({
    success: true,
    data: {
      featuredProducts,
      trendingProducts,
      featuredCreators,
      recentProducts,
      customerReviews,
    } satisfies HomeMarketplaceResponse,
  });
}
