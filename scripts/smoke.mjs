import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { api, login, baseUrl } from "./client.mjs";

await login();
const health = await api("/health");
assert.equal(health.status, "ok");
assert.ok(health.activeWorkers > 0);
assert.equal((await fetch(`${baseUrl}/documents`)).status, 401);
const viewer = await api("/auth/login", {
  email: process.env.VIEWER_EMAIL,
  password: process.env.VIEWER_PASSWORD,
});
assert.equal(
  (
    await fetch(`${baseUrl}/crawls`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${viewer.token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    })
  ).status,
  403,
);
const sites = await api("/sites");
async function crawl(site, mode = "full") {
  const started = await api("/crawls", {
    siteId: site.id,
    mode,
    maxPages: 3,
    maxDepth: 2,
  });
  const deadline = Date.now() + 90000;
  for (;;) {
    const status = await api(`/crawls/${started.id}`);
    if (!["pending", "running"].includes(status.status)) {
      assert.equal(status.status, "completed", JSON.stringify(status));
      assert.equal(status.total, 3);
      return;
    }
    if (Date.now() > deadline) throw new Error("Smoke crawl timed out");
    await setTimeout(250);
  }
}
for (const hostname of [
  "fixture-static",
  "fixture-browser",
  "fixture-paginated",
]) {
  const site = sites.find((site) => site.hostname === hostname);
  assert.ok(site, `Missing ${hostname}`);
  await crawl(site);
  const before = new Map(
    (await api(`/documents?siteId=${site.id}&limit=100`)).map((document) => [
      document.id,
      document.version,
    ]),
  );
  await crawl(site, "incremental");
  for (const document of await api(`/documents?siteId=${site.id}&limit=100`))
    assert.equal(
      document.version,
      before.get(document.id),
      "Unchanged incremental crawl created a version",
    );
}
const documents = await api("/documents?limit=100");
assert.ok(documents.length >= 9);
assert.ok((await api("/search?q=synthetic")).length > 0);
for (const document of documents) {
  const detail = await api(`/documents/${document.id}`);
  assert.ok(detail.blocks.length);
  assert.ok((await api(`/documents/${document.id}/versions`)).length >= 1);
  assert.ok(await api(`/pages/${document.id}/raw`));
}
console.log(
  "Container smoke checks passed: auth, roles, all fetch strategies, incremental deduplication, raw storage, search and versions.",
);
