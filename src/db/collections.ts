import type { Collection } from "mongodb";
import { getDb } from "./mongo.ts";
import type { SellerApplicationDocument } from "../modules/sellers/sellers.types.ts";

let sellerApplicationIndexesEnsured = false;

export function sellerApplicationsCollection(): Collection<SellerApplicationDocument> {
  return getDb().collection<SellerApplicationDocument>("sellerApplications");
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
