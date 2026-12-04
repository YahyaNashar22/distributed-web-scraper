export type FetchStrategy = "http" | "browser";

export interface ISite {
  id: string;
  name: string;
  hostname: string;
  seedUrl: string;
  fetchStrategy: FetchStrategy;
  requestsPerSecond: number;
  enabled: boolean;
  contentSelector: string;
  fieldSelectors: Record<string, string>;
  linkPattern: string | null;
  readySelector: string;
  resourceHosts: string[];
}
