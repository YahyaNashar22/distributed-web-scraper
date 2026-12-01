import { config } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_HOST: z.string().min(1).default("localhost"),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(): AppConfig {
  config({
    path: resolve(process.cwd(), "../../.env"),
  });
  return envSchema.parse(process.env);
}
