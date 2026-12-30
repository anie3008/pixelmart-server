import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { Document } from "mongodb";
import { getDb } from "../../db/mongo.ts";
import {
  cartsCollection,
  ensureCartIndexes,
  ensureCategoryIndexes,
  ensureProductIndexes,
  ensureSellerApplicationIndexes,
  productsCollection,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import { toUserObjectId } from "../../lib/userObjectId.ts";
import type { CartDocument, CartItemResponse, CartProductSummary, CartResponse } from "./cart.types.ts";

type CartProductAggregate = {
  _id: ObjectId;
  sellerId: string;
  title: string;
  slug: string;
  price: number;
  discountPrice?: number;
  currency: "BDT";
  thumbnail: { key: string; url: string; name: string };
  status: "pending" | "approved" | "rejected";
  categoryId: ObjectId;
  categoryDoc?: { _id: ObjectId; name: string; slug: string } | null;
  sellerApp?: { storeName: string } | null;
  sellerUser?: { _id: ObjectId; status?: string } | null;
};

function parseObjectId(value: unknown, fieldName: string): ObjectId {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    throw new HttpError(400, `Invalid ${fieldName}.`);
  }
  return new ObjectId(value);
}

async function ensureIndexes(): Promise<void> {
  await ensureCartIndexes();
  await ensureProductIndexes();
  await ensureCategoryIndexes();
  await ensureSellerApplicationIndexes();
}

function toCartProductSummary(product: CartProductAggregate): CartProductSummary {
  const isAvailable = product.status === "approved" && product.sellerUser?.status === "active";
  return {
    id: product._id.toString(),
    title: product.title,
    slug: product.slug,
    thumbnail: {
      url: product.thumbnail.url,
      name: product.thumbnail.name,
    },
    price: product.price,
    discountPrice: product.discountPrice,
    currency: product.currency,
    category: product.categoryDoc
      ? {
          id: product.categoryDoc._id.toString(),
          name: product.categoryDoc.name,
          slug: product.categoryDoc.slug,
        }
      : null,
    seller: product.sellerApp?.storeName ? { storeName: product.sellerApp.storeName } : null,
    isAvailable,
  };
}

function emptyCartResponse(buyerId: string): CartResponse {
  const now = new Date();
  return {
    id: null,
    buyerId,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

async function findCartProducts(productIds: ObjectId[]): Promise<Map<string, CartProductAggregate>> {
  if (productIds.length === 0) {
    return new Map();
  }

  const pipeline: Document[] = [
    { $match: { _id: { $in: productIds } } },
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
                  {
                    $convert: {
                      input: "$$sellerId",
                      to: "objectId",
                      onError: null,
                      onNull: null,
                    },
                  },
                ],
              },
            },
          },
          { $project: { _id: 1, status: 1 } },
        ],
        as: "sellerUserArr",
      },
    },
    { $addFields: { sellerUser: { $first: "$sellerUserArr" } } },
    {
      $lookup: {
        from: "sellerApplications",
        let: { sellerId: "$sellerId" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$userId", "$$sellerId"] },
                  { $eq: ["$status", "approved"] },
                ],
              },
            },
          },
          { $project: { _id: 0, storeName: 1 } },
          { $limit: 1 },
        ],
        as: "sellerAppArr",
      },
    },
    { $addFields: { sellerApp: { $first: "$sellerAppArr" } } },
    {
      $lookup: {
        from: "categories",
        localField: "categoryId",
        foreignField: "_id",
        as: "categoryArr",
        pipeline: [{ $project: { _id: 1, name: 1, slug: 1 } }],
      },
    },
    { $addFields: { categoryDoc: { $first: "$categoryArr" } } },
    { $project: { sellerUserArr: 0, sellerAppArr: 0, categoryArr: 0 } },
  ];

  const products = await productsCollection().aggregate<CartProductAggregate>(pipeline).toArray();
  return new Map(products.map((product) => [product._id.toString(), product]));
}

