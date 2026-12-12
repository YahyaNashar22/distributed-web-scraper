import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export async function setup() {
  const target = new URL("../.env", import.meta.url);
  let content;
  try {
    content = await readFile(target, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    content = "";
  }
  const defaults = {
    NODE_ENV: "development",
    POSTGRES_USER: "scraper",
    POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
    POSTGRES_DB: "scraper_db",
    REDIS_HOST: "localhost",
    REDIS_PORT: "6379",
    API_PORT: "3000",
    JWT_SECRET: randomBytes(32).toString("hex"),
    ADMIN_EMAIL: "admin@example.test",
    ADMIN_PASSWORD: randomBytes(18).toString("hex"),
    VIEWER_EMAIL: "viewer@example.test",
    VIEWER_PASSWORD: randomBytes(18).toString("hex"),
    CRAWLER_USER_AGENT:
      "LeagueResearchBot/1.0 (+mailto:replace-with-your-contact@example.test)",
    WORKER_CONCURRENCY: "2",
    RAG_ENABLED: "true",
    OLLAMA_URL: "http://localhost:11434",
    RAG_EMBEDDING_MODEL: "qwen3-embedding:0.6b",
    RAG_CHAT_MODEL: "qwen3.5:4b",
    RAG_MODEL_TIMEOUT_MS: "120000",
    RAG_MAX_DISTANCE: "0.6",
    COOKIE_SECURE: "false",
    LOCAL_CRAWL_HOSTS: "fixture-static,fixture-browser,fixture-paginated",
  };
  for (const [key, value] of Object.entries(defaults))
    if (!new RegExp(`^${key}=`, "m").test(content))
      content += `\n${key}=${value}`;
  const get = (key) =>
    content.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();
  if (!/^DATABASE_URL=/m.test(content))
    content += `\nDATABASE_URL=postgresql://${encodeURIComponent(get("POSTGRES_USER"))}:${encodeURIComponent(get("POSTGRES_PASSWORD"))}@localhost:5433/${get("POSTGRES_DB")}\n`;
  await writeFile(target, content.trim() + "\n", { mode: 0o600 });
  console.log(
    "Local settings ready in .env. Login credentials are ADMIN_EMAIL/ADMIN_PASSWORD and VIEWER_EMAIL/VIEWER_PASSWORD.",
  );
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await setup();
