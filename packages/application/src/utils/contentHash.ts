import { createHash } from "node:crypto";

import type { ExtractedDocument } from "../schemas/DocumentSchema.js";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    );
  }

  return value;
}

export function calculateContentHash(document: ExtractedDocument): string {
  const serialized = JSON.stringify(
    canonicalize({
      title: document.title,
      blocks: document.blocks,
      extractedFields: document.extractedFields,
      links: document.links,
    }),
  );

  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

// Why canonicalization?
// These two objects are semantically equivalent:
// { name: "Aatrox", role: "Fighter" }
// { name: "Aatrox", role: "Fighter" }
// * Canonicalization sorts object keys recursively while preserving array order.
