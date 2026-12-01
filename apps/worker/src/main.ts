import { bootstrap } from "./bootstrap.js";

bootstrap().catch((error: unknown) => {
  console.error("Worker startup failed:", error);
  process.exitCode = 1;
});
