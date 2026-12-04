import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

interface CachedScript {
  body: string;
  headers: Record<string, string>;
}

// Only explicitly public, fresh JavaScript is shared; HTML and live data are not.
export class BrowserScriptCache {
  constructor(private readonly _redis: Redis) {}

  private key(url: string) {
    return `crawl:scripts:${createHash("sha256").update(url).digest("hex")}`;
  }

  async get(url: string): Promise<CachedScript | null> {
    const value = await this._redis.get(this.key(url));
    return value ? (JSON.parse(value) as CachedScript) : null;
  }

  async put(
    url: string,
    status: number,
    headers: Record<string, string>,
    body: Buffer,
  ) {
    const policy = headers["cache-control"] ?? "";
    const maxAge = Number(
      (policy.match(/(?:^|,)\s*s-maxage=(\d+)/i) ??
        policy.match(/(?:^|,)\s*max-age=(\d+)/i))?.[1] ?? 0,
    );
    if (
      status !== 200 ||
      body.length > 512_000 ||
      !maxAge ||
      !/(?:^|,)\s*public\b/i.test(policy) ||
      /\b(?:private|no-store|no-cache)\b/i.test(policy) ||
      headers["set-cookie"] ||
      (headers.vary ?? "")
        .split(",")
        .some(
          (field) =>
            field.trim() && field.trim().toLowerCase() !== "accept-encoding",
        ) ||
      !/(?:javascript|ecmascript)/i.test(headers["content-type"] ?? "")
    )
      return;
    const safeHeaders = Object.fromEntries(
      Object.entries(headers).filter(
        ([key]) =>
          ![
            "content-encoding",
            "content-length",
            "transfer-encoding",
            "connection",
            "age",
          ].includes(key),
      ),
    );
    const age = Math.max(0, Number(headers.age ?? 0));
    const ttl = Math.floor(Math.min(3600, maxAge - age));
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    await this._redis.set(
      this.key(url),
      JSON.stringify({ body: body.toString("base64"), headers: safeHeaders }),
      "EX",
      ttl,
    );
  }
}
