import { fileURLToPath } from "node:url";
import { hash } from "argon2";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { Router } from "express";
import swaggerUi from "swagger-ui-express";
import {
  CRAWL_QUEUE_NAME,
  StartCrawlUseCase,
  type CrawlJobData,
} from "@scraper/application";
import {
  BullMQJobQueue,
  OutboxDispatcher,
  PostgresConnectionManager,
  PostgresCrawlRepository,
  PostgresCrawlMonitor,
  PostgresDocumentRepository,
  PostgresSiteRepository,
  PostgresTransactionManager,
  PostgresUserRepository,
  UrlPolicy,
  SourceReview,
} from "@scraper/infrastructure";
import { Application } from "./core/Application.js";
import { HttpServer } from "./core/HttpServer.js";
import { loadConfig } from "./config/env.js";
import { AuthService } from "./modules/auth/AuthService.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createCrawlRouter } from "./modules/crawls/crawl.routes.js";
import { createDocumentRouter } from "./modules/documents/document.routes.js";
import { createDlqRouter } from "./modules/dlq/dlq.routes.js";
import { createSiteRouter } from "./modules/sites/site.routes.js";
import { createHealthRouter } from "./modules/health/health.routes.js";
import { openapi } from "./openapi.js";
import {
  PostgresRagJobs,
  PostgresKnowledgeGraph,
  PostgresConversations,
} from "@scraper/infrastructure";
import { createRagRouter } from "./modules/rag/rag.routes.js";

export async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const database = new PostgresConnectionManager({
    connectionString: config.DATABASE_URL,
  });
  const connection = {
    host: config.REDIS_HOST,
    port: config.REDIS_PORT,
    maxRetriesPerRequest: 1,
    connectTimeout: 5000,
  };
  const queue = new Queue(CRAWL_QUEUE_NAME, { connection });
  const redis = new Redis(connection);
  redis.on("error", (error) =>
    console.error("Source review cache error:", error),
  );
  queue.on("error", (error) => console.error("Queue error:", error));
  const publisher = new BullMQJobQueue<CrawlJobData>(
    CRAWL_QUEUE_NAME,
    "fetch-page",
    connection,
  );
  let server: HttpServer | undefined;
  const cleanup = async () => {
    await server?.stop();
    await Promise.all([
      queue.close(),
      publisher.close(),
      database.close(),
      redis.quit(),
    ]);
  };
  try {
    await database.checkConnection();
    await publisher.checkConnection();
    const pool = database.getPool();
    const transactions = new PostgresTransactionManager(pool);
    const users = new PostgresUserRepository(pool);
    for (const [email, password, role] of [
      [config.ADMIN_EMAIL, config.ADMIN_PASSWORD, "admin"],
      [config.VIEWER_EMAIL, config.VIEWER_PASSWORD, "viewer"],
    ] as const) {
      if (!(await users.findByEmail(email.toLowerCase())))
        await users.seed(email.toLowerCase(), await hash(password), role);
    }
    const auth = new AuthService(users, config.JWT_SECRET);
    const monitor = new PostgresCrawlMonitor(pool, transactions);
    const protectedRouter = Router();
    protectedRouter.use(auth.require());
    protectedRouter.use(
      createRagRouter(
        new PostgresRagJobs(pool, transactions),
        new PostgresKnowledgeGraph(pool, transactions),
        auth,
        new PostgresConversations(pool, transactions),
      ),
    );
    protectedRouter.use(
      "/crawls",
      createCrawlRouter(
        new StartCrawlUseCase(new PostgresCrawlRepository(pool, transactions)),
        monitor,
        auth,
      ),
    );
    protectedRouter.use(
      createDocumentRouter(new PostgresDocumentRepository(pool)),
    );
    protectedRouter.use(
      "/sites",
      createSiteRouter(
        new PostgresSiteRepository(pool),
        new UrlPolicy(config.LOCAL_CRAWL_HOSTS.split(",").filter(Boolean)),
        auth,
        new SourceReview(
          redis,
          new UrlPolicy(config.LOCAL_CRAWL_HOSTS.split(",").filter(Boolean)),
          config.CRAWLER_USER_AGENT,
        ),
      ),
    );
    protectedRouter.use(
      "/dlq",
      auth.require("admin"),
      createDlqRouter(monitor),
    );
    protectedRouter.get("/openapi.json", (_req, res) => res.json(openapi));
    protectedRouter.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));
    const application = new Application({
      healthRouter: createHealthRouter(
        database,
        queue,
        new OutboxDispatcher(pool, transactions, publisher),
      ),
      authRouter: createAuthRouter(auth, config.COOKIE_SECURE),
      protectedRouter,
      webDirectory: fileURLToPath(new URL("../../web/public", import.meta.url)),
    });
    server = new HttpServer(application.getInstance(), config.API_PORT);
    await server.start();
  } catch (error) {
    await cleanup();
    throw error;
  }
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void cleanup().catch((error) => {
      console.error("Shutdown failed:", error);
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
