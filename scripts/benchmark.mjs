import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { api, login } from "./client.mjs";

await login();
const site = (await api("/sites")).find(
  (site) => site.hostname === "fixture-paginated",
);
if (!site)
  throw new Error(
    "Start the demo profile and run scripts/seed-fixtures.mjs first",
  );
if (
  (await api("/crawls?limit=100")).some((crawl) =>
    ["pending", "running"].includes(crawl.status),
  )
)
  throw new Error("Wait for existing crawls before benchmarking");
async function crawlCollection() {
  const start = performance.now();
  const crawl = await api("/crawls", {
    siteId: site.id,
    mode: "full",
    maxPages: 601,
    maxDepth: 3,
  });
  let progress;
  do {
    await setTimeout(250);
    progress = await api(`/crawls/${crawl.id}`);
    if (performance.now() - start > 600000)
      throw new Error("Benchmark exceeded ten minutes");
  } while (["pending", "running"].includes(progress.status));
  if (progress.status !== "completed" || progress.completed !== 601)
    throw new Error(`Benchmark incomplete: ${JSON.stringify(progress)}`);
  return {
    progress,
    seconds: (performance.now() - start) / 1000,
    crawlId: crawl.id,
  };
}
// Hold version-write work constant: every timed run re-fetches an existing collection.
const existing = await api(`/documents?siteId=${site.id}&limit=1`);
if ((existing[0]?.total ?? 0) < 601) {
  console.log("Warming the collection before timing...");
  await crawlCollection();
}
const results = [];
for (const workers of [1, 2, 4]) {
  const args = [
    "compose",
    ...(process.env.ENV_FILE ? ["--env-file", process.env.ENV_FILE] : []),
    "up",
    "-d",
    "--no-deps",
    "--scale",
    `worker=${workers}`,
    "worker",
  ];
  await new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      stdio: "inherit",
      cwd: new URL("..", import.meta.url),
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Scaling failed: ${code}`)),
    );
  });
  const { progress, seconds, crawlId } = await crawlCollection();
  results.push({
    workers,
    pages: progress.completed,
    seconds: Number(seconds.toFixed(2)),
    pagesPerMinute: Number(((progress.completed / seconds) * 60).toFixed(2)),
    crawlId,
  });
  console.log(results.at(-1));
}
await mkdir(new URL("../artifacts/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/benchmark.json", import.meta.url),
  JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      dataset:
        "601 existing synthetic pages; full HTTP re-fetch; unchanged versions",
      results,
    },
    null,
    2,
  ),
);
await writeFile(
  new URL("../artifacts/benchmark.csv", import.meta.url),
  "workers,pages,seconds,pages_per_minute\n" +
    results
      .map((r) => `${r.workers},${r.pages},${r.seconds},${r.pagesPerMinute}`)
      .join("\n") +
    "\n",
);
