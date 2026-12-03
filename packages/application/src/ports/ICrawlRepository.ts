import type { ICrawl, IStartCrawlInput } from "../models/ICrawl.js";

export interface ICrawlRepository {
  create(input: IStartCrawlInput): Promise<ICrawl>;
  findById(id: string): Promise<ICrawl | null>;
}
