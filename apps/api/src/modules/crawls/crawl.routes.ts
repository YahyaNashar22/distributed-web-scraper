import { Router } from "express";
import type { StartCrawlUseCase } from "@scraper/application";
import type { PostgresCrawlMonitor } from "@scraper/infrastructure";
import type { AuthService } from "../auth/AuthService.js";
import { id, pagination } from "../validation.js";

export function createCrawlRouter(
  start: StartCrawlUseCase,
  monitor: PostgresCrawlMonitor,
  auth: AuthService,
) {
  const router = Router();
  router.get("/", async (req, res) => {
    const query = pagination.parse(req.query);
    res.json(await monitor.list(query.limit, query.offset));
  });
  router.post("/", auth.require("admin"), async (req, res) =>
    res.status(202).json(await start.execute(req.body)),
  );
  router.get("/:id", async (req, res) => {
    const crawl = await monitor.findById(id.parse(req.params.id));
    if (!crawl) {
      res.status(404).json({ error: "Crawl not found" });
      return;
    }
    res.json(crawl);
  });
  return router;
}
