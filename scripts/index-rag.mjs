import { readFile } from "node:fs/promises";
import { api, login } from "./client.mjs";

const value = (name, fallback) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.split("=")
    .slice(1)
    .join("=") ?? fallback;
const sample = process.argv.includes("--sample");
const profile = value("profile", "balanced");
const limit = Number(value("limit", sample ? "300" : "50"));
let pageIds;
if (sample) {
  const data = JSON.parse(
    await readFile(
      value("file", "artifacts/submission/documents.json"),
      "utf8",
    ),
  );
  pageIds = data.documents.map((document) => document.id);
}
await login();
console.log(
  await api("/rag/index", {
    profile,
    limit,
    graph: !process.argv.includes("--no-graph"),
    missingOnly: process.argv.includes("--missing"),
    ...(pageIds ? { pageIds } : {}),
    ...(value("site") ? { siteId: value("site") } : {}),
  }),
);
console.log(
  "Watch Ask > Indexing and model usage, or GET /rag/status. Registration queues work; it does not wait for completion.",
);
