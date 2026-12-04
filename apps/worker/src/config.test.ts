import { expect, it } from "vitest";
import { workerConfig } from "./config.js";

it.each([
  "LeagueResearchBot/1.0 (+mailto:research@example.org)",
  "LeagueResearchBot/1.0 (research@example.org)",
  "LeagueArchiveBot/1.0 (+https://github.com/YahyaNashar22/distributed-web-scraper/issues)",
])("accepts a descriptive crawler with a real contact format: %s", (agent) => {
  expect(
    workerConfig.safeParse({
      DATABASE_URL: "postgresql://localhost/test",
      CRAWLER_USER_AGENT: agent,
    }).success,
  ).toBe(true);
});

it.each([
  "Mozilla/5.0",
  "LeagueBot/1.0 (contact me)",
  "LeagueBot/1.0 (invalid@)",
  "LeagueBot/1.0 (+http://example.org/contact)",
  "LeagueBot/1.0 (+https://)",
  "LeagueBot/1.0 (+mailto:user@example.org)\r\nX-Foo: bar",
])("rejects missing, malformed or unsafe crawler contacts: %s", (agent) => {
  expect(
    workerConfig.safeParse({
      DATABASE_URL: "postgresql://localhost/test",
      CRAWLER_USER_AGENT: agent,
    }).success,
  ).toBe(false);
});
