import { readFile } from "node:fs/promises";
import { DocumentSchema } from "@scraper/application";

// Offline dataset checks only. Permissions and site behavior need separate evidence.
const { documents } = JSON.parse(
  await readFile(process.argv[2] ?? "artifacts/documents.json", "utf8"),
);
const profiles = JSON.parse(
  await readFile(
    new URL("../config/submission-sites.json", import.meta.url),
    "utf8",
  ),
);
const selected = new Set(
  profiles.map((site) => new URL(site.seedUrl).hostname),
);
const sources = new Map(
  [...selected].map((host) => [
    host,
    { documents: 0, history: 0, fields: 0, tables: 0, short: 0 },
  ]),
);
const seen = new Set();
let invalid = 0;
let duplicates = 0;
for (const document of documents) {
  const host = new URL(document.url).hostname;
  if (!selected.has(host)) continue;
  const key = `${document.siteId}:${document.url}`;
  if (seen.has(key)) {
    duplicates++;
    continue;
  }
  seen.add(key);
  const versions = document.versions ?? [];
  if (
    !DocumentSchema.safeParse(document).success ||
    !versions.length ||
    versions.some((version) => !DocumentSchema.safeParse(version).success)
  ) {
    invalid++;
    continue;
  }
  if (document.removedAt) continue;
  const source = sources.get(host);
  source.documents++;
  if (new Set(versions.map((version) => version.version)).size > 1)
    source.history++;
  if (
    Object.values(document.extractedFields).some((value) =>
      String(value).trim(),
    )
  )
    source.fields++;
  if (document.blocks.some((block) => block.type === "table")) source.tables++;
  if (JSON.stringify(document.blocks).length < 250) source.short++;
}
console.table([...sources].map(([host, counts]) => ({ host, ...counts })));
const gaps = [];
for (const [host, source] of sources) {
  if (source.documents < 100)
    gaps.push(`${host}: ${source.documents}/100 current cleaned documents`);
  if (!source.fields) gaps.push(`${host}: no selector-extracted fields`);
}
if (![...sources.values()].some((source) => source.history))
  gaps.push(
    "No selected-source document has retained multiple versions. A local copy may demonstrate versioning separately, as allowed by the assignment.",
  );
if (invalid) gaps.push(`${invalid} invalid document/history records`);
if (duplicates) gaps.push(`${duplicates} duplicate document records`);
if (gaps.length) {
  console.error(`Dataset gaps:\n${gaps.map((gap) => `- ${gap}`).join("\n")}`);
  process.exitCode = 1;
} else {
  console.log(
    "Dataset checks passed. Review source permissions, static/JS/pagination evidence, PDF and CI separately.",
  );
}
