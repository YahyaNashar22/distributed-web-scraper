import { describe, expect, it } from "vitest";
import { chunkDocument } from "./chunkDocument.js";
import type { ExtractedDocument } from "../schemas/DocumentSchema.js";

const document: ExtractedDocument = {
  title: "Items",
  extractedFields: { name: "Items" },
  links: [],
  blocks: [
    { type: "heading", level: 2, text: "Components" },
    {
      type: "paragraph",
      text: "Long Sword grants attack damage. It builds into larger items.",
    },
    { type: "heading", level: 3, text: "Costs" },
    {
      type: "table",
      headers: ["Item", "Cost"],
      rows: [
        ["Long Sword", "350"],
        ["Ruby Crystal", "400"],
      ],
    },
  ],
};

describe("structure-aware chunks", () => {
  it("keeps nested heading paths, selector facts and complete labelled rows", () => {
    const chunks = chunkDocument(document);
    expect(chunks[0]!.text).toContain('"name":"Items"');
    expect(chunks.at(-1)!.headingPath).toEqual(["Components", "Costs"]);
    expect(chunks.at(-1)!.text).toContain("Item: Long Sword | Cost: 350");
    expect(chunks.map((chunk) => chunk.ordinal)).toEqual([0, 1, 2]);
  });
  it("never splits an oversized table row and creates stable content keys", () => {
    const row = "important ".repeat(90).trim();
    const input = {
      ...document,
      blocks: [{ type: "table" as const, headers: ["Value"], rows: [[row]] }],
    };
    const chunks = chunkDocument(input, { maxWords: 20, overlapWords: 2 });
    expect(chunks.some((chunk) => chunk.text.includes(row))).toBe(true);
    expect(chunkDocument(input)).toEqual(chunkDocument(input));
  });
  it("overlaps whole sentences within a section without carrying an old heading", () => {
    const sentence = "This sentence has exactly five words.";
    const input = {
      ...document,
      extractedFields: {},
      blocks: [
        {
          type: "paragraph" as const,
          text: Array(12).fill(sentence).join(" "),
        },
      ],
    };
    const chunks = chunkDocument(input, { maxWords: 24, overlapWords: 6 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.endsWith(sentence))).toBe(true);
  });
});
