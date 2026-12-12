import { z } from "zod";
import { createHash } from "node:crypto";
import { chunkDocument, CHUNK_SETTINGS } from "./chunkDocument.js";
import { extractionJsonSchema, validateExtraction } from "./ontology.js";
import { groundAnswer } from "./retrieval.js";
import { selectorFacts, mergeExtractions } from "./selectorFacts.js";
import type {
  IRagJobs,
  IRagIndex,
  IKnowledgeGraph,
  IRagModel,
  AiJob,
  RetrievedChunk,
  Subgraph,
} from "./types.js";

const answerSchema = z
  .object({
    claims: z
      .array(
        z
          .object({
            text: z.string().min(1).max(1500),
            citations: z
              .array(
                z
                  .object({
                    chunkId: z.string().uuid(),
                    quote: z.string().min(1).max(600),
                  })
                  .strict(),
              )
              .max(5),
          })
          .strict(),
      )
      .max(8),
  })
  .strict();
export interface RagPrompts {
  extract: string;
  answer: string;
  rewrite: string;
}

export class ProcessAiJob {
  constructor(
    private readonly _jobs: IRagJobs,
    private readonly _index: IRagIndex,
    private readonly _graph: IKnowledgeGraph,
    private readonly _model: IRagModel,
    private readonly _prompts: RagPrompts,
  ) {}

