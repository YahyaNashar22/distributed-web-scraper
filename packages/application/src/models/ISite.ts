export type FetchStrategy = "http" | "browser";

export interface ISite {
  id: string;
  name: string;
  hostname: string;
  seedUrl: string;
  fetchStrategy: FetchStrategy;
  requestsPerSecond: number;
  enabled: boolean;
}
