import { ApplicationError } from "../errors/ApplicationError.js";
import { FetchError } from "../errors/FetchError.js";
import type { ISite } from "../models/ISite.js";
import type { ICrawlTaskRepository } from "../ports/ICrawlTaskRepository.js";
import type { IPageFetcher } from "../ports/IPageFetcher.js";
import type { IPageParser } from "../ports/IPageParser.js";

export interface PageServices {
  fetcher: IPageFetcher;
  parser: IPageParser;
}

export class ProcessCrawlTaskUseCase {
  constructor(
    private readonly _tasks: ICrawlTaskRepository,
    private readonly _services: (site: ISite) => PageServices,
  ) {}

  async execute(taskId: string): Promise<void> {
    const context = await this._tasks.begin(taskId);
    if (!context) return;
    const { fetcher, parser } = this._services(context.site);
    let result;
    try {
      result = await fetcher.fetch({
        url: context.task.normalizedUrl,
        ...(context.crawl.mode === "incremental" && context.etag
          ? { etag: context.etag }
          : {}),
        ...(context.crawl.mode === "incremental" && context.lastModified
          ? { lastModified: context.lastModified }
          : {}),
      });
    } catch (error) {
      if (error instanceof ApplicationError && error.code === "FORBIDDEN") {
        await this._tasks.skip(context, error.message);
        return;
      }
      throw error;
    }
    await this._tasks.recordFetch(context, result);
    if ([304, 404, 410].includes(result.statusCode)) {
      await this._tasks.complete(context, result, null);
      return;
    }
    if (result.statusCode === 429 || result.statusCode >= 500) {
      const retryAfter = result.headers["retry-after"];
      const seconds = Number(retryAfter);
      const delay = retryAfter
        ? Math.max(
            0,
            Number.isFinite(seconds)
              ? seconds * 1000
              : Date.parse(retryAfter) - Date.now() || 0,
          )
        : 0;
      throw new FetchError(`HTTP ${result.statusCode}`, delay);
    }
    if (result.statusCode >= 400)
      throw new ApplicationError(
        "VALIDATION_ERROR",
        `HTTP ${result.statusCode}`,
      );
    if (!result.html) {
      await this._tasks.skip(context, "Response is not HTML");
      return;
    }
    let document;
    try {
      document = parser.parse(result.html, result.url);
    } catch (error) {
      throw new ApplicationError(
        "VALIDATION_ERROR",
        `Document rejected: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    await this._tasks.complete(context, result, document);
  }
}
