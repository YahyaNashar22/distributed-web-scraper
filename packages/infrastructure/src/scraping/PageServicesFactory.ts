import type { Redis } from "ioredis";
import {
  ApplicationError,
  type ISite,
  type PageServices,
} from "@scraper/application";
import { BrowserManager, BrowserPageFetcher } from "./BrowserPageFetcher.js";
import { BrowserScriptCache } from "./BrowserScriptCache.js";
import { CheerioPageParser } from "./CheerioPageParser.js";
import { HttpPageFetcher } from "./HttpPageFetcher.js";
import { RedisRateLimiter } from "./RedisRateLimiter.js";
import { RobotsPolicy } from "./RobotsPolicy.js";
import { UrlPolicy } from "./UrlPolicy.js";

export class PageServicesFactory {
  constructor(
    private readonly _redis: Redis,
    private readonly _browsers: BrowserManager,
    private readonly _userAgent: string,
    private readonly _localHosts: string[] = [],
  ) {}

  create(site: ISite): PageServices {
    const urls = new UrlPolicy(this._localHosts);
    const limiter = new RedisRateLimiter(this._redis);
    const robots = new RobotsPolicy(
      this._redis,
      urls,
      limiter,
      this._userAgent,
      site.requestsPerSecond,
    );
    const guard = async (url: string, navigation = true, network = true) => {
      const hostname = new URL(url).hostname;
      const allowedHostname =
        !navigation && site.resourceHosts.includes(hostname)
          ? hostname
          : site.hostname;
      await urls.assertAllowed(url, allowedHostname);
      if (!(await robots.isAllowed(url)))
        throw new ApplicationError("FORBIDDEN", "Disallowed by robots.txt");
      if (!network) return;
      const delay = await robots.crawlDelay(url);
      await limiter.acquire(
        hostname,
        delay > 0
          ? Math.min(site.requestsPerSecond, 1 / delay)
          : site.requestsPerSecond,
      );
    };
    return {
      fetcher:
        site.fetchStrategy === "browser"
          ? new BrowserPageFetcher(
              this._browsers,
              this._userAgent,
              guard,
              site.readySelector,
              new BrowserScriptCache(this._redis),
            )
          : new HttpPageFetcher(this._userAgent, guard),
      parser: new CheerioPageParser(site.contentSelector, site.fieldSelectors),
    };
  }
}
