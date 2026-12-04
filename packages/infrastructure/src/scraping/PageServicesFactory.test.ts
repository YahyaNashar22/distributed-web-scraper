import { readFileSync } from "node:fs";
import type { Redis } from "ioredis";
import type { ISite } from "@scraper/application";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrowserManager } from "./BrowserPageFetcher.js";
import { PageServicesFactory } from "./PageServicesFactory.js";

const { lookupMock } = vi.hoisted(() => ({ lookupMock: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));

beforeEach(() => {
  lookupMock.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
});
afterEach(() => vi.unstubAllGlobals());

function createFetcher() {
  const values = new Map<string, string>();
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
      return "OK";
    },
    eval: async () => 0,
  } as unknown as Redis;
  const site: ISite = {
    id: "test-site",
    name: "Test site",
    hostname: "example.com",
    seedUrl: "https://example.com/champions",
    fetchStrategy: "http",
    requestsPerSecond: 1,
    enabled: true,
    contentSelector: "main",
    fieldSelectors: {},
    linkPattern: null,
    readySelector: "h1",
    resourceHosts: [],
  };
  return new PageServicesFactory(
    redis,
    new BrowserManager(),
    "LeagueResearchBot/1.0",
  ).create(site).fetcher;
}

it("fetches robots first and checks every page against cached rules", async () => {
  const rules = readFileSync(
    new URL("./fixtures/robots.txt", import.meta.url),
    "utf8",
  );
  const fetch = vi.fn(async (input: string | URL) =>
    String(input).endsWith("/robots.txt")
      ? new Response(rules)
      : new Response("<main><h1>Champion</h1></main>", {
          headers: { "Content-Type": "text/html" },
        }),
  );
  vi.stubGlobal("fetch", fetch);
  const fetcher = createFetcher();
  await fetcher.fetch({ url: "https://example.com/champions" });
  await expect(
    fetcher.fetch({ url: "https://example.com/private/profile" }),
  ).rejects.toThrow("Disallowed by robots.txt");
  await fetcher.fetch({ url: "https://example.com/private/public" });
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
    "https://example.com/robots.txt",
    "https://example.com/champions",
    "https://example.com/private/public",
  ]);
});

it("does not fetch page content when robots is unavailable", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      new Response(null, { status: 503, headers: { "Retry-After": "2" } }),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(
    createFetcher().fetch({ url: "https://example.com/champions" }),
  ).rejects.toMatchObject({
    message: "robots.txt returned 503",
    retryAfterMs: 2000,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(String(fetch.mock.calls[0]?.[0])).toBe(
    "https://example.com/robots.txt",
  );
});
