import { Application } from "./core/Application.js";
import { HttpServer } from "./core/HttpServer.js";
import { loadConfig } from "./config/env.js";

import { HealthController } from "./modules/health/HealthController.js";
import { createHealthRouter } from "./modules/health/health.routes.js";

export async function bootstrap(): Promise<void> {
  const config = loadConfig();

  const healthController = new HealthController();

  const healthRouter = createHealthRouter(healthController);

  const application = new Application({
    healthRouter,
  });

  const server = new HttpServer(application.getInstance(), config.PORT);

  await server.start();

  let shuttingDown = false;

  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;

    shuttingDown = true;

    try {
      await server.stop();
    } catch (error) {
      console.error("Shutdown failed:", error);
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
