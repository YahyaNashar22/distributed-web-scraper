import type { Redis } from "ioredis";
import { expect, it, vi } from "vitest";
import { BrowserScriptCache } from "./BrowserScriptCache.js";

const headers = {
  "content-type": "text/javascript",
  "cache-control": "public, max-age=7200",
  "content-encoding": "gzip",
  "content-length": "99",
};
function cache() {
  const values = new Map<string, string>();
  const set = vi.fn(async (key: string, value: string) => {
    values.set(key, value);
  });
  return {
    set,
    cache: new BrowserScriptCache({
      get: async (key: string) => values.get(key) ?? null,
      set,
    } as unknown as Redis),
  };
}

it("shares public JavaScript with a bounded freshness lifetime and decoded body", async () => {
  const { cache: scripts, set } = cache();
  await scripts.put(
    "https://example.com/app.js",
    200,
    headers,
    Buffer.from("app()"),
  );
  expect(set.mock.calls[0]?.slice(2)).toEqual(["EX", 3600]);
  const found = await scripts.get("https://example.com/app.js");
  expect(Buffer.from(found!.body, "base64").toString()).toBe("app()");
  expect(found!.headers).not.toHaveProperty("content-encoding");
  expect(found!.headers).not.toHaveProperty("content-length");
  expect(await scripts.get("https://other.example/app.js")).toBeNull();
});

it.each([
  { "cache-control": "private, max-age=120" },
  { "cache-control": "public, no-store, max-age=120" },
  { "cache-control": "public, no-cache, max-age=120" },
  { "cache-control": "max-age=120" },
  { "content-type": "text/html" },
  { "set-cookie": "session=private" },
  { vary: "Cookie" },
  { vary: "Accept-Language" },
  { age: "7201" },
  { age: "invalid" },
])(
  "does not share private, stale or non-script responses: %o",
  async (override) => {
    const { cache: scripts, set } = cache();
    await scripts.put(
      "https://example.com/app.js",
      200,
      { ...headers, ...override },
      Buffer.from("app()"),
    );
    expect(set).not.toHaveBeenCalled();
  },
);

it("does not cache errors or oversized scripts", async () => {
  const { cache: scripts, set } = cache();
  await scripts.put(
    "https://example.com/app.js",
    503,
    headers,
    Buffer.from("error"),
  );
  await scripts.put(
    "https://example.com/app.js",
    200,
    headers,
    Buffer.alloc(512001),
  );
  expect(set).not.toHaveBeenCalled();
});

it("honors a shorter shared-cache lifetime and response age", async () => {
  const { cache: scripts, set } = cache();
  await scripts.put(
    "https://example.com/app.js",
    200,
    {
      ...headers,
      "cache-control": "public, max-age=7200, s-maxage=120",
      age: "20",
    },
    Buffer.from("app()"),
  );
  expect(set.mock.calls[0]?.slice(2)).toEqual(["EX", 100]);
});
