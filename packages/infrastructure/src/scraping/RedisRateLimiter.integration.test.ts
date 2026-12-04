import { Redis } from "ioredis";
import { afterAll, describe, expect, it } from "vitest";
import { RedisRateLimiter } from "./RedisRateLimiter.js";

describe.skipIf(!process.env.TEST_REDIS_URL)("shared domain limiter", () => {
  const redis = process.env.TEST_REDIS_URL
    ? new Redis(process.env.TEST_REDIS_URL)
    : undefined;
  afterAll(async () => {
    await redis?.quit();
  });
  it("spaces requests across independent worker limiter instances", async () => {
    const host = `test-${crypto.randomUUID()}.example`;
    const times: number[] = [];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        await new RedisRateLimiter(redis!).acquire(host, 20);
        times.push(Date.now());
      }),
    );
    times.sort((a, b) => a - b);
    expect(times[5]! - times[0]!).toBeGreaterThanOrEqual(230);
    await redis!.del(`crawl:rate:${host}`);
  });
});
