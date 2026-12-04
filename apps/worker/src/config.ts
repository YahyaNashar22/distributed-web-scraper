import { z } from "zod";

const contact = z.union([z.email(), z.url({ protocol: /^https$/ })]);
const userAgent = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z][A-Za-z0-9-]*\/\d+(?:\.\d+)* +\(\+?(?:mailto:)?[^\r\n()]+\)$/,
  )
  .refine(
    (value) =>
      contact.safeParse(value.match(/\(\+?(?:mailto:)?([^()]+)\)$/)?.[1])
        .success,
    "Provide a descriptive bot name/version and an email or HTTPS contact URL",
  );

export const workerConfig = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  CRAWLER_USER_AGENT: userAgent,
  LOCAL_CRAWL_HOSTS: z.string().default(""),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
});
