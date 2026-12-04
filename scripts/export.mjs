import { mkdir, writeFile } from "node:fs/promises";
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
await mkdir(new URL("../artifacts/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../artifacts/documents.json", import.meta.url),
  JSON.stringify({ exportedAt: new Date().toISOString(), documents }, null, 2),
);
console.log(
  `Exported ${documents.length} documents with version history to artifacts/documents.json`,
);
