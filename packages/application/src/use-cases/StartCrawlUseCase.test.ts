import { expect, it, vi } from "vitest";
import { StartCrawlUseCase } from "./StartCrawlUseCase.js";

it("rejects invalid crawl limits before writing anything", async () => {
  const repository = { create: vi.fn(), findById: vi.fn() };
  const useCase = new StartCrawlUseCase(repository);
  expect(() => useCase.execute({ siteId: "invalid", maxPages: -1 })).toThrow();
  expect(repository.create).not.toHaveBeenCalled();
});
