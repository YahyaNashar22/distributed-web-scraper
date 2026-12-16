import {
  Worker,
  Queue,
  UnrecoverableError,
  type ConnectionOptions,
} from "bullmq";
import { hostname } from "node:os";
import { setTimeout } from "node:timers/promises";
import { logJob } from "./logJob.js";
import {
  AI_QUEUE_NAME,
  ApplicationError,
  type AiJobData,
  type ProcessAiJob,
} from "@scraper/application";
import type {
  PostgresRagJobs,
  OutboxDispatcher,
} from "@scraper/infrastructure";

export class AiWorkerApplication {
  private _worker: Worker<AiJobData> | undefined;
  private _loop: Promise<void> | undefined;
  private _stopping = false;
  constructor(
    private readonly _process: ProcessAiJob,
    private readonly _jobs: PostgresRagJobs,
    private readonly _outbox: OutboxDispatcher<AiJobData>,
    private readonly _queue: Queue<AiJobData>,
    private readonly _connection: ConnectionOptions,
  ) {}

  async start() {
    this._worker = new Worker<AiJobData>(
      AI_QUEUE_NAME,
      async (job) => {
        const started = Date.now();
        const details = {
          taskId: job.data.taskId,
          deliveryId: job.id,
          attempt: job.attemptsMade + 1,
        };
        logJob("ai", "started", details);
        try {
          await this._process.execute(job.data.taskId);
          logJob("ai", "finished", {
            ...details,
            durationMs: Date.now() - started,
          });
        } catch (error) {
          const permanent =
            error instanceof ApplicationError && error.code !== "UNAVAILABLE";
          await this._jobs.fail(
            job.data.taskId,
            error instanceof Error ? error.message : String(error),
            permanent || job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
            job.id,
          );
          logJob(
            "ai",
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
        concurrency: 1,
        name: `${hostname()}-rag`,
        maxStalledCount: 2,
        settings: {
          backoffStrategy: (attempt) =>
            1000 * 2 ** (attempt - 1) * (1 + Math.random() * 0.5),
        },
      },
    );
    this._worker.on("error", (error) =>
      console.error("AI worker error:", error),
    );
    this._worker.on("failed", (job, error) =>
      console.error("AI job failed:", job?.data.taskId, error.message),
    );
    await this._worker.waitUntilReady();
    logJob("ai", "ready", { concurrency: 1 });
    let cursor: string | null = null;
    let recovered = 0;
    for (;;) {
      const pending = await this._jobs.unfinishedDeliveries(cursor);
      for (const job of pending) {
        if (
          !(await this._queue.getJob(job.deliveryId)) &&
          (await this._jobs.redeliver(job.id, job.deliveryId))
        )
          recovered++;
      }
      if (pending.length < 250) break;
      cursor = pending.at(-1)!.id;
    }
    if (recovered)
      console.log(`Recovered ${recovered} missing AI queue deliveries`);
    this._loop = this.dispatchLoop();
  }
  private async dispatchLoop() {
    let reconciled = 0;
    while (!this._stopping) {
      try {
        await this._outbox.dispatchBatch();
        if (Date.now() - reconciled > 10000) {
          reconciled = Date.now();
          for (let start = 0; ; start += 100) {
            const jobs = await this._queue.getFailed(start, start + 99);
            for (const job of jobs)
              await this._jobs.fail(
                job.data.taskId,
                job.failedReason,
                true,
                job.id,
              );
            if (jobs.length < 100) break;
          }
        }
      } catch (error) {
        console.error("AI queue maintenance failed:", error);
      }
      await setTimeout(500);
    }
  }
  async stop() {
    this._stopping = true;
    await this._loop;
    await this._worker?.close();
  }
}
