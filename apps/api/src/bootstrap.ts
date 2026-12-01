import { Application } from "./core/Application.js";
import { HttpServer } from "./core/HttpServer.js";
import { loadConfig } from "./config/env.js";

import {
  BullMQJobQueue,
  PostgresConnectionManager,
} from "@scraper/infrastructure";

import { HealthController } from "./modules/health/HealthController.js";
import { createHealthRouter } from "./modules/health/health.routes.js";
import { DemoJobController } from "./modules/jobs/DemoJobController.js";
import { createDemoJobRouter } from "./modules/jobs/demo.routes.js";
import { DemoJobData } from "../../../packages/application/dist/ports/IJobQueue.js";

import { EnqueueJobUseCase, SCRAPE_JOB_NAME } from "@scraper/application";

export async function bootstrap(): Promise<void> {
  const config = loadConfig();

  // Infrastructure
  const database = new PostgresConnectionManager({
    connectionString: config.DATABASE_URL,
  });

  const jobQueue = new BullMQJobQueue<DemoJobData>(
    "demo-jobs",
    SCRAPE_JOB_NAME,
    {
      host: config.REDIS_HOST,
      port: config.REDIS_PORT,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
    },
  );

  let server: HttpServer | undefined;

  const cleanup = async (): Promise<void> => {
    const results = await Promise.allSettled([
      ...(server ? [server.stop()] : []),
      jobQueue.close(),
      database.close(),
    ]);

    const failures = results.filter((result) => result.status === "rejected");

    if (failures.length > 0) {
      throw new AggregateError(
        failures.map((result) => result.reason),
        "Application shutdown failed",
      );
    }
  };

  try {
    // verify all is ready
    await database.checkConnection();
    await jobQueue.checkConnection();

    // Application
    const enqueueDemoJob = new EnqueueJobUseCase(jobQueue);

    // Presentation
    const healthController = new HealthController();
    const demoJobController = new DemoJobController(enqueueDemoJob);

    const healthRouter = createHealthRouter(healthController);
    const demoJobRouter = createDemoJobRouter(demoJobController);

    const application = new Application({
      healthRouter,
      demoJobRouter,
    });

    server = new HttpServer(application.getInstance(), config.PORT);
    await server.start();
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("Startup cleanup failed:", cleanupError);
    }

    throw error;
  }

  // Lifecycle
  let shuttingDown = false;

  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;

    shuttingDown = true;

    try {
      await cleanup();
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
