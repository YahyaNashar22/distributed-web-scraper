import { hostname } from "node:os";

export function logJob(
  queue: "crawl" | "ai",
  event: string,
  details: Record<string, unknown>,
) {
  console.log(
    `[${queue}] ${event} ${JSON.stringify({ worker: hostname(), ...details })}`,
  );
}
