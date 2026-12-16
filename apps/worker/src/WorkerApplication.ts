import {
  Worker,
  Queue,
  UnrecoverableError,
  type ConnectionOptions,
} from "bullmq";
import { setTimeout } from "node:timers/promises";
import { hostname } from "node:os";
import {
  ApplicationError,
  CRAWL_QUEUE_NAME,
  type CrawlJobData,
  type ICrawlTaskRepository,
  type ProcessCrawlTaskUseCase,
} from "@scraper/application";
import type { OutboxDispatcher } from "@scraper/infrastructure";
import { logJob } from "./logJob.js";

export class WorkerApplication {
  private _worker: Worker<CrawlJobData> | undefined;
  private _loop: Promise<void> | undefined;
  private _stopping = false;

  constructor(
    private readonly _process: ProcessCrawlTaskUseCase,
    private readonly _tasks: ICrawlTaskRepository,
    private readonly _outbox: OutboxDispatcher,
    private readonly _queue: Queue<CrawlJobData>,
    private readonly _connection: ConnectionOptions,
    private readonly _concurrency = 2,
  ) {}

  async start(): Promise<void> {
    if (this._worker) throw new Error("Worker already started");
    const worker = new Worker<CrawlJobData>(
      CRAWL_QUEUE_NAME,
      async (job) => {
        const started = Date.now();
        const details = {
          taskId: job.data.taskId,
          deliveryId: job.id,
          attempt: job.attemptsMade + 1,
        };
        logJob("crawl", "started", details);
        try {
          const result = await this._process.execute(job.data.taskId);
          logJob("crawl", result?.outcome ?? "ignored", {
            ...details,
            ...result,
            durationMs: Date.now() - started,
          });
        } catch (error) {
          const permanent =
            error instanceof ApplicationError && error.code !== "UNAVAILABLE";
          await this._tasks.fail(
            job.data.taskId,
            error instanceof Error ? error.message : String(error),
            permanent || job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
            job.id,
          );
          logJob(
            "crawl",
            permanent || job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
              ? "failed"
              : "retrying",
            {
              ...details,
              error: error instanceof Error ? error.message : String(error),
              durationMs: Date.now() - started,
            },
          );
          if (permanent) throw new UnrecoverableError(error.message);
          throw error;
        }
      },
      {
        connection: this._connection,
        concurrency: this._concurrency,
        autorun: false,
        maxStalledCount: 2,
        name: hostname(),
        settings: {
          backoffStrategy: (attempt, _type, error) => {
            const retryAfter =
              error && "retryAfterMs" in error ? Number(error.retryAfterMs) : 0;
            return Math.max(
              retryAfter || 0,
              1000 * 2 ** (attempt - 1) * (1 + Math.random() * 0.5),
            );
          },
        },
      },
    );
    worker.on("error", (error) => console.error("Worker error:", error));
    worker.on("failed", (job, error) =>
      console.error("Task failed:", job?.data.taskId, error.message),
    );
    this._worker = worker;
    try {
      await worker.waitUntilReady();
      logJob("crawl", "ready", { concurrency: this._concurrency });
      void worker.run().catch((error) => {
        console.error("Worker loop exited:", error);
        process.exitCode = 1;
      });
      this._loop = this.dispatchLoop();
    } catch (error) {
      await worker.close(true);
      this._worker = undefined;
      throw error;
    }
  }

  private async dispatchLoop() {
    let lastReconciled = 0;
    while (!this._stopping) {
      try {
        await this._outbox.dispatchBatch();
        if (Date.now() - lastReconciled < 10000) {
          await setTimeout(500);
          continue;
        }
        lastReconciled = Date.now();
        // Repair terminal failures even if a worker died before persisting its DLQ row.
        for (let start = 0; ; start += 100) {
          const jobs = await this._queue.getFailed(start, start + 99);
          for (const job of jobs)
            await this._tasks.fail(
              job.data.taskId,
              job.failedReason,
              true,
              job.id,
            );
          if (jobs.length < 100) break;
        }
      } catch (error) {
        console.error("Queue maintenance failed:", error);
      }
      await setTimeout(500);
    }
  }

  async stop(): Promise<void> {
    logJob("crawl", "stopping", {});
    this._stopping = true;
    await this._loop;
    await this._worker?.close();
    this._worker = undefined;
  }
}
