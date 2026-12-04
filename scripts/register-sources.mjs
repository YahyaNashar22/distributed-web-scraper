import { readFile } from "node:fs/promises";
import { api, login } from "./client.mjs";

// Registration never starts a crawl or overwrites an existing source profile.
await login();
const profiles = JSON.parse(
  await readFile(
    new URL("../config/submission-sites.json", import.meta.url),
    "utf8",
  ),
);
const existing = await api("/sites");
for (const profile of profiles) {
  if (
    existing.some((site) => site.hostname === new URL(profile.seedUrl).hostname)
  ) {
    console.log(`Already registered: ${profile.name}`);
    continue;
  }
  const configuration = { ...profile };
  delete configuration.provenance;
  const site = await api("/sites", configuration);
  console.log(`Registered ${site.name}`);
}
