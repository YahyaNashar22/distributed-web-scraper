import { Router } from "express";
import { z } from "zod";
import type { PostgresDocumentRepository } from "@scraper/infrastructure";
import { id, pagination } from "../validation.js";

export function createDocumentRouter(documents: PostgresDocumentRepository) {
  const router = Router();
  router.get("/documents", async (req, res) =>
    res.json(await documents.list(pagination.parse(req.query))),
  );
  router.get("/documents/:id", async (req, res) => {
    const version = z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .parse(req.query.version);
    const document = await documents.findById(id.parse(req.params.id), version);
    if (!document) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    res.json(document);
  });
  router.get("/documents/:id/versions", async (req, res) =>
    res.json(await documents.versions(id.parse(req.params.id))),
  );
  router.get("/pages/:id/raw", async (req, res) => {
    const raw = await documents.raw(id.parse(req.params.id));
    if (!raw) {
      res.status(404).json({ error: "Raw fetch not found" });
      return;
    }
    res.json(raw);
  });
  router.get("/search", async (req, res) => {
    const q = z.string().trim().min(1).max(200).parse(req.query.q);
    res.json(await documents.search(q, pagination.parse(req.query)));
  });
  return router;
}
