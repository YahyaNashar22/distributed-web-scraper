export class FetchError extends Error {
  constructor(
    message: string,
    public readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = "FetchError";
  }
}
