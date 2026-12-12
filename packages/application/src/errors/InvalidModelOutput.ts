import { ApplicationError } from "./ApplicationError.js";

export class InvalidModelOutput extends ApplicationError {
  constructor(
    message: string,
    public readonly output?: unknown,
  ) {
    super("VALIDATION_ERROR", message);
    this.name = "InvalidModelOutput";
  }
}