  async execute(id: string): Promise<void> {
    // Protect retries after a stalled delivery while the first worker still finishes.
    await this._jobs.withLock(`rag-job:${id}`, async () => {
      const job = await this._jobs.begin(id);
      if (!job) return;
      const result = await this.process(job);
      await this._jobs.complete(id, result);
    });
  }
  private async process(job: AiJob): Promise<unknown> {
    const payload = job.payload;
    if (payload.kind === "index") {
      const page = await this._index.page(payload.pageId);
      if (!page) {
        await this._index.removePage(payload.pageId);
        return { skipped: "Page removed or missing" };
      }
      const chunks = chunkDocument(page, CHUNK_SETTINGS[payload.profile]!);
      return {
        chunks: await this._index.replaceChunks(
          page,
          payload.profile,
          chunks,
          payload.graph,
        ),
      };
    }
    const identity = await this._model.identity();
    if (payload.kind === "embed") {
      const chunk = await this._index.chunk(payload.chunkId);
      if (!chunk) return { skipped: "Superseded chunk" };
      await this._jobs.withLock(
        `embed:${identity.embedding}:${chunk.contentHash}`,
        async () => {
          let vector = await this._index.cachedEmbedding(
            identity.embedding,
            chunk.contentHash,
          );
          if (!vector) {
            const result = await this._model.embed([chunk.text]);
            await this._jobs.recordUsage(
              job.id,
              "embed",
              identity.embedding,
              result.usage,
            );
            vector = result.value[0]!;
          }
          await this._index.saveEmbedding(
            chunk,
            identity.embedding,
            vector,
            payload.graph,
          );
        },
      );
      return { chunkId: chunk.id };
    }
    if (payload.kind === "extract") {
      const chunk = await this._index.chunk(payload.chunkId);
      if (!chunk) return { skipped: "Superseded chunk" };
      const promptHash = createHash("sha256")
        .update(
          this._prompts.extract +
            JSON.stringify(extractionJsonSchema) +
            "selector-v1",
        )
        .digest("hex");
      const model = `${identity.generation}:${promptHash}`;
      await this._jobs.withLock(
        `extract:${model}:${chunk.contentHash}`,
        async () => {
          let value = await this._graph.cachedExtraction(
            model,
            chunk.contentHash,
          );
          if (value === null) {
            const known = selectorFacts(chunk);
            const content = chunk.text
              .split("\n")
              .filter(
                (line) =>
                  !line.startsWith("Selector fields:") &&
                  !line.startsWith("Title:") &&
                  !line.startsWith("Section:"),
              )
              .join("\n")
              .trim();
            if (
              !content ||
              known.edges.some((edge) => edge.type === "GRANTS_STAT")
            ) {
              value = known;
            } else {
              const result = await this._model.generate(
                this._prompts.extract,
                chunk.text
                  .split("\n")
                  .filter((line) => !line.startsWith("Selector fields:"))
                  .join("\n"),
                extractionJsonSchema,
              );
              await this._jobs.recordUsage(
                job.id,
                "extract",
                identity.generation,
                result.usage,
              );
              value = mergeExtractions(
                known,
                validateExtraction(result.value, chunk.text),
              );
            }
          }
          await this._graph.saveExtraction(
            chunk,
            model,
            validateExtraction(value, chunk.text),
          );
        },
      );
      return { chunkId: chunk.id };
    }
    const rewriteSchema = z
      .object({ query: z.string().min(2).max(300) })
      .strict();
    const rewritten = await this._model.generate(
      this._prompts.rewrite,
      payload.question,
      z.toJSONSchema(rewriteSchema) as Record<string, unknown>,
    );
    await this._jobs.recordUsage(
      job.id,
      "rewrite",
      identity.generation,
      rewritten.usage,
    );
    const query = rewriteSchema.parse(rewritten.value).query;
    const queryEmbedding = await this._model.embed([query], true);
    await this._jobs.recordUsage(
      job.id,
      "query-embed",
      identity.embedding,
      queryEmbedding.usage,
    );
    const retrieved = await this._index.retrieve(
      query,
      queryEmbedding.value[0]!,
      identity.embedding,
      payload.profile,
      payload.siteId,
    );
    if (payload.kind === "search") return { results: retrieved, query };
    let subgraph: Subgraph = { nodes: [], edges: [], truncated: false };
    if (payload.mode === "graph") {
      const nodes = await this._graph.matchNodes(
        payload.question,
        payload.siteId,
      );
      subgraph = await this._graph.neighborhood(
        nodes.map((node) => node.id),
        2,
        payload.siteId,
      );
    }
    const graphIds = [
      ...new Set(
        subgraph.edges.flatMap((edge) =>
          edge.evidence.map((evidence) => evidence.chunkId),
        ),
      ),
    ];
    const graphChunks = await this._index.evidenceChunks(
      graphIds,
      payload.profile,
      payload.siteId,
    );
    const candidates: RetrievedChunk[] = [
      ...retrieved.slice(0, 5),
      ...graphChunks.map((chunk) => ({ ...chunk, score: 0 })),
      ...retrieved.slice(5),
    ];
    const selected: RetrievedChunk[] = [];
    let size = 0;
    for (const chunk of candidates) {
      if (
        selected.some((prior) => prior.id === chunk.id) ||
        size + chunk.text.length > 16000
      )
        continue;
      selected.push(chunk);
      size += chunk.text.length;
      if (selected.length >= 10) break;
    }
    const permitted = new Set(selected.map((chunk) => chunk.id));
    subgraph.edges = subgraph.edges
      .map((edge) => ({
        ...edge,
        evidence: edge.evidence.filter((e) => permitted.has(e.chunkId)),
      }))
      .filter((edge) => edge.evidence.length);
    const nodeIds = new Set(
      subgraph.edges.flatMap((edge) => [edge.source, edge.target]),
    );
    subgraph.nodes = subgraph.nodes.filter((node) => nodeIds.has(node.id));
    if (!selected.length)
      return groundAnswer({ claims: [] }, selected, subgraph);
    const input = JSON.stringify({
      question: payload.question,
      passages: selected.map((chunk) => ({
        chunkId: chunk.id,
        url: chunk.sourceUrl,
        version: chunk.version,
        text: chunk.text,
      })),
      facts: subgraph,
    });
    const result = await this._model.generate(
      this._prompts.answer,
      input,
      z.toJSONSchema(answerSchema) as Record<string, unknown>,
    );
    await this._jobs.recordUsage(
      job.id,
      "answer",
      identity.generation,
      result.usage,
    );
    return groundAnswer(answerSchema.parse(result.value), selected, subgraph);
  }
}
