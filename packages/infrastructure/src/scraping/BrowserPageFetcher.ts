import { chromium, type Browser } from "playwright";
import type {
  IFetchInput,
  IFetchResult,
  IPageFetcher,
} from "@scraper/application";
import type { RequestGuard } from "./HttpPageFetcher.js";
import type { BrowserScriptCache } from "./BrowserScriptCache.js";

// One browser per process; every task gets a fresh context with no persisted login.
export class BrowserManager {
  private _browser: Promise<Browser> | undefined;
  get(): Promise<Browser> {
    return (this._browser ??= chromium.launch({ headless: true }));
  }
  async close() {
    await (await this._browser)?.close();
  }
}

export class BrowserPageFetcher implements IPageFetcher {
  constructor(
    private readonly _browsers: BrowserManager,
    private readonly _userAgent: string,
    private readonly _guard: RequestGuard,
    private readonly _readySelector = "h1",
    private readonly _scripts?: BrowserScriptCache,
  ) {}

  async fetch(input: IFetchInput): Promise<IFetchResult> {
    const started = Date.now();
    const context = await (
      await this._browsers.get()
    ).newContext({
      userAgent: this._userAgent,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    try {
      const page = await context.newPage();
      let guardError: unknown;
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (
          ["image", "media", "font", "stylesheet"].includes(
            request.resourceType(),
          )
        ) {
          await route.abort();
          return;
        }
        try {
          if (
            request.isNavigationRequest() &&
            request.frame() !== page.mainFrame()
          ) {
            await route.abort();
            return;
          }
          const script = request.resourceType() === "script";
          const cached = script
            ? await this._scripts?.get(request.url())
            : null;
          await this._guard(
            request.url(),
            request.isNavigationRequest(),
            !cached,
          );
          if (cached) {
            await route.fulfill({
              status: 200,
              headers: cached.headers,
              body: Buffer.from(cached.body, "base64"),
            });
          } else {
            // Playwright routing does not intercept every browser redirect hop.
            // Fail closed: approved browser targets must use canonical URLs.
            const result = await route.fetch({
              maxRedirects: 0,
              timeout: 15000,
            });
            if (
              [301, 302, 303, 307, 308].includes(result.status()) &&
              result.headers().location
            )
              throw new Error(
                "Browser redirects are blocked; configure a canonical URL",
              );
            if (script && this._scripts)
              await this._scripts.put(
                request.url(),
                result.status(),
                result.headers(),
                await result.body(),
              );
            await route.fulfill({ response: result });
          }
        } catch (error) {
          if (
            request.isNavigationRequest() &&
            request.frame() === page.mainFrame()
          )
            guardError = error;
          await route.abort().catch(() => {});
        }
      });
      const response = await page
        .goto(input.url, { waitUntil: "domcontentloaded", timeout: 120000 })
        .catch((error) => {
          throw guardError ?? error;
        });
      if (!response) throw new Error("Browser navigation returned no response");
      if (response.ok())
        await page
          .locator(this._readySelector)
          .first()
          .waitFor({ timeout: 15000 });
      const html = await page.content();
      if (Buffer.byteLength(html) > 5_000_000)
        throw new Error("HTML exceeds 5 MB limit");
      return {
        url: page.url(),
        statusCode: response.status(),
        html,
        headers: await response.allHeaders(),
        durationMs: Date.now() - started,
        fetchedAt: new Date(),
      };
    } finally {
      await context.close();
    }
  }
}
