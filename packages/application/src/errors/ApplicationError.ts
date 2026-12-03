export type ApplicationErrorCode =
  "NOT_FOUND" | "CONFLICT" | "VALIDATION_ERROR" | "FORBIDDEN" | "UNAVAILABLE";

export class ApplicationError extends Error {
  constructor(
    public readonly code: ApplicationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ApplicationError";
  }
}
