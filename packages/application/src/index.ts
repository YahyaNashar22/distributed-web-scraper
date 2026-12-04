export type { IJobQueue, DemoJobData } from "./ports/IJobQueue.js";
export { EnqueueJobUseCase } from "./use-cases/EnqueueDemoJobUseCase.js";
export { SCRAPE_JOB_NAME } from "./constants/jobs.js";
export type {
  IPageFetcher,
  IFetchInput,
  IFetchResult,
} from "./ports/IPageFetcher.js";
export type { IPageParser } from "./ports/IPageParser.js";
export type { IRateLimiter } from "./ports/IRateLimiter.js";
export type { IRobotsPolicy } from "./ports/IRobotsPolicy.js";
export type { IUrlPolicy } from "./ports/IUrlPolicy.js";
export type { ICrawlRepository } from "./ports/ICrawlRepository.js";

export * from "./schemas/DocumentSchema.js";
export { normalizeUrl } from "./utils/normalizeUrl.js";

export type {
  CrawlMode,
  CrawlStatus,
  ICrawl,
  IStartCrawlInput,
} from "./models/ICrawl.js";

export {
  ApplicationError,
  type ApplicationErrorCode,
} from "./errors/ApplicationError.js";

export { calculateContentHash } from "./utils/contentHash.js";
export {
  StartCrawlUseCase,
  StartCrawlSchema,
} from "./use-cases/StartCrawlUseCase.js";
export type { ISite, FetchStrategy } from "./models/ISite.js";
export type { ICrawlTask, CrawlTaskStatus } from "./models/ICrawlTask.js";
export interface CrawlJobData {
  taskId: string;
}
export const CRAWL_QUEUE_NAME = "crawl-tasks";
export { FetchError } from "./errors/FetchError.js";
export type {
  ICrawlTaskRepository,
  CrawlTaskContext,
} from "./ports/ICrawlTaskRepository.js";
export {
  ProcessCrawlTaskUseCase,
  type PageServices,
} from "./use-cases/ProcessCrawlTaskUseCase.js";
