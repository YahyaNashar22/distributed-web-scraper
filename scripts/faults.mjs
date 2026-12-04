import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { api, login } from "./client.mjs";

await login();
const site = (await api("/sites")).find(
  (site) => site.hostname === (process.env.TEST_SITE_HOST ?? "fixture-static"),
);
if (!site) throw new Error("Seed the local fixture sources first");
const fixture = process.env.FIXTURE_URL ?? "http://localhost:8081";
const results = [];
async function control(input) {
  const response = await fetch(`${fixture}/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Fixture control failed");
}
async function wait(id, expected = "completed") {
  const deadline = Date.now() + 150000;
  for (;;) {
    const crawl = await api(`/crawls/${id}`);
    if (!["pending", "running"].includes(crawl.status)) {
      assert.equal(crawl.status, expected, JSON.stringify(crawl));
      return crawl;
    }
    if (Date.now() > deadline)
      throw new Error("Failure demonstration timed out");
    await setTimeout(250);
  }
}
async function start(mode = "full") {
  return api("/crawls", { siteId: site.id, mode, maxPages: 1, maxDepth: 0 });
}
async function scenario(name, action) {
  const start = performance.now();
  await action();
  const result = {
    name,
    passed: true,
    seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
  };
  results.push(result);
  console.log(result);
}
await scenario("429 honors Retry-After", async () => {
  await control({
    revision: 1,
    delayMs: 10,
    failures: { "/static/": { status: 429, times: 1, retryAfter: 2 } },
  });
  const began = performance.now();
  await wait((await start()).id);
  assert.ok(performance.now() - began >= 2000);
});
await scenario("network timeout retries then succeeds", async () => {
  await control({
    failures: { "/static/": { status: 503, times: 1, delayMs: 16000 } },
  });
  await wait((await start()).id);
});
await scenario(
  "permanent failure enters DLQ and admin retry recovers",
  async () => {
    await control({ failures: { "/static/": { status: 503 } } });
    const crawl = await start();
    await wait(crawl.id, "failed");
    const letter = (await api("/dlq?limit=100")).find(
      (letter) => letter.url === site.seedUrl,
    );
    assert.ok(letter);
    assert.ok(letter.attempts >= 3);
    await control({ failures: {} });
    await api(`/dlq/${letter.id}/retry`, {});
    await wait(crawl.id);
    assert.equal(
      (await api("/dlq?limit=100")).some((item) => item.id === letter.id),
      false,
    );
  },
);

// This optional host-only check targets only the active worker in this Compose project.
if (process.argv.includes("--crash"))
  await scenario(
    "killed worker recovers without duplicate versions",
    async () => {
      async function docker(args, capture = false) {
        return new Promise((resolve, reject) => {
          const child = spawn("docker", args, {
            cwd: new URL("..", import.meta.url),
            stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
          });
          let output = "";
          child.stdout?.on("data", (chunk) => {
            output += chunk;
          });
          child.on("error", reject);
          child.on("exit", (code) =>
            code === 0
              ? resolve(output.trim())
              : reject(new Error(`Docker exited ${code}`)),
          );
        });
      }
      const compose = [
        "compose",
        ...(process.env.ENV_FILE ? ["--env-file", process.env.ENV_FILE] : []),
      ];
      const ids = (await docker([...compose, "ps", "-q", "worker"], true))
        .split(/\s+/)
        .filter(Boolean);
      assert.ok(
        ids.length >= 2,
        "Scale to at least two workers for the crash demonstration",
      );
      await control({ delayMs: 8000, failures: {} });
      const crawl = await start();
      let target;
      for (let attempt = 0; attempt < 20; attempt++) {
        const active = await docker(
          [
            ...compose,
            "exec",
            "-T",
            "api",
            "node",
            "scripts/active-worker.mjs",
          ],
          true,
        );
        target = ids.find((id) => active.length >= 12 && id.startsWith(active));
        if (target) break;
        await setTimeout(200);
      }
      assert.ok(target, "No active worker in this project could be identified");
      await docker(["kill", target]);
      await wait(crawl.id);
    },
  );

await scenario(
  "changed content creates a version and 404 preserves history",
  async () => {
    const first = (await api(`/documents?siteId=${site.id}&limit=100`)).find(
      (document) => document.url === site.seedUrl,
    );
    assert.ok(first);
    const previous = (await api(`/documents/${first.id}/versions`)).length;
    await control({ revision: 2, delayMs: 10, failures: {} });
    await wait((await start("incremental")).id);
    assert.equal(
      (await api(`/documents/${first.id}/versions`)).length,
      previous + 1,
    );
    await control({ gone: ["/static/"] });
    await wait((await start("incremental")).id);
    assert.ok((await api(`/documents/${first.id}`)).removedAt);
    assert.equal(
      (await api(`/documents/${first.id}/versions`)).length,
      previous + 1,
    );
  },
);
await control({ revision: 1, delayMs: 80, failures: {}, gone: [] });
await mkdir(new URL("../artifacts/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/faults.json", import.meta.url),
  JSON.stringify({ measuredAt: new Date().toISOString(), results }, null, 2),
);
