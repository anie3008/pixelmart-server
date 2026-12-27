import type { Collection } from "mongodb";
import { getDb } from "./mongo.ts";
import type { SellerApplicationDocument } from "../modules/sellers/sellers.types.ts";
import type { CategoryDocument } from "../modules/categories/categories.types.ts";
import type { ProductDocument } from "../modules/products/products.types.ts";

let sellerApplicationIndexesEnsured = false;
let categoryIndexesEnsured = false;
let productIndexesEnsured = false;

export function sellerApplicationsCollection(): Collection<SellerApplicationDocument> {
  return getDb().collection<SellerApplicationDocument>("sellerApplications");
}

export function categoriesCollection(): Collection<CategoryDocument> {
  return getDb().collection<CategoryDocument>("categories");
}

export function productsCollection(): Collection<ProductDocument> {
  return getDb().collection<ProductDocument>("products");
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
