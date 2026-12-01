import type { Request, Response } from "express";

import type { EnqueueJobUseCase } from "@scraper/application";

export class DemoJobController {
  constructor(private readonly _enqueueDemoJob: EnqueueJobUseCase) {}

  public async enqueue(req: Request, res: Response): Promise<void> {
    if (process.env.NODE_ENV !== "development") {
      res.sendStatus(404);
      return;
    }

    try {
      const jobId = await this._enqueueDemoJob.execute(
        "I am busy working my job!",
      );

      res.status(202).json({ jobId, status: "queued" });
    } catch (error) {
      console.error("Failed to enqueue job:", error);

      res.status(503).json({ error: "Unable to enqueue job" });
    }
  }
}
