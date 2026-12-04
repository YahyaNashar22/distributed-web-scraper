import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { Redis } from "ioredis";
import { RobotsPolicy } from "./RobotsPolicy.js";

it("honors allow, disallow, crawl delay and named agents from saved rules", async () => {
  const rules = readFileSync(
    new URL("./fixtures/robots.txt", import.meta.url),
    "utf8",
  );
  const redis = { get: vi.fn(async () => rules) } as unknown as Redis;
  const urls = { assertAllowed: vi.fn() };
  const limiter = { acquire: vi.fn() };
  const policy = new RobotsPolicy(
    redis,
    urls,
    limiter,
    "LeagueResearchBot/1.0",
    1,
  );
  expect(await policy.isAllowed("https://example.com/private/profile")).toBe(
    false,
  );
  expect(await policy.isAllowed("https://example.com/private/public")).toBe(
    true,
  );
  expect(await policy.isAllowed("https://example.com/champions")).toBe(true);
  expect(await policy.crawlDelay("https://example.com/champions")).toBe(2);
  expect(
    await new RobotsPolicy(redis, urls, limiter, "BadBot/1.0", 1).isAllowed(
      "https://example.com/champions",
    ),
  ).toBe(false);
});

it("does not treat an unavailable robots cache as permission to crawl", async () => {
  const redis = {
    get: vi.fn().mockRejectedValue(new Error("Redis down")),
  } as unknown as Redis;
  const policy = new RobotsPolicy(
    redis,
    { assertAllowed: vi.fn() },
    { acquire: vi.fn() },
    "LeagueResearchBot/1.0",
    1,
  );
  await expect(
    policy.isAllowed("https://example.com/champions"),
  ).rejects.toThrow("Redis down");
});
