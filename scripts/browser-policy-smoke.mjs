import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Redis } from "ioredis";
import { chromium } from "playwright";
import { PageServicesFactory } from "@scraper/infrastructure";
import { BrowserScriptCache } from "../packages/infrastructure/dist/scraping/BrowserScriptCache.js";

const counts = new Map();
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  counts.set(path, (counts.get(path) ?? 0) + 1);
  if (path === "/robots.txt")
    return res.end("User-agent: *\nDisallow: /private/\n");
  if (path === "/app.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.setHeader("Cache-Control", "public, max-age=600");
    return res.end(
      "document.querySelector('main').insertAdjacentHTML('beforeend','<p>Rendered script</p>')",
    );
  }
  if (path === "/redirect.js") {
    res.writeHead(302, { Location: "/private/blocked.js" });
    return res.end();
  }
  res.setHeader("Content-Type", "text/html");
  const script =
    path === "/denied"
      ? "/private/blocked.js"
      : path === "/redirect"
        ? "/redirect.js"
        : "/app.js";
  res.end(
    `<main><h1>Policy fixture</h1></main><script src="${script}"></script>`,
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const redis = new Redis({
  host: process.env.REDIS_HOST ?? "127.0.0.1",
  port: Number(process.env.REDIS_PORT ?? 6379),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_CHANNEL
    ? { channel: process.env.BROWSER_CHANNEL }
    : {}),
});
try {
  const site = {
    hostname: "127.0.0.1",
    fetchStrategy: "browser",
    requestsPerSecond: 100,
    readySelector: "h1",
    resourceHosts: [],
    contentSelector: "main",
    fieldSelectors: {},
  };
  const factory = new PageServicesFactory(
    redis,
    { get: async () => browser },
    "PolicyTestBot/1.0 (+https://example.org/contact)",
    ["127.0.0.1"],
  );
  const fetcher = factory.create(site).fetcher;
  for (const path of ["/first", "/second"]) {
    const response = await fetcher.fetch({ url: origin + path });
    assert.match(response.html, /<p>Rendered script<\/p>/);
  }
  assert.equal(
    counts.get("/app.js"),
    1,
    "Second context must use the shared public script cache",
  );
  await new BrowserScriptCache(redis).put(
    origin + "/private/blocked.js",
    200,
    {
      "content-type": "text/javascript",
      "cache-control": "public, max-age=600",
    },
    Buffer.from(
      "document.querySelector('main').innerHTML='<h1>POLICY_BYPASS</h1>'",
    ),
  );
  for (const path of ["/denied", "/redirect"]) {
    const response = await fetcher.fetch({ url: origin + path });
    assert.doesNotMatch(response.html, /POLICY_BYPASS/);
  }
  assert.equal(counts.get("/private/blocked.js") ?? 0, 0);
  console.log(
    "Browser checks passed: shared script cache, robots enforcement on cache hits, guarded script redirects.",
  );
} finally {
  await browser.close();
  const keys = ["/app.js", "/private/blocked.js", "/redirect.js"].map(
    (path) =>
      `crawl:scripts:${createHash("sha256")
        .update(origin + path)
        .digest("hex")}`,
  );
  await redis.del(
    ...keys,
    `crawl:robots:${origin}`,
    `crawl:robots:${origin}:lock`,
  );
  await redis.quit();
  await new Promise((resolve) => server.close(resolve));
}
