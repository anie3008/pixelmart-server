import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { env } from "../config/env.ts";

let client: MongoClient | null = null;
let db: Db | null = null;
let connectPromise: Promise<Db> | null = null;

export async function connectDatabase(): Promise<Db> {
  if (db) {
    return db;
  }

  if (connectPromise) {
    return connectPromise;
  }

  if (!env.mongodbUri) {
    throw new Error("MONGODB_URI is not set. Please configure it in your environment.");
  }

  if (!env.mongodbDatabase) {
    throw new Error(
      "MONGODB_DATABASE is not set. Please configure it in your environment.",
    );
  }

  connectPromise = (async () => {
    const nextClient = new MongoClient(env.mongodbUri);
    await nextClient.connect();

    const nextDb = nextClient.db(env.mongodbDatabase);
    await nextDb.command({ ping: 1 });

    client = nextClient;
    db = nextDb;

    console.log(`MongoDB connected successfully (database: ${env.mongodbDatabase})`);
    return nextDb;
  })().catch((error) => {
    // Allow a retry on the next invocation after a failed cold-start connect.
    connectPromise = null;
    client = null;
    db = null;
    throw error;
  });

  return connectPromise;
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
