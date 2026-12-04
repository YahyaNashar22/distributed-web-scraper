import { expect, it, vi, afterEach } from "vitest";
import { HttpPageFetcher, retryAfterMs } from "./HttpPageFetcher.js";

afterEach(() => vi.unstubAllGlobals());

it("checks redirect destinations before following them", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/admin" },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const guard = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("Forbidden target"));
  await expect(
    new HttpPageFetcher("TestBot/1.0", guard).fetch({
      url: "https://example.com",
    }),
  ).rejects.toThrow("Forbidden target");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("sends conditional headers and preserves 304 responses", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 304 }));
  vi.stubGlobal("fetch", fetch);
  const result = await new HttpPageFetcher("TestBot/1.0", vi.fn()).fetch({
    url: "https://example.com",
    etag: '"v1"',
  });
  expect(result.statusCode).toBe(304);
  expect(result.html).toBeNull();
  expect(fetch.mock.calls[0]).toEqual([
    "https://example.com",
    expect.objectContaining({
      headers: expect.objectContaining({ "If-None-Match": '"v1"' }),
    }),
  ]);
});

it("parses both Retry-After formats without negative delays", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  expect(retryAfterMs("12", now)).toBe(12000);
  expect(retryAfterMs("Fri, 04 Dec 2026 12:01:00 GMT", now)).toBe(60000);
  expect(retryAfterMs("bad", now)).toBe(0);
  expect(retryAfterMs("-1", now)).toBe(0);
});
