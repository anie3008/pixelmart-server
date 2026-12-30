import { connectDatabase } from "../src/db/mongo.ts";

type AppModule = typeof import("../src/app.ts");

let appModulePromise: Promise<AppModule> | null = null;

async function getAppModule(): Promise<AppModule> {
  if (!appModulePromise) {
    appModulePromise = (async () => {
      await connectDatabase();
      return import("../src/app.ts");
    })().catch((error) => {
      // Allow retry if the initial cold-start bootstrap fails.
      appModulePromise = null;
      throw error;
    });
  }

  return appModulePromise;
}

export default async function handler(req: unknown, res: unknown) {
  const { app } = await getAppModule();
  return (app as any)(req, res);
}
