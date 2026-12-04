import { describe, expect, it } from "vitest";

import { calculateContentHash } from "./contentHash.js";

import { ExtractedDocument } from "../schemas/DocumentSchema.js";

const document: ExtractedDocument = {
  title: "Aatrox",
  blocks: [
    {
      type: "paragraph",
      text: "A champion description",
    },
  ],
  extractedFields: {
    role: "Fighter",
    name: "Aatrox",
  },
  links: [],
};

describe("calculateContentHash", () => {
  it("produces a deterministic SHA-256 hash", () => {
    const first = calculateContentHash(document);
    const second = calculateContentHash(document);

    expect(first).toBe(second);
    expect(first).toHaveLength(64);
  });

  it("detects changed content", () => {
    const changed = {
      ...document,
      title: "Different champion",
    };

    expect(calculateContentHash(changed)).not.toBe(
      calculateContentHash(document),
    );
  });

  it("ignores object property ordering", () => {
    const reordered = {
      ...document,
      extractedFields: {
        name: "Aatrox",
        role: "Fighter",
      },
    };

    expect(calculateContentHash(reordered)).toBe(
      calculateContentHash(document),
    );
  });
});
