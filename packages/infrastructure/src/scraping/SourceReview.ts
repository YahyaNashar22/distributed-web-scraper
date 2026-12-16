import type { Redis } from "ioredis";
import { normalizeUrl, type IUrlPolicy } from "@scraper/application";
import { RobotsPolicy } from "./RobotsPolicy.js";
import { RedisRateLimiter } from "./RedisRateLimiter.js";

export class SourceReview {
  constructor(
    private readonly _redis: Redis,
    private readonly _urls: IUrlPolicy,
    private readonly _userAgent: string,
  ) {}

  async check(input: string, requestsPerSecond: number) {
    const url = normalizeUrl(input);
    const robotsUrl = new URL("/robots.txt", url).href;
    try {
      await this._urls.assertAllowed(url, new URL(url).hostname);
    } catch (error) {
      return {
        url,
        robotsUrl,
        decision: "blocked",
        reason: error instanceof Error ? error.message : String(error),
        addressAllowed: false,
      };
    }
    try {
      const result = await new RobotsPolicy(
        this._redis,
        this._urls,
        new RedisRateLimiter(this._redis),
        this._userAgent,
        requestsPerSecond,
      ).inspect(url);
      return {
        url,
        ...result,
        addressAllowed: true,
        decision: result.allowed ? "allowed" : "blocked",
        effectiveRequestsPerSecond:
          result.crawlDelaySeconds > 0
            ? Math.min(requestsPerSecond, 1 / result.crawlDelaySeconds)
            : requestsPerSecond,
        reason: result.allowed
          ? "Robots rules allow this URL for our crawler. Review terms and licensing before collecting content."
          : "Robots rules deny this URL for our crawler.",
      };
    } catch (error) {
      return {
        url,
        robotsUrl,
        decision: "unknown",
        addressAllowed: true,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
