import type { ExtractedDocument } from "../schemas/DocumentSchema.js";

export interface IPageParser {
  parse(html: string, sourceUrl: string): ExtractedDocument;
}
