import { Router } from "express";
import type { PostgresCrawlMonitor } from "@scraper/infrastructure";
import { id, pagination } from "../validation.js";

export function createDlqRouter(monitor: PostgresCrawlMonitor) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = pagination.parse(req.query);
    res.json(await monitor.deadLetters(query.limit, query.offset));
  });
  router.post("/:id/retry", async (req, res) =>
    res.status(202).json(await monitor.retry(id.parse(req.params.id))),
  );
  return router;
}
