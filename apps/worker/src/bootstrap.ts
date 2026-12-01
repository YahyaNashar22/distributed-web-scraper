import "dotenv/config";

import { z } from "zod";

import { WorkerApplication } from "./WorkerApplication.js";
import { DemoJobHandler } from "./handlers/DemoJobHandler.js";

const configSchema = z.object({
  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
});

export async function bootstrap(): Promise<void> {
  const config = configSchema.parse(process.env);

  const handler = new DemoJobHandler();

  const application = new WorkerApplication(handler, {
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    maxRetriesPerRequest: null,
  });

  await application.start();

  let shuttingDown = false;

  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;

    try {
      await application.stop();
    } catch (error) {
      console.error("Worker shutdown failed:", error);
      process.exitCode = 1;
    }
  };

  process.once("SIGTERM", () => {
    void shutdown();
  });
  process.once("SIGINT", () => {
    void shutdown();
  });
}
