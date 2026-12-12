import { Queue, type ConnectionOptions } from "bullmq";

import { IJobQueue } from "@scraper/application";

export class BullMQJobQueue<TData> implements IJobQueue<TData> {
  private readonly _queue: Queue<unknown, unknown, string>;

  constructor(
    queueName: string,
    private readonly jobName: string,
    connection: ConnectionOptions,
    private readonly _options: (data: TData) => {
      priority?: number;
    } = () => ({}),
  ) {
    this._queue = new Queue<unknown, unknown, string>(queueName, {
      connection,

      defaultJobOptions: {
        attempts: 3,

        backoff: {
          type: "crawl-retry",
          delay: 1000,
        },

        removeOnComplete: 100,
        removeOnFail: false,
      },
    });

    this._queue.on("error", (error) => {
      console.error("Queue error:", error);
    });
  }

  public async checkConnection(): Promise<void> {
    await this._queue.waitUntilReady();
  }

  public async enqueue(data: TData, jobId?: string): Promise<string> {
    const job = await this._queue.add(this.jobName, data, {
      ...this._options(data),
      ...(jobId ? { jobId } : {}),
    });

    if (!job.id) {
      throw new Error("Job was created without id");
    }

    return job.id;
  }

  public async close(): Promise<void> {
    await this._queue.close();
  }
}
