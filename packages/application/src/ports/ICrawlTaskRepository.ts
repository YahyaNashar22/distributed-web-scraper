import type { ICrawl } from "../models/ICrawl.js";
import type { ICrawlTask } from "../models/ICrawlTask.js";
import type { ISite } from "../models/ISite.js";
import type { ExtractedDocument } from "../schemas/DocumentSchema.js";
import type { IFetchResult } from "./IPageFetcher.js";

export interface CrawlTaskContext {
  task: ICrawlTask;
  crawl: ICrawl;
  site: ISite;
  etag: string | null;
  lastModified: string | null;
}

export interface ICrawlTaskRepository {
  begin(taskId: string): Promise<CrawlTaskContext | null>;
  recordFetch(context: CrawlTaskContext, result: IFetchResult): Promise<void>;
  complete(
    context: CrawlTaskContext,
    result: IFetchResult,
    document: ExtractedDocument | null,
  ): Promise<void>;
  skip(context: CrawlTaskContext, reason: string): Promise<void>;
  fail(
    taskId: string,
    reason: string,
    terminal: boolean,
    deliveryId?: string,
  ): Promise<void>;
}
