import { Worker, type ConnectionOptions, type Job } from "bullmq";

import type { DemoJobData } from "@scraper/application";

import type { DemoJobHandler } from "./handlers/DemoJobHandler.js";

export class WorkerApplication {
  private _worker: Worker<DemoJobData> | null = null;

  constructor(
    private readonly _handler: DemoJobHandler,
    private readonly _connection: ConnectionOptions,
  ) {}

  public async start(): Promise<void> {
    if (this._worker) {
      throw new Error("Worker already started");
    }

    const worker = new Worker<DemoJobData>(
      "demo-jobs",
      async (job: Job<DemoJobData>) => {
        await this._handler.handle(job);
      },
      {
        connection: this._connection,
        concurrency: 2,
        autorun: false, // By default, BullMQ starts processing when a Worker is constructed.
      },
    );

    worker.on("completed", (job) => {
      console.log(`Job ${job.id} completed`);
    });

    worker.on("failed", (job, error) => {
      console.error(`Job ${job?.id} failed:`, error);
    });

    worker.on("error", (error) => {
      console.error("Worker connection error:", error);
    });

    this._worker = worker;

    try {
      await worker.waitUntilReady();

      void worker.run().catch((error: unknown) => {
        console.error("Worker processing loop exited:", error);
        process.exitCode = 1;
      });

      console.log("BullMQ worker started successfully");
    } catch (error) {
      await worker.close(true);
      this._worker = null;
      throw error;
    }
  }

  public async stop(): Promise<void> {
    if (!this._worker) return;

    const worker = this._worker;

    await worker.close();

    this._worker = null;
  }
}
