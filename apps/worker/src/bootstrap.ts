import { config as dotenv } from "dotenv";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { z } from "zod";
import {
  CRAWL_QUEUE_NAME,
  ProcessCrawlTaskUseCase,
  type CrawlJobData,
} from "@scraper/application";
import {
  BrowserManager,
  BullMQJobQueue,
  OutboxDispatcher,
  PageServicesFactory,
  PostgresConnectionManager,
  PostgresCrawlTaskRepository,
  PostgresTransactionManager,
} from "@scraper/infrastructure";
import { WorkerApplication } from "./WorkerApplication.js";

export async function bootstrap(): Promise<void> {
  dotenv({ path: new URL("../../../.env", import.meta.url) });
  const config = z
    .object({
      DATABASE_URL: z.string().min(1),
      REDIS_HOST: z.string().default("localhost"),
      REDIS_PORT: z.coerce.number().int().positive().default(6379),
      CRAWLER_USER_AGENT: z
        .string()
        .regex(
          /^[A-Za-z][A-Za-z0-9-]*\/[\d.]+.*@/,
          "Provide a descriptive bot name and contact address",
        ),
      LOCAL_CRAWL_HOSTS: z.string().default(""),
      WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    })
    .parse(process.env);
  const connection = {
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    maxRetriesPerRequest: null,
  };
  const database = new PostgresConnectionManager({
    connectionString: config.DATABASE_URL,
  });
  const redis = new Redis(connection);
  redis.on("error", (error) => console.error("Redis error:", error));
  const browsers = new BrowserManager();
  const queue = new Queue<CrawlJobData>(CRAWL_QUEUE_NAME, { connection });
  queue.on("error", (error) => console.error("Queue error:", error));
  const publisher = new BullMQJobQueue<CrawlJobData>(
    CRAWL_QUEUE_NAME,
    "fetch-page",
    { ...connection, maxRetriesPerRequest: 1 },
  );
  const transactions = new PostgresTransactionManager(database.getPool());
  const tasks = new PostgresCrawlTaskRepository(
    database.getPool(),
    transactions,
  );
  const services = new PageServicesFactory(
    redis,
    browsers,
    config.CRAWLER_USER_AGENT,
    config.LOCAL_CRAWL_HOSTS.split(",")
      .map((host) => host.trim())
      .filter(Boolean),
  );
  const application = new WorkerApplication(
    new ProcessCrawlTaskUseCase(tasks, (site) => services.create(site)),
    tasks,
    new OutboxDispatcher(database.getPool(), transactions, publisher),
    queue,
    connection,
    config.WORKER_CONCURRENCY,
  );
  const cleanup = async () => {
    await application.stop();
    await Promise.all([
      browsers.close(),
      publisher.close(),
      queue.close(),
      redis.quit(),
      database.close(),
    ]);
  };
  try {
    await database.checkConnection();
    await application.start();
  } catch (error) {
    await cleanup();
    throw error;
  }
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void cleanup().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
