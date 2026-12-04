import { z } from "zod";
import type { ICrawlRepository } from "../ports/ICrawlRepository.js";

export const StartCrawlSchema = z.object({
  siteId: z.uuid(),
  mode: z.enum(["full", "incremental"]).default("full"),
  maxPages: z.number().int().min(1).max(10000).default(100),
  maxDepth: z.number().int().min(0).max(50).default(5),
});

export class StartCrawlUseCase {
  constructor(private readonly _crawls: ICrawlRepository) {}

  execute(input: unknown) {
    return this._crawls.create(StartCrawlSchema.parse(input));
  }
}
