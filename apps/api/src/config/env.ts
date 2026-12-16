import { config } from "dotenv";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  JWT_SECRET: z.string().min(32),
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(12).max(256),
  VIEWER_EMAIL: z.email(),
  VIEWER_PASSWORD: z.string().min(12).max(256),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  LOCAL_CRAWL_HOSTS: z.string().default(""),
  CRAWLER_USER_AGENT: z.string().min(1),
});

export function loadConfig() {
  config({ path: new URL("../../../../.env", import.meta.url) });
  const parsed = envSchema.parse(process.env);
  if (parsed.ADMIN_EMAIL.toLowerCase() === parsed.VIEWER_EMAIL.toLowerCase())
    throw new Error("Admin and viewer emails must differ");
  return parsed;
}
