import { Queue } from "bullmq";
const queue = new Queue("crawl-tasks", {
  connection: {
    host: process.env.REDIS_HOST ?? "localhost",
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: 1,
  },
});
try {
  console.log((await queue.getActive())[0]?.processedBy ?? "");
} finally {
  await queue.close();
}
