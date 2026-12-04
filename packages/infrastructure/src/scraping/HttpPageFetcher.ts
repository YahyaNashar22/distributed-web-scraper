import {
  type IFetchInput,
  type IFetchResult,
  type IPageFetcher,
} from "@scraper/application";

export type RequestGuard = (url: string) => Promise<void>;

export function retryAfterMs(
  value: string | undefined,
  now = Date.now(),
): number {
  if (!value) return 0;
  const seconds = Number(value);
  return Math.max(
    0,
    Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now || 0,
  );
}

export class HttpPageFetcher implements IPageFetcher {
  constructor(
    private readonly _userAgent: string,
    private readonly _guard: RequestGuard,
    private readonly _timeoutMs = 15000,
  ) {}

  async fetch(input: IFetchInput): Promise<IFetchResult> {
    const started = Date.now();
    const signal = AbortSignal.timeout(this._timeoutMs);
    let url = input.url;
    for (let redirects = 0; redirects <= 5; redirects++) {
      await this._guard(url);
      const response = await fetch(url, {
        redirect: "manual",
        signal,
        headers: {
          "User-Agent": this._userAgent,
          Accept: "text/html",
          ...(input.etag ? { "If-None-Match": input.etag } : {}),
          ...(input.lastModified
            ? { "If-Modified-Since": input.lastModified }
            : {}),
        },
      });
      const location = response.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(response.status) && location) {
        await response.body?.cancel();
        url = new URL(location, url).href;
        continue;
      }
      let html: string | null = null;
      if ((response.headers.get("content-type") ?? "").includes("text/html")) {
        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader)
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 5_000_000) {
              await reader.cancel();
              throw new Error("HTML exceeds 5 MB limit");
            }
            chunks.push(value);
          }
        html = Buffer.concat(chunks).toString("utf8");
      } else await response.body?.cancel();
      return {
        url,
        statusCode: response.status,
        html,
        headers: Object.fromEntries(response.headers),
        durationMs: Date.now() - started,
        fetchedAt: new Date(),
      };
    }
    throw new Error("Too many redirects");
  }
}
