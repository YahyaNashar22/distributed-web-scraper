import type { Job } from "bullmq";
import type { DemoJobData } from "@scraper/application";

export class DemoJobHandler {
  public async handle(job: Job<DemoJobData>): Promise<void> {
    console.log(`Processing job ${job.id}: ${job.data.message}`);

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1000);
    });

    console.log(`Finished processing job ${job.id}`);
  }
}
