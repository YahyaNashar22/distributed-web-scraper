import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { Pool } from "pg";
import { api, login } from "./client.mjs";

await login();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const fixture = process.env.FIXTURE_URL ?? "http://localhost:8081";
const profile = JSON.parse(
  await readFile(
    new URL("../config/fixture-sites.json", import.meta.url),
    "utf8",
  ),
)[0];
let site = (await api("/sites")).find(
  (site) => site.hostname === "fixture-static",
);
site ??= await api("/sites", profile);
let pageId;
const snapshots = [];
async function until(check, description) {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await setTimeout(250);
  }
  throw Error(`Timed out: ${description}`);
}
try {
  for (const revision of [1, 2]) {
    const response = await fetch(`${fixture}/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, delayMs: 0, failures: {}, gone: [] }),
    });
    assert.ok(response.ok);
    const crawl = await api("/crawls", {
      siteId: site.id,
      mode: "full",
      maxPages: 1,
      maxDepth: 0,
    });
    await until(async () => {
      const state = await api(`/crawls/${crawl.id}`);
      if (state.status === "failed") throw Error(JSON.stringify(state));
      return state.status === "completed";
    }, "fixture crawl");
    const document = (await api(`/documents?siteId=${site.id}&limit=100`)).find(
      (document) => document.url === profile.seedUrl,
    );
    assert.ok(document);
    pageId = document.id;
    if (revision === 1)
      await api("/rag/index", {
        pageIds: [pageId],
        limit: 1,
        profile: "balanced",
        graph: false,
      });
    await until(async () => {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS total,count(c.embedding_model)::int AS embedded,
         NOT EXISTS(SELECT 1 FROM rag_jobs WHERE payload->>'kind'='index' AND payload->>'pageId'=$1::text AND status IN ('pending','processing')) AS settled
         FROM rag_chunks c JOIN document_versions v ON v.id=c.version_id WHERE v.page_id=$1::uuid AND v.version=$2 AND c.profile='balanced'`,
        [pageId, document.version],
      );
      return (
        rows[0].settled &&
        rows[0].total > 0 &&
        rows[0].embedded === rows[0].total
      );
    }, "current fixture embeddings");
    const job = await api("/ask", {
      question:
        "What revision is printed in the Static champion fixtures archive?",
      mode: "rag",
      profile: "balanced",
      siteId: site.id,
    });
    const answer = await until(async () => {
      const state = await api(job.statusUrl);
      if (state.status === "failed") throw Error(state.error);
      return state.status === "completed" ? state.result : null;
    }, "cited fixture answer");
    assert.equal(answer.refused, false);
    assert.match(answer.answer, new RegExp(`\\b${revision}\\b`));
    assert.ok(
      answer.citations.length &&
        answer.citations.every(
          (citation) =>
            citation.pageId === pageId && citation.version === document.version,
        ),
    );
    snapshots.push({ revision, documentVersion: document.version, answer });
    console.log(
      `Fixture revision ${revision}, stored version ${document.version}: ${answer.answer}`,
    );
  }
  assert.ok(snapshots[1].documentVersion > snapshots[0].documentVersion);
  await mkdir("artifacts", { recursive: true });
  await writeFile(
    "artifacts/rag-smoke.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        siteId: site.id,
        pageId,
        snapshots,
      },
      null,
      2,
    ) + "\n",
  );
  // Keep the real-source RAG corpus separate from this controlled demonstration.
  await pool.query(
    "DELETE FROM rag_chunks c USING document_versions v WHERE c.version_id=v.id AND v.page_id=$1 AND c.profile='balanced'",
    [pageId],
  );
  await pool.query(
    "DELETE FROM rag_indexes WHERE page_id=$1 AND profile='balanced'",
    [pageId],
  );
  console.log(
    "Changed-page RAG check passed; synthetic chunks removed, source history retained.",
  );
} finally {
  await pool.end();
}
