import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { ClientSession, OptionalUnlessRequiredId } from "mongodb";
import { getDb, getMongoClient } from "../../db/mongo.ts";
import {
  cartsCollection,
  ensureCartIndexes,
  ensureOrderIndexes,
  ensureProductIndexes,
  orderItemsCollection,
  ordersCollection,
  productsCollection,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import { toUserObjectId } from "../../lib/userObjectId.ts";
import type {
  OrderDocument,
  OrderItemDocument,
  OrderItemResponse,
  OrderResponse,
} from "./orders.types.ts";

function toOrderItemResponse(item: OrderItemDocument): OrderItemResponse {
  return {
    id: item._id.toString(),
    orderId: item.orderId.toString(),
    productId: item.productId.toString(),
    sellerId: item.sellerId,
    productTitleSnapshot: item.productTitleSnapshot,
    priceSnapshot: item.priceSnapshot,
    platformFeeSnapshot: item.platformFeeSnapshot,
    sellerEarningsSnapshot: item.sellerEarningsSnapshot,
    createdAt: item.createdAt,
  };
}

function toOrderResponse(order: OrderDocument, items: OrderItemDocument[]): OrderResponse {
  return {
    id: order._id.toString(),
    buyerId: order.buyerId,
    totalAmount: order.totalAmount,
    currency: order.currency,
    status: order.status,
    ...(order.stripeSessionId ? { stripeSessionId: order.stripeSessionId } : {}),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    items: items.map(toOrderItemResponse),
  };
}

function getPayablePrice(price: number, discountPrice?: number): number {
  if (discountPrice !== undefined && Number.isInteger(discountPrice) && discountPrice > 0 && discountPrice < price) {
    return discountPrice;
  }
  return price;
}

function isTransactionNotSupported(error: unknown): boolean {
  const mongoError = error as { code?: number; codeName?: string; message?: string };
  const message = (mongoError.message ?? "").toLowerCase();
  return (
    mongoError.code === 20 ||
    mongoError.codeName === "IllegalOperation" ||
    message.includes("transaction numbers are only allowed") ||
    message.includes("replica set") ||
    message.includes("transactions are not supported")
  );
}

async function ensureIndexes(): Promise<void> {
  await ensureCartIndexes();
  await ensureProductIndexes();
  await ensureOrderIndexes();
}

export async function createCheckoutOrder(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const cart = await cartsCollection().findOne({ buyerId: user.id });
  if (!cart || cart.items.length === 0) {
    throw new HttpError(400, "Your cart is empty.");
  }

  const productIds = cart.items.map((item) => item.productId);
  const products = await productsCollection().find({ _id: { $in: productIds } }).toArray();
  const productsById = new Map(products.map((product) => [product._id.toString(), product]));

  // Validate all cart items against current DB state.
  for (const cartItem of cart.items) {
    const product = productsById.get(cartItem.productId.toString());
    if (!product) {
      throw new HttpError(400, "One or more products in your cart are no longer available.");
    }
    if (product.status !== "approved") {
      throw new HttpError(400, `Product "${product.title}" is not available for checkout.`);
    }
  }

  // Verify sellers are active using user._id (ObjectId) matched to string sellerId.
  const sellerObjectIds = [...new Set(products.map((product) => product.sellerId))]
    .map(toUserObjectId)
    .filter((id): id is ObjectId => id !== null);
  const sellers = sellerObjectIds.length > 0
    ? await getDb()
        .collection("user")
        .find({ _id: { $in: sellerObjectIds } }, { projection: { _id: 1, status: 1 } })
        .toArray()
    : [];
  const sellerStatusById = new Map(
    sellers.map((seller) => [String(seller._id), String(seller.status ?? "")]),
  );

  for (const product of products) {
    const status = sellerStatusById.get(product.sellerId);
    if (status !== "active") {
      throw new HttpError(400, `Product "${product.title}" is not available from an active seller.`);
    }
  }

  const now = new Date();
  const orderId = new ObjectId();

  const orderItems: OrderItemDocument[] = cart.items.map((cartItem) => {
    const product = productsById.get(cartItem.productId.toString());
    if (!product) {
      throw new HttpError(400, "One or more products in your cart are no longer available.");
    }
    const priceSnapshot = getPayablePrice(product.price, product.discountPrice);
    const platformFeeSnapshot = Math.round(priceSnapshot * 0.1);
    const sellerEarningsSnapshot = priceSnapshot - platformFeeSnapshot;

    return {
      _id: new ObjectId(),
      orderId,
      productId: product._id,
      sellerId: product.sellerId,
      productTitleSnapshot: product.title,
      priceSnapshot,
      platformFeeSnapshot,
      sellerEarningsSnapshot,
      createdAt: now,
    };
  });

  const totalAmount = orderItems.reduce((sum, item) => sum + item.priceSnapshot, 0);
  if (!Number.isInteger(totalAmount) || totalAmount <= 0) {
    throw new HttpError(400, "Invalid order total.");
  }

  const orderDocument: OrderDocument = {
    _id: orderId,
    buyerId: user.id,
    totalAmount,
    currency: "BDT",
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  const orders = ordersCollection();
  const itemsCollection = orderItemsCollection();

  const insertOrderAndItems = async (session?: ClientSession): Promise<void> => {
    await orders.insertOne(orderDocument as OptionalUnlessRequiredId<OrderDocument>, session ? { session } : {});
    await itemsCollection.insertMany(orderItems as OptionalUnlessRequiredId<OrderItemDocument>[], session ? { session } : {});
  };

  let usedTransaction = false;
  const session = getMongoClient().startSession();
  try {
    try {
      await session.withTransaction(async () => {
        await insertOrderAndItems(session);
      });
      usedTransaction = true;
    } catch (error) {
      if (!isTransactionNotSupported(error)) {
        throw error;
      }
      // Fallback for deployments without transaction support (e.g. standalone MongoDB).
      await insertOrderAndItems();
    }
  } catch (error) {
    // Best-effort rollback for non-transactional fallback partial failures.
    if (!usedTransaction) {
      try {
        await itemsCollection.deleteMany({ orderId });
        await orders.deleteOne({ _id: orderId });
      } catch {
        // Ignore rollback errors; original error is surfaced.
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }

  res.status(201).json({
    success: true,
    message: "Order created successfully.",
    data: toOrderResponse(orderDocument, orderItems),
  });
}
