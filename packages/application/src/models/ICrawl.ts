export type CrawlMode = "full" | "incremental";

export type CrawlStatus =
  "pending" | "running" | "completed" | "failed" | "cancelled";

export interface ICrawl {
  id: string;
  siteId: string;
  mode: CrawlMode;
  status: CrawlStatus;
  maxPages: number;
  maxDepth: number;
  createdAt: Date;
}

export interface IStartCrawlInput {
  siteId: string;
  mode: CrawlMode;
  maxPages: number;
  maxDepth: number;
}
