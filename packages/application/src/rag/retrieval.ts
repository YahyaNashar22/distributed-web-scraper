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
  return [...combined.values()]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .filter((chunk) => {
      const count = counts.get(chunk.pageId) ?? 0;
      if (count >= 3) return false;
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
    const numbers: number[] = [];
    for (const reference of claim.citations) {
      const chunk = sources.get(reference.chunkId);
      const quote = reference.quote.replace(/\s+/g, " ").trim();
      if (
        !chunk ||
        quote.length < 8 ||
        !chunk.text.replace(/\s+/g, " ").includes(quote)
      )
        continue;
      let citation = citations.find(
        (citation) =>
          citation.chunkId === chunk.id && citation.snippet === quote,
      );
      if (!citation) {
        citation = {
          number: citations.length + 1,
          chunkId: chunk.id,
          pageId: chunk.pageId,
          version: chunk.version,
          url: chunk.sourceUrl,
          title: chunk.title,
          snippet: quote,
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
