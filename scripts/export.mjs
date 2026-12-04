import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { api, login } from "./client.mjs";

await login();
const documents = [];
for (let offset = 0; ; offset += 100) {
  const batch = await api(`/documents?limit=100&offset=${offset}`);
  for (const item of batch) {
    const versions = await api(`/documents/${item.id}/versions`);
    documents.push({
      ...(await api(`/documents/${item.id}`)),
      versions: await Promise.all(
        versions.map((version) =>
          api(`/documents/${item.id}?version=${version.version}`),
        ),
      ),
    });
  }
  if (batch.length < 100) break;
}
const output = resolve(process.env.EXPORT_FILE ?? "artifacts/documents.json");
await mkdir(dirname(output), { recursive: true });
await writeFile(
  output,
  JSON.stringify({ exportedAt: new Date().toISOString(), documents }, null, 2),
);
console.log(
  `Exported ${documents.length} documents with version history to ${output}`,
);
