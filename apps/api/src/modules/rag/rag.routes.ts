import { Router } from "express";
import { z } from "zod";
import type {
  PostgresRagJobs,
  PostgresKnowledgeGraph,
  PostgresConversations,
} from "@scraper/infrastructure";
import type { AuthService } from "../auth/AuthService.js";

const profile = z.enum(["compact", "balanced"]).default("balanced");
const request = z
  .object({
    question: z.string().trim().min(2).max(600),
    mode: z.enum(["rag", "graph"]).default("rag"),
    profile,
    siteId: z.string().uuid().optional(),
    language: z.enum(["en", "es", "auto"]).optional(),
  })
  .strict();
export function createRagRouter(
  jobs: PostgresRagJobs,
  graph: PostgresKnowledgeGraph,
  auth: AuthService,
  conversations: PostgresConversations,
) {
  const router = Router();
  router.post("/rag/grade", auth.require("admin"), async (req, res) => {
    const input = z
      .object({
        question: z.string().max(600),
        expectedAnswer: z.string().max(3000),
        expectedUnanswerable: z.boolean(),
        evidence: z
          .array(
            z.object({ url: z.url(), quote: z.string().max(1500) }).strict(),
          )
          .max(12),
        answer: z.string().max(10000),
        refused: z.boolean(),
      })
      .strict()
      .parse(req.body);
    const job = await jobs.enqueue(
      { kind: "grade", ...input },
      res.locals.user.id,
    );
    res.status(202).json({ ...job, statusUrl: `/rag/jobs/${job.id}` });
  });
  router.post("/ask", async (req, res) => {
    const { conversationId, remember, ...input } = request
      .extend({
        conversationId: z.uuid().optional(),
        remember: z.boolean().default(false),
      })
      .parse(req.body);
    const job =
      remember || conversationId
        ? await conversations.ask(input, res.locals.user.id, conversationId)
        : await jobs.enqueue({ kind: "ask", ...input }, res.locals.user.id);
    res
      .status(202)
      .location(`/rag/jobs/${job.id}`)
      .json({ ...job, statusUrl: `/rag/jobs/${job.id}` });
  });
  router.get("/conversations", async (_req, res) =>
    res.json(await conversations.list(res.locals.user.id)),
  );
  router.get("/conversations/:id", async (req, res) => {
    const conversation = await conversations.get(
      z.uuid().parse(req.params.id),
      res.locals.user.id,
    );
    if (!conversation) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    res.json(conversation);
  });
  router.get("/search/hybrid", async (req, res) => {
    const { q, ...query } = req.query;
    const input = request.parse({ ...query, question: q, mode: "rag" });
    const job = await jobs.enqueue(
      { kind: "search", ...input },
      res.locals.user.id,
    );
    res
      .status(202)
      .location(`/rag/jobs/${job.id}`)
      .json({ ...job, statusUrl: `/rag/jobs/${job.id}` });
  });
  router.get("/rag/jobs/:id", async (req, res) => {
    const job = await jobs.get(
      z.uuid().parse(req.params.id),
      res.locals.user.id,
      res.locals.user.role === "admin",
    );
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json(job);
  });
  router.get("/rag/status", auth.require("admin"), async (_req, res) =>
    res.json(await jobs.status()),
  );
  router.get("/rag/coverage", async (req, res) =>
    res.json(await jobs.coverage(profile.parse(req.query.profile))),
  );
  router.post("/rag/index", auth.require("admin"), async (req, res) => {
    const input = z
      .object({
        profile,
        graph: z.boolean().default(true),
        siteId: z.uuid().optional(),
        pageIds: z.array(z.uuid()).min(1).max(2000).optional(),
        limit: z.number().int().min(1).max(2000).default(50),
        missingOnly: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);
    res.status(202).json(await jobs.schedule(input, res.locals.user.id));
  });
  router.post("/rag/jobs/:id/retry", auth.require("admin"), async (req, res) =>
    res.status(202).json(await jobs.retry(z.uuid().parse(req.params.id))),
  );
  router.get("/graph/nodes", async (req, res) => {
    const query = z
      .object({
        q: z.string().trim().max(120).default(""),
        siteId: z.uuid().optional(),
      })
      .parse(req.query);
    res.json(await graph.search(query.q, query.siteId));
  });
  router.get("/graph/nodes/:id/neighbors", async (req, res) => {
    const query = z
      .object({
        depth: z.coerce.number().int().min(1).max(3).default(2),
        siteId: z.uuid().optional(),
      })
      .parse(req.query);
    res.json(
      await graph.neighborhood(
        [z.uuid().parse(req.params.id)],
        query.depth,
        query.siteId,
      ),
    );
  });
  router.get("/graph/merges", auth.require("admin"), async (_req, res) =>
    res.json(await graph.merges()),
  );
  return router;
}
