export interface IRobotsPolicy {
  isAllowed(url: string): Promise<boolean>;
}
