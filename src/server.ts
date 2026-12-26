import { env } from "./config/env.ts";
import { connectDatabase } from "./db/mongo.ts";

async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    // Load app only after the database is connected, since auth config uses getDb()/getMongoClient().
    const { app } = await import("./app.ts");

    app.listen(env.port, () => {
      console.log(`PixelMart server listening on port ${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void startServer();
