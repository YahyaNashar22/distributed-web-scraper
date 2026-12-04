import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { api, login } from "./client.mjs";

await login();
const submission = process.argv.includes("--submission");
const profiles = submission
  ? JSON.parse(
      await readFile(
        new URL("../config/submission-sites.json", import.meta.url),
        "utf8",
      ),
    )
  : [];
const selected = new Map(
  profiles.map((site) => [
    new URL(site.seedUrl).hostname,
    {
      seed: new URL(site.seedUrl),
      excludeSeed: site.provenance.role !== "static",
      count: 0,
    },
  ]),
);
const documents = [];
for (let offset = 0; ; offset += 100) {
  const batch = await api(`/documents?limit=100&offset=${offset}`);
  for (const item of batch) {
    const url = new URL(item.url);
    const source = selected.get(url.hostname);
    if (
      submission &&
      (!source ||
        source.count >= 100 ||
        (source.excludeSeed && url.pathname === source.seed.pathname) ||
        item.removedAt)
    )
      continue;
    const document = await api(`/documents/${item.id}`);
    if (
      submission &&
      !Object.values(document.extractedFields).some((value) =>
        String(value).trim(),
      )
    )
      continue;
    const versions = await api(`/documents/${item.id}/versions`);
    documents.push({
      ...document,
      versions: await Promise.all(
        versions.map((version) =>
          api(`/documents/${item.id}?version=${version.version}`),
        ),
      ),
    });
    if (source) source.count++;
  }
  if (
    batch.length < 100 ||
    (submission &&
      [...selected.values()].every((source) => source.count >= 100))
  )
    break;
}
const output = resolve(
  process.env.EXPORT_FILE ??
    (submission
      ? "artifacts/submission/documents.json"
      : "artifacts/documents.json"),
);
await mkdir(dirname(output), { recursive: true });
await writeFile(
  output,
  JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      ...(submission
        ? {
            purpose:
              "Noncommercial educational submission. Source content rights are separate from the repository code license.",
            changes:
              "HTML cleaned into structured blocks and selector fields; scripts, navigation, advertisements and media omitted. Source titles, URLs and retained versions preserved.",
            sources: profiles.map(({ name, seedUrl, provenance }) => ({
              name,
              seedUrl,
              ...provenance,
            })),
          }
        : {}),
      documents,
    },
    null,
    2,
  ),
);
console.log(
  `Exported ${documents.length} documents with version history to ${output}`,
);
if (submission && [...selected.values()].some((source) => source.count < 100)) {
  console.error(
    "Submission sample is incomplete; run scripts/check-submission.mjs for source counts.",
  );
  process.exitCode = 1;
}
