import { readFile } from "node:fs/promises";
import { api, login } from "./client.mjs";

await login();
const fixtures = JSON.parse(
  await readFile(
    new URL("../config/fixture-sites.json", import.meta.url),
    "utf8",
  ),
);
const existing = await api("/sites");
for (const fixture of fixtures) {
  if (
    existing.some((site) => site.hostname === new URL(fixture.seedUrl).hostname)
  )
    continue;
  const site = await api("/sites", fixture);
  console.log(`Added ${site.name}`);
}
