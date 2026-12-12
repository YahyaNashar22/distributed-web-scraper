import { createHash } from "node:crypto";
import type { ExtractedDocument } from "../schemas/DocumentSchema.js";

export interface ChunkSettings {
  maxWords: number;
  overlapWords: number;
}

export const CHUNK_SETTINGS: Record<string, ChunkSettings> = {
  compact: { maxWords: 180, overlapWords: 30 },
  balanced: { maxWords: 360, overlapWords: 60 },
};

export interface DocumentChunk {
  ordinal: number;
  text: string;
  headingPath: string[];
  contentHash: string;
  wordCount: number;
}

const words = (text: string) =>
  text.trim().split(/\s+/u).filter(Boolean).length;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

// Sentence/list-item/table-row units stay intact, even when one exceeds the target.
export function chunkDocument(
  document: ExtractedDocument,
  settings: ChunkSettings = CHUNK_SETTINGS.balanced!,
): DocumentChunk[] {
  if (
    settings.maxWords < 20 ||
    settings.overlapWords < 0 ||
    settings.overlapWords >= settings.maxWords
  )
    throw new Error(
      "Chunk overlap must be smaller than the positive word target",
    );
  const chunks: DocumentChunk[] = [];
  let headings: { level: number; text: string }[] = [];
  let units: string[] = [];
  const flush = (overlap: boolean) => {
    if (!units.length) return;
    const headingPath = headings.map((heading) => heading.text);
    const text = [
      `Title: ${document.title}`,
      ...headingPath.map((heading) => `Section: ${heading}`),
      ...units,
    ].join("\n");
    chunks.push({
      ordinal: chunks.length,
      text,
      headingPath,
      contentHash: createHash("sha256").update(text).digest("hex"),
      wordCount: words(text),
    });
    const tail: string[] = [];
    if (overlap) {
      for (const unit of [...units].reverse()) {
        if (words([...tail, unit].join(" ")) > settings.overlapWords) break;
        tail.unshift(unit);
      }
    }
    units = tail;
  };
  const add = (unit: string) => {
    if (!unit.trim()) return;
    if (units.length && words([...units, unit].join(" ")) > settings.maxWords)
      flush(true);
    units.push(unit.trim());
  };
  const fields = Object.entries(document.extractedFields).filter(([, value]) =>
    String(value ?? "").trim(),
  );
  if (fields.length)
    add(`Selector fields: ${JSON.stringify(Object.fromEntries(fields))}`);
  const roles = String(document.extractedFields.role ?? "").match(
    /Peleador|Luchador|Tanque|Mago|Asesino|Tirador|Soporte|Apoyo|Fighter|Tank|Mage|Assassin|Marksman|Support/gi,
  );
  if (roles?.length) add(`Separate selector roles: ${roles.join("; ")}`);
  for (const block of document.blocks) {
    if (block.type === "heading") {
      flush(false);
      headings = headings.filter((heading) => heading.level < block.level);
      headings.push({ level: block.level, text: block.text });
    } else if (block.type === "table") {
      for (const row of block.rows)
        add(
          row
            .map(
              (cell, i) => `${block.headers[i] || `Column ${i + 1}`}: ${cell}`,
            )
            .join(" | "),
        );
    } else if (block.type === "list") {
      for (const item of block.items) add(`- ${item}`);
    } else {
      for (const sentence of sentences.segment(block.text))
        add(sentence.segment);
    }
  }
  flush(false);
  return chunks;
}
