import { afterEach, expect, it, vi } from "vitest";
import type { Redis } from "ioredis";
import { SourceReview } from "./SourceReview.js";

afterEach(() => vi.unstubAllGlobals());
function setup(
  status = 200,
  text = "User-agent: *\nAllow: /champions/\nDisallow: /private/\nCrawl-delay: 3",
) {
  const cache = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => cache.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      cache.set(key, value);
      return "OK";
    }),
    eval: vi.fn(async () => 0),
    ttl: vi.fn(async () => 3599),
  } as unknown as Redis;
  const urls = { assertAllowed: vi.fn(async () => {}) };
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(text, { status }),
  );
  vi.stubGlobal("fetch", fetcher);
  return {
    review: new SourceReview(redis, urls, "LeagueResearchBot/1.0"),
    urls,
    fetcher,
  };
}
it("shows the same robots decision, matched rule and stricter rate used by crawling", async () => {
  const { review, fetcher } = setup();
  const allowed = await review.check("https://example.test/champions/nasus", 1);
  expect(allowed).toMatchObject({
    decision: "allowed",
    allowed: true,
    httpStatus: 200,
    matchedLine: 2,
    effectiveRequestsPerSecond: 1 / 3,
  });
  expect(
    (await review.check("https://example.test/private/account", 1)).decision,
  ).toBe("blocked");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(String(fetcher.mock.calls[0]?.[0])).toBe(
    "https://example.test/robots.txt",
  );
});
it("does not fetch robots or page content for a blocked address", async () => {
  const { review, urls, fetcher } = setup();
  urls.assertAllowed.mockRejectedValueOnce(new Error("Private address"));
  expect(await review.check("https://example.test/champions", 1)).toMatchObject(
    { decision: "blocked", addressAllowed: false },
  );
  expect(fetcher).not.toHaveBeenCalled();
});
it("reports unavailable robots as unknown instead of granting permission", async () => {
  const { review, fetcher } = setup();
  fetcher.mockRejectedValueOnce(new Error("Timeout"));
  expect(await review.check("https://example.test/champions", 1)).toMatchObject(
    { decision: "unknown", reason: "Timeout" },
  );
});
it.each([401, 403])(
  "denies crawling when robots returns %s",
  async (status) => {
    const { review } = setup(status, "Denied");
    expect(
      await review.check("https://example.test/champions", 1),
    ).toMatchObject({ decision: "blocked", httpStatus: status });
  },
);
it.each([404, 410])(
  "shows the explicit no-robots policy for %s",
  async (status) => {
    const { review } = setup(status, "Missing");
    expect(
      await review.check("https://example.test/champions", 1),
    ).toMatchObject({ decision: "allowed", httpStatus: status, rules: "" });
  },
);
