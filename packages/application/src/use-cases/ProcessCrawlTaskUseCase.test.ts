import { expect, it, vi } from "vitest";
import type { CrawlTaskContext } from "../ports/ICrawlTaskRepository.js";
import { ProcessCrawlTaskUseCase } from "./ProcessCrawlTaskUseCase.js";

it("does no fetching when a delivered task is already complete", async () => {
  const tasks = {
    begin: vi.fn(async () => null),
    recordFetch: vi.fn(),
    complete: vi.fn(),
    skip: vi.fn(),
    fail: vi.fn(),
  };
  const services = vi.fn();
  await new ProcessCrawlTaskUseCase(tasks, services).execute("task");
  expect(services).not.toHaveBeenCalled();
});

it("stores a throttled raw response and passes Retry-After to queue backoff", async () => {
  const context = {
    task: { normalizedUrl: "https://example.com" },
    crawl: { mode: "incremental" },
    site: {},
    etag: '"v1"',
  } as CrawlTaskContext;
  const tasks = {
    begin: vi.fn(async () => context),
    recordFetch: vi.fn(),
    complete: vi.fn(),
    skip: vi.fn(),
    fail: vi.fn(),
  };
  const result = {
    url: "https://example.com",
    statusCode: 429,
    html: null,
    headers: { "retry-after": "7" },
    durationMs: 1,
    fetchedAt: new Date(),
  };
  const fetcher = { fetch: vi.fn(async () => result) };
  const parser = { parse: vi.fn() };
  await expect(
    new ProcessCrawlTaskUseCase(tasks, () => ({ fetcher, parser })).execute(
      "task",
    ),
  ).rejects.toMatchObject({ retryAfterMs: 7000 });
  expect(tasks.recordFetch).toHaveBeenCalledWith(context, result);
  expect(parser.parse).not.toHaveBeenCalled();
  expect(fetcher.fetch).toHaveBeenCalledWith({
    url: "https://example.com",
    etag: '"v1"',
  });
});
