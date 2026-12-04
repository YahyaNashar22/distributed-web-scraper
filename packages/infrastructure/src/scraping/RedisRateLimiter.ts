import { setTimeout } from "node:timers/promises";
import type { Redis } from "ioredis";
import type { IRateLimiter } from "@scraper/application";

// Redis TIME and an atomic check prevent concurrent workers from taking the same slot.
const acquireScript = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + tonumber(time[2]) / 1000
local next = tonumber(redis.call('GET', KEYS[1]) or '0')
if next > now then return math.ceil(next - now) end
redis.call('SET', KEYS[1], now + tonumber(ARGV[1]), 'PX', math.ceil(tonumber(ARGV[1])))
return 0`;

export class RedisRateLimiter implements IRateLimiter {
  constructor(private readonly _redis: Redis) {}

  async acquire(
    hostname: string,
    requestsPerSecond: number,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!Number.isFinite(requestsPerSecond) || requestsPerSecond <= 0)
      throw new Error("Invalid rate limit");
    for (;;) {
      signal?.throwIfAborted();
      const wait = Number(
        await this._redis.eval(
          acquireScript,
          1,
          `crawl:rate:${hostname}`,
          Math.ceil(1000 / requestsPerSecond),
        ),
      );
      if (!wait) return;
      await setTimeout(wait, undefined, signal ? { signal } : {});
    }
  }
}