async function buildCartResponse(cart: CartDocument): Promise<CartResponse> {
  const productIds = cart.items.map((item) => item.productId);
  const productsById = await findCartProducts(productIds);

  const items: CartItemResponse[] = cart.items.map((item) => {
    const product = productsById.get(item.productId.toString());
    return {
      productId: item.productId.toString(),
      addedAt: item.addedAt,
      product: product ? toCartProductSummary(product) : null,
    };
  });

  return {
    id: cart._id.toString(),
    buyerId: cart.buyerId,
    items,
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

export async function getMyCart(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const cart = await cartsCollection().findOne({ buyerId: user.id });
  if (!cart) {
    res.status(200).json({
      success: true,
      data: emptyCartResponse(user.id),
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: await buildCartResponse(cart),
  });
}

export async function addCartItem(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectId(req.body?.productId, "productId");

  const product = await productsCollection().findOne({ _id: productId });
  if (!product) {
    throw new HttpError(404, "Product not found.");
  }
  if (product.status !== "approved") {
    throw new HttpError(400, "Only approved products can be added to cart.");
  }

  const sellerObjectId = toUserObjectId(product.sellerId);
  const seller = sellerObjectId
    ? await getDb().collection("user").findOne(
        { _id: sellerObjectId },
        { projection: { _id: 1, status: 1 } },
      )
    : null;
  if (!seller || seller.status !== "active") {
    throw new HttpError(400, "This product is not available from an active seller.");
  }

  const carts = cartsCollection();
  const now = new Date();

  // Ensure cart document exists for this buyer.
  try {
    await carts.updateOne(
      { buyerId: user.id },
      {
        $setOnInsert: {
          buyerId: user.id,
          items: [],
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    const mongoError = error as { code?: number };
    if (mongoError.code !== 11000) {
      throw error;
    }
    // Another concurrent request created the cart; safe to continue.
  }

  // Add only when the product is not already present (atomic duplicate prevention).
  const result = await carts.updateOne(
    { buyerId: user.id, "items.productId": { $ne: productId } },
    {
      $push: { items: { productId, addedAt: now } },
      $set: { updatedAt: now },
    },
  );

  if (result.matchedCount === 0) {
    // Cart exists but filter didn't match because product is already in cart.
    throw new HttpError(409, "Product is already in your cart.");
  }

  const cart = await carts.findOne({ buyerId: user.id });
  if (!cart) {
    throw new HttpError(500, "Failed to load cart.");
  }

  res.status(200).json({
    success: true,
    message: "Product added to cart.",
    data: await buildCartResponse(cart),
  });
}

export async function removeCartItem(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const productId = parseObjectId(req.params.productId, "productId");
  const carts = cartsCollection();
  const cart = await carts.findOne({ buyerId: user.id });

  if (!cart) {
    throw new HttpError(404, "Cart not found.");
  }

  const exists = cart.items.some((item) => item.productId.toString() === productId.toString());
  if (!exists) {
    throw new HttpError(404, "Product not found in cart.");
  }

  await carts.updateOne(
    { buyerId: user.id },
    {
      $pull: { items: { productId } },
      $set: { updatedAt: new Date() },
    },
  );

  const updated = await carts.findOne({ buyerId: user.id });
  if (!updated) {
    res.status(200).json({
      success: true,
      message: "Item removed from cart.",
      data: emptyCartResponse(user.id),
    });
    return;
  }

  res.status(200).json({
    success: true,
    message: "Item removed from cart.",
    data: await buildCartResponse(updated),
  });
}

export async function clearCart(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const carts = cartsCollection();
  const existing = await carts.findOne({ buyerId: user.id });

  if (!existing) {
    res.status(200).json({
      success: true,
      message: "Cart cleared.",
      data: emptyCartResponse(user.id),
    });
    return;
  }

  const now = new Date();
  await carts.updateOne(
    { buyerId: user.id },
    {
      $set: {
        items: [],
        updatedAt: now,
      },
    },
  );

  const updated = await carts.findOne({ buyerId: user.id });
  res.status(200).json({
    success: true,
    message: "Cart cleared.",
    data: updated ? await buildCartResponse(updated) : emptyCartResponse(user.id),
  });
}
