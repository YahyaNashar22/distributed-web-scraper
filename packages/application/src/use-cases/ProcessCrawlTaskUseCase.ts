import { ApplicationError } from "../errors/ApplicationError.js";
import { FetchError } from "../errors/FetchError.js";
import { retryAfterMs } from "../utils/retryAfterMs.js";
import type { ISite } from "../models/ISite.js";
import type { ICrawlTaskRepository } from "../ports/ICrawlTaskRepository.js";
import type { IPageFetcher } from "../ports/IPageFetcher.js";
import type { IPageParser } from "../ports/IPageParser.js";

export interface PageServices {
  fetcher: IPageFetcher;
  parser: IPageParser;
}

export interface CrawlTaskResult {
  crawlId: string;
  url: string;
  outcome: "completed" | "skipped";
  httpStatus?: number;
  reason?: string;
}

export class ProcessCrawlTaskUseCase {
  constructor(
    private readonly _tasks: ICrawlTaskRepository,
    private readonly _services: (site: ISite) => PageServices,
  ) {}

  async execute(taskId: string): Promise<CrawlTaskResult | null> {
    const context = await this._tasks.begin(taskId);
    if (!context) return null;
    const details = {
      crawlId: context.crawl.id,
      url: context.task.normalizedUrl,
    };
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
        return { ...details, outcome: "skipped", reason: error.message };
      }
      throw error;
    }
    await this._tasks.recordFetch(context, result);
    if ([304, 404, 410].includes(result.statusCode)) {
      await this._tasks.complete(context, result, null);
      return {
        ...details,
        outcome: "completed",
        httpStatus: result.statusCode,
      };
    }
    if (result.statusCode === 429 || result.statusCode >= 500) {
      throw new FetchError(
        `HTTP ${result.statusCode}`,
        retryAfterMs(result.headers["retry-after"]),
      );
    }
    if (result.statusCode >= 400)
      throw new ApplicationError(
        "VALIDATION_ERROR",
        `HTTP ${result.statusCode}`,
      );
    if (!result.html) {
      await this._tasks.skip(context, "Response is not HTML");
      return { ...details, outcome: "skipped", reason: "Response is not HTML" };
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
    return { ...details, outcome: "completed", httpStatus: result.statusCode };
  }
}
