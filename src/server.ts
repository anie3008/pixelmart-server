import { app } from "./app.ts";
import { env } from "./config/env.ts";
import { connectDatabase } from "./db/mongo.ts";

async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    app.listen(env.port, () => {
      console.log(`PixelMart server listening on port ${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void startServer();
