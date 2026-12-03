export interface IRateLimiter {
  acquire(
    hostname: string,
    requestsPerSecond: number,
    signal?: AbortSignal,
  ): Promise<void>;
}
