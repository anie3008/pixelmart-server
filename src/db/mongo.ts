import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { env } from "../config/env.ts";

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectDatabase(): Promise<Db> {
  if (db) {
    return db;
  }

  if (!env.mongodbUri) {
    throw new Error("MONGODB_URI is not set. Please configure it in your environment.");
  }

  if (!env.mongodbDatabase) {
    throw new Error(
      "MONGODB_DATABASE is not set. Please configure it in your environment.",
    );
  }

  client = new MongoClient(env.mongodbUri);
  await client.connect();

  db = client.db(env.mongodbDatabase);
  await db.command({ ping: 1 });

  console.log(`MongoDB connected successfully (database: ${env.mongodbDatabase})`);
  return db;
}

export function getMongoClient(): MongoClient {
  if (!client) {
    throw new Error(
      "Database is not connected. Call connectDatabase() before using getMongoClient().",
    );
  }

  return client;
}

export function getDb(): Db {
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectDatabase() before using getDb().",
    );
  }

  return db;
}
