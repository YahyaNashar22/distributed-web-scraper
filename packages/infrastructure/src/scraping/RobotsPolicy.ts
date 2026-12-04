import robotsParser from "robots-parser";
import type { Redis } from "ioredis";
import {
  FetchError,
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
      const lock = await this._redis.set(`${key}:lock`, "1", "PX", 15000, "NX");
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
        } else throw new FetchError(`robots.txt returned ${response.status}`);
        await this._redis.set(key, text, "EX", 3600);
      } finally {
        await this._redis.del(`${key}:lock`);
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
}
