import { app } from "./app.ts";
import { env } from "./config/env.ts";

app.listen(env.port, () => {
  console.log(`PixelMart server listening on port ${env.port}`);
});
