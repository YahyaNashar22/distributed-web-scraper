import { Router } from "express";
import type { Queue } from "bullmq";
import type {
  PostgresConnectionManager,
  OutboxDispatcher,
} from "@scraper/infrastructure";

export function createHealthRouter(
  database: PostgresConnectionManager,
  queue: Queue,
  outbox: OutboxDispatcher,
) {
  const router = Router();
  router.get("/", async (_req, res) => {
    try {
      const [, counts, workers, pendingOutbox] = await Promise.all([
        database.checkConnection(),
        queue.getJobCounts("wait", "active", "delayed", "failed"),
        queue.getWorkers(),
        outbox.pendingCount(),
      ]);
      res.json({
        status: "ok",
        queue: counts,
        activeWorkers: workers.length,
        pendingOutbox,
      });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  return router;
}
