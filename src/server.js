import { config } from "./config.js";
import { createApp } from "./app.js";

if (process.env.NODE_ENV === "production" && config.sessionSecret.startsWith("dev-only")) {
  console.warn("[warn] SESSION_SECRET is not set; using the insecure development default.");
}

const srv = await createApp(config);
const port = await srv.start(config.port);
console.log(`[${srv.instanceId}] listening on http://localhost:${port}`);

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await srv.close();
    process.exit(0);
  });
}
