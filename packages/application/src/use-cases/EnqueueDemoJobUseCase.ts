import type { DemoJobData, IJobQueue } from "../ports/IJobQueue.js";

export class EnqueueJobUseCase {
  constructor(private readonly _jobQueue: IJobQueue<DemoJobData>) {}

  public async execute(message: string): Promise<string> {
    const trimmed = message.trim();

    if (trimmed.length === 0 || trimmed.length > 500) {
      throw new Error("Invalid demo message");
    }

    return this._jobQueue.enqueue({
      message: trimmed,
    });
  }
}
