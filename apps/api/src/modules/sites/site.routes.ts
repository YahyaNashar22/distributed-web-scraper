import { Router } from "express";
import { z } from "zod";
import { normalizeUrl } from "@scraper/application";
import type {
  PostgresSiteRepository,
  UrlPolicy,
} from "@scraper/infrastructure";
import type { AuthService } from "../auth/AuthService.js";

const siteSchema = z.object({
  name: z.string().trim().min(1).max(100),
  seedUrl: z.url(),
  fetchStrategy: z.enum(["http", "browser"]),
  requestsPerSecond: z.number().min(0.05).max(100).default(1),
  contentSelector: z
    .string()
    .min(1)
    .max(500)
    .default("main, article, .mw-parser-output, body"),
  fieldSelectors: z.record(z.string().max(80), z.string().max(500)).default({}),
  linkPattern: z.string().max(500).nullable().default(null),
  readySelector: z.string().min(1).max(500).default("h1"),
  resourceHosts: z
    .array(
      z
        .string()
        .toLowerCase()
        .regex(/^[a-z0-9.-]+$/),
    )
    .max(20)
    .default([]),
  termsReviewed: z.literal(true),
});

export function createSiteRouter(
  sites: PostgresSiteRepository,
  urls: UrlPolicy,
  auth: AuthService,
) {
  const router = Router();
  router.get("/", async (_req, res) => res.json(await sites.list()));
  router.post("/", auth.require("admin"), async (req, res) => {
    const input = siteSchema.parse(req.body);
    const seedUrl = normalizeUrl(input.seedUrl);
    const hostname = new URL(seedUrl).hostname;
    await urls.assertAllowed(seedUrl, hostname);
    for (const host of input.resourceHosts)
      await urls.assertAllowed(`https://${host}/`, host);
    if (input.linkPattern) {
      try {
        new RegExp(input.linkPattern);
      } catch {
        res.status(400).json({ error: "Invalid link pattern" });
        return;
      }
    }
    res.status(201).json(await sites.create({ ...input, hostname, seedUrl }));
  });
  return router;
}
