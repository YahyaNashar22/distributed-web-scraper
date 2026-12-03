export interface IFetchInput {
  url: string;
  etag?: string;
  lastModified?: string;
}

export interface IFetchResult {
  url: string;
  statusCode: number;
  html: string | null;
  headers: Record<string, string>;
  durationMs: number;
  fetchedAt: Date;
}

export interface IPageFetcher {
  fetch(input: IFetchInput): Promise<IFetchResult>;
}
