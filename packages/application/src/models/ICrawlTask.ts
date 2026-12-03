export type CrawlTaskStatus =
  "pending" | "queued" | "processing" | "completed" | "failed" | "skipped";

export interface ICrawlTask {
  id: string;
  crawlId: string;
  normalizedUrl: string;
  depth: number;
  status: CrawlTaskStatus;
  attempts: number;
}
