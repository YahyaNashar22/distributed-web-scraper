import { Worker } from "bullmq";

interface TestJobData {
  message: string;
}

const worker = new Worker<TestJobData>(
  "test-jobs",
  async (job) => {
    console.log(`Processing job ${job.id}: ${job.data.message}`);

    await new Promise((resolve) => setTimeout(resolve, 1000));

    console.log(`Completed job ${job.id}`);

    return {
      processedAt: new Date().toISOString(),
    };
  },
  {
    connection: {
      host: process.env.REDIS_HOST ?? "localhost",
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
    },
    concurrency: 1,
  },
);

worker.on("completed", (job) => {
  console.log(`Job ${job.id} succeeded`);
});

worker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

async function shutdown(): Promise<void> {
  console.log("Shutting down worker...");
  await worker.close();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
