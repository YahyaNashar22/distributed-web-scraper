import robotsParser from "robots-parser";
import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import {
  FetchError,
  retryAfterMs,
  type IRateLimiter,
  type IRobotsPolicy,
  type IUrlPolicy,
} from "@scraper/application";

export class RobotsPolicy implements IRobotsPolicy {
  constructor(
    private readonly _redis: Redis,
    private readonly _urls: IUrlPolicy,
    private readonly _limiter: IRateLimiter,
    private readonly _userAgent: string,
    private readonly _rps: number,
  ) {}

  private async rules(input: string) {
    const url = new URL("/robots.txt", input);
    const key = `crawl:robots:${url.origin}`;
    let text = await this._redis.get(key);
    if (text === null) {
      // Serialize cache misses across workers; do not stampede robots.txt.
      const token = randomUUID();
      const lock = await this._redis.set(
        `${key}:lock`,
        token,
        "PX",
        Math.ceil(1000 / this._rps) + 15000,
        "NX",
      );
      if (!lock) throw new FetchError("robots.txt is being refreshed", 1000);
      try {
        await this._urls.assertAllowed(url.href, url.hostname);
        await this._limiter.acquire(url.hostname, this._rps);
        const response = await fetch(url, {
          headers: { "User-Agent": this._userAgent },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        });
        if (response.status === 404 || response.status === 410) text = "";
        else if (response.status === 401 || response.status === 403)
          text = "User-agent: *\nDisallow: /";
        else if (response.ok) {
          text = await response.text();
          if (text.length > 512000)
            throw new FetchError("robots.txt exceeds size limit");
        } else
          throw new FetchError(
            `robots.txt returned ${response.status}`,
            retryAfterMs(response.headers.get("retry-after") ?? undefined),
          );
        await this._redis.set(key, text, "EX", 3600);
        await this._redis.set(
          `${key}:meta`,
          JSON.stringify({
            statusCode: response.status,
            checkedAt: new Date().toISOString(),
          }),
          "EX",
          3600,
        );
      } finally {
        await this._redis.eval(
          "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
          1,
          `${key}:lock`,
          token,
        );
      }
    }
    return robotsParser(url.href, text);
  }

  async isAllowed(url: string): Promise<boolean> {
    return (
      (await this.rules(url)).isAllowed(url, this._userAgent.split("/")[0]) !==
      false
    );
  }

  async crawlDelay(url: string): Promise<number> {
    return (
      (await this.rules(url)).getCrawlDelay(this._userAgent.split("/")[0]!) ?? 0
    );
  }

  async inspect(input: string) {
    const rules = await this.rules(input);
    const robotsUrl = new URL("/robots.txt", input).href;
    const key = `crawl:robots:${new URL(input).origin}`;
    const [text, meta, ttl] = await Promise.all([
      this._redis.get(key),
      this._redis.get(`${key}:meta`),
      this._redis.ttl(key),
    ]);
    const metadata = meta
      ? (JSON.parse(meta) as { statusCode: number; checkedAt: string })
      : null;
    const agent = this._userAgent.split("/")[0]!;
    const line = rules.getMatchingLineNumber(input, agent);
    return {
      robotsUrl,
      userAgent: this._userAgent,
      allowed: rules.isAllowed(input, agent) !== false,
      crawlDelaySeconds: rules.getCrawlDelay(agent) ?? 0,
      rules: text ?? "",
      httpStatus: metadata?.statusCode ?? null,
      matchedLine: line && line > 0 ? line : null,
      matchingRule:
        line && line > 0 ? (text?.split(/\r?\n/)[line - 1] ?? null) : null,
      checkedAt: metadata?.checkedAt ?? null,
      cacheExpiresAt:
        ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null,
    };
  }
}
