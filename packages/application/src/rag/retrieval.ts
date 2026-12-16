import type {
  RetrievedChunk,
  StoredChunk,
  CitedAnswer,
  Subgraph,
} from "./types.js";

export function reciprocalRankFusion(
  keyword: StoredChunk[],
  semantic: (StoredChunk & { distance: number })[],
  limit = 20,
): RetrievedChunk[] {
  const fused = new Map<string, RetrievedChunk>();
  for (const [listIndex, list] of [keyword, semantic].entries()) {
    list.forEach((chunk, index) => {
      const prior = fused.get(chunk.id) ?? { ...chunk, score: 0 };
      prior.score += 1 / (60 + index + 1);
      if (listIndex === 0) prior.keywordRank = index + 1;
      else {
        prior.vectorRank = index + 1;
        prior.distance = semantic[index]!.distance;
      }
      fused.set(chunk.id, prior);
    });
  }
  return [...fused.values()]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export const REFUSAL = "I don't know based on the provided information.";
// A conservative consistency check, not a proof that the quote entails the claim.
const numericTokens = (text: string) =>
  (
    text
      .replace(/,(?=\d{3}(?:\D|$))/g, "")
      .match(/[+-]?\d+(?:[.,]\d+)*(?:\s*%)?/g) ?? []
  ).map((token) => token.replace(/^\+/, "").replace(/\s/g, ""));
export function fuseQueries(lists: RetrievedChunk[][]): RetrievedChunk[] {
  const combined = new Map<string, RetrievedChunk>();
  for (const list of lists)
    for (const [rank, chunk] of list.entries()) {
      const previous = combined.get(chunk.id);
      combined.set(chunk.id, {
        ...chunk,
        score: (previous?.score ?? 0) + 1 / (60 + rank + 1),
      });
    }
  const counts = new Map<string, number>();
  const ranked = [...combined.values()].sort(
    (a, b) => b.score - a.score || a.id.localeCompare(b.id),
  );
  const selected = new Set<string>();
  return [
    ...lists.flatMap((list) =>
      list.slice(0, 2).map((chunk) => combined.get(chunk.id)!),
    ),
    ...ranked,
  ]
    .filter((chunk) => {
      if (selected.has(chunk.id)) return false;
      const count = counts.get(chunk.pageId) ?? 0;
      if (count >= 3) return false;
      selected.add(chunk.id);
      counts.set(chunk.pageId, count + 1);
      return true;
    })
    .slice(0, 20);
}
export function groundAnswer(
  value: {
    claims: { text: string; citations: { chunkId: string; quote: string }[] }[];
  },
  retrieved: RetrievedChunk[],
  subgraph: Subgraph,
): CitedAnswer {
  const sources = new Map(retrieved.map((chunk) => [chunk.id, chunk]));
  const citations: CitedAnswer["citations"] = [];
  const claims: string[] = [];
  for (const claim of value.claims) {
    const references = claim.citations.flatMap((reference) => {
      const chunk = sources.get(reference.chunkId);
      const quote = reference.quote.replace(/\s+/g, " ").trim();
      return chunk && quote && chunk.text.replace(/\s+/g, " ").includes(quote)
        ? [{ chunk, quote }]
        : [];
    });
    const quotedNumbers = new Set(
      references.flatMap(({ quote }) => numericTokens(quote)),
    );
    if (numericTokens(claim.text).some((token) => !quotedNumbers.has(token)))
      continue;
    const numbers: number[] = [];
    for (const { chunk, quote } of references) {
      const sourceText = chunk.text.replace(/\s+/g, " ");
      const match = sourceText.indexOf(quote);
      const snippet =
        quote.length < 16
          ? sourceText
              .slice(Math.max(0, match - 50), match + quote.length + 80)
              .trim()
          : quote;
      let citation = citations.find(
        (citation) =>
          citation.chunkId === chunk.id && citation.snippet === snippet,
      );
      if (!citation) {
        citation = {
          number: citations.length + 1,
          chunkId: chunk.id,
          pageId: chunk.pageId,
          version: chunk.version,
          url: chunk.sourceUrl,
          title: chunk.title,
          snippet,
        };
        citations.push(citation);
      }
      numbers.push(citation.number);
    }
    // A claim with no valid retrieved citation is removed with its invented references.
    if (numbers.length)
      claims.push(
        `${claim.text} ${[...new Set(numbers)].map((number) => `[${number}]`).join("")}`,
      );
  }
  return {
    answer: claims.length ? claims.join("\n\n") : REFUSAL,
    refused: !claims.length,
    citations,
    retrieved,
    subgraph,
  };
}
