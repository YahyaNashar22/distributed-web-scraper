import { expect, it } from "vitest";
import { selectorFacts } from "./selectorFacts.js";
import { validateExtraction } from "./ontology.js";
import type { StoredChunk } from "./types.js";
const base: StoredChunk = {
  id: "id",
  pageId: "page",
  versionId: "version",
  version: 1,
  siteId: "site",
  sourceUrl: "https://example.test/champions/Darius",
  profile: "balanced",
  title: "Darius",
  text: 'Title: Darius\nSelector fields: {"name":"Darius","role":"PeleadorTanque"}',
  headingPath: [],
  contentHash: "hash",
  extractedFields: { name: "Darius", role: "PeleadorTanque" },
};
it("reuses concatenated selector roles as supported graph facts", () => {
  const result = selectorFacts(base);
  expect(result.nodes.map((n) => n.name)).toEqual([
    "Darius",
    "Peleador",
    "Tanque",
  ]);
  expect(validateExtraction(result, base.text).edges).toHaveLength(2);
});
it("reuses labelled statistic rows without asking the model", () => {
  const chunk = {
    ...base,
    title: "Ruby Crystal",
    sourceUrl: "https://example.test/items/1028-ruby-crystal",
    text: "Title: Ruby Crystal\nSection: Statistics\nTerm: Health | Value: +150",
    headingPath: ["Statistics"],
    extractedFields: { name: "Ruby Crystal", statistics: "Health +150" },
  };
  const result = selectorFacts(chunk);
  expect(result.edges[0]!.properties).toEqual({ value: "+150" });
  expect(validateExtraction(result, chunk.text).edges[0]!.type).toBe(
    "GRANTS_STAT",
  );
});
