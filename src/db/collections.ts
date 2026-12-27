import type { Collection } from "mongodb";
import { getDb } from "./mongo.ts";
import type { SellerApplicationDocument } from "../modules/sellers/sellers.types.ts";
import type { CategoryDocument } from "../modules/categories/categories.types.ts";
import type { ProductDocument } from "../modules/products/products.types.ts";
import type { CartDocument } from "../modules/cart/cart.types.ts";
import type { OrderDocument, OrderItemDocument } from "../modules/orders/orders.types.ts";
import type { PaymentDocument } from "../modules/payments/payments.types.ts";
import type { ReviewDocument } from "../modules/reviews/reviews.types.ts";

let sellerApplicationIndexesEnsured = false;
let categoryIndexesEnsured = false;
let productIndexesEnsured = false;
let cartIndexesEnsured = false;
let orderIndexesEnsured = false;
let paymentIndexesEnsured = false;
let reviewIndexesEnsured = false;

export function sellerApplicationsCollection(): Collection<SellerApplicationDocument> {
  return getDb().collection<SellerApplicationDocument>("sellerApplications");
}

export function categoriesCollection(): Collection<CategoryDocument> {
  return getDb().collection<CategoryDocument>("categories");
}

export function productsCollection(): Collection<ProductDocument> {
  return getDb().collection<ProductDocument>("products");
}

export function cartsCollection(): Collection<CartDocument> {
  return getDb().collection<CartDocument>("carts");
}

export function ordersCollection(): Collection<OrderDocument> {
  return getDb().collection<OrderDocument>("orders");
}

export function orderItemsCollection(): Collection<OrderItemDocument> {
  return getDb().collection<OrderItemDocument>("orderItems");
}

export function paymentsCollection(): Collection<PaymentDocument> {
  return getDb().collection<PaymentDocument>("payments");
}

export function reviewsCollection(): Collection<ReviewDocument> {
  return getDb().collection<ReviewDocument>("reviews");
}

export async function ensureSellerApplicationIndexes(): Promise<void> {
  if (sellerApplicationIndexesEnsured) {
    return;
  }

  const collection = sellerApplicationsCollection();

  // One application record per user (supports "get my application" and duplicate prevention).
  await collection.createIndex({ userId: 1 }, { unique: true });

  // Enforce unique store names among approved applications (case-insensitive).
  // This also protects against concurrent approval races.
  await collection.createIndex(
    { storeName: 1 },
    {
      unique: true,
      partialFilterExpression: { status: "approved" },
      collation: { locale: "en", strength: 2 },
    },
  );

  sellerApplicationIndexesEnsured = true;
}

export async function ensureCategoryIndexes(): Promise<void> {
  if (categoryIndexesEnsured) {
    return;
  }

  await categoriesCollection().createIndex({ slug: 1 }, { unique: true });
  categoryIndexesEnsured = true;
}

export async function ensureProductIndexes(): Promise<void> {
  if (productIndexesEnsured) {
    return;
  }

  const collection = productsCollection();
  await collection.createIndex({ slug: 1 }, { unique: true });
  await collection.createIndex({ sellerId: 1, createdAt: -1 });
  await collection.createIndex({ status: 1, createdAt: -1 });
  await collection.createIndex({ categoryId: 1, status: 1 });
  await collection.createIndex({ status: 1, price: 1, createdAt: -1, _id: -1 });
  await collection.createIndex(
    { title: "text", description: "text", tags: "text" },
    { name: "product_search_text" },
  );

  productIndexesEnsured = true;
}

export async function ensureCartIndexes(): Promise<void> {
  if (cartIndexesEnsured) {
    return;
  }

  const collection = cartsCollection();
  await collection.createIndex({ buyerId: 1 }, { unique: true });
  await collection.createIndex({ "items.productId": 1 });

  cartIndexesEnsured = true;
}

export async function ensureOrderIndexes(): Promise<void> {
  if (orderIndexesEnsured) {
    return;
  }

  const orders = ordersCollection();
  const orderItems = orderItemsCollection();

  await orders.createIndex({ buyerId: 1, createdAt: -1 });
  await orders.createIndex({ status: 1, createdAt: -1 });
  await orders.createIndex({ stripeSessionId: 1 });

  await orderItems.createIndex({ orderId: 1 });
  await orderItems.createIndex({ productId: 1 });
  await orderItems.createIndex({ sellerId: 1, createdAt: -1 });

  orderIndexesEnsured = true;
}

export async function ensurePaymentIndexes(): Promise<void> {
  if (paymentIndexesEnsured) {
    return;
  }

  const payments = paymentsCollection();
  await payments.createIndex({ stripeSessionId: 1 }, { unique: true });
  await payments.createIndex({ orderId: 1 });
  await payments.createIndex({ buyerId: 1, createdAt: -1 });
  await payments.createIndex({ stripePaymentIntentId: 1 });

  paymentIndexesEnsured = true;
}

export async function ensureReviewIndexes(): Promise<void> {
  if (reviewIndexesEnsured) {
    return;
  }

  const reviews = reviewsCollection();
  await reviews.createIndex({ productId: 1, buyerId: 1 }, { unique: true });
  await reviews.createIndex({ productId: 1, createdAt: -1 });

  reviewIndexesEnsured = true;
}
