import express from "express";
import { testQueue } from "./queue.js";

const app = express();

app.use(express.json({ limit: "16kb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// TODO: remove this
app.post("/internal/test-jobs", async (req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.sendStatus(404);
    return;
  }

  try {
    const job = await testQueue.add("test-job", {
      message: "Hello from express!",
    });

    res.status(202).json({
      jobId: job.id,
      status: "queued",
    });
  } catch (error) {
    console.error("Failed to enqueue job:", error);
    res.status(503).json({
      error: "Queue temporarily unavailable",
    });
  }
});

const server = app.listen(3000, () => {
  console.log("API listening on port 3000");
});

async function shutdown(): Promise<void> {
  server.close(async () => {
    await testQueue.close();
    process.exit(0);
  });
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
