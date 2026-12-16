import { z } from "zod";
import { createHash } from "node:crypto";
import { InvalidModelOutput } from "../errors/InvalidModelOutput.js";
import { chunkDocument, CHUNK_SETTINGS } from "./chunkDocument.js";
import {
  extractionJsonSchema,
  validateExtraction,
  endpoints,
} from "./ontology.js";
import { groundAnswer, fuseQueries } from "./retrieval.js";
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
  grade: string;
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
      let result: unknown;
      try {
        result = await this.process(job);
      } catch (error) {
        if (error instanceof z.ZodError)
          throw new InvalidModelOutput(
            `Invalid model JSON: ${error.message.slice(0, 1200)}`,
          );
        throw error;
      }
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
    if (payload.kind === "grade") {
      const schema = z
        .object({ correct: z.boolean(), reason: z.string().max(500) })
        .strict();
      const result = await this._model.generate(
        this._prompts.grade,
        JSON.stringify(payload),
        z.toJSONSchema(schema) as Record<string, unknown>,
      );
      await this._jobs.recordUsage(
        job.id,
        "judge",
        identity.generation,
        result.usage,
      );
      return schema.parse(result.value);
    }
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
            "selector-v2:policy-v3",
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
          try {
            if (value === null) {
              const known = selectorFacts(chunk);
              const concreteSubject =
                /\/champions\/[^/?]+|\/items\/\d+-/.test(chunk.sourceUrl) ||
                Boolean(
                  String(chunk.extractedFields.cost ?? "").trim() ||
                  String(chunk.extractedFields.stats ?? "").trim(),
                );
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
              const historicalOrAdministrative = chunk.headingPath.some(
                (heading) =>
                  /^(Patch History|History|Revisions|Old icons|Other media|Trivia|References|See also|External links|Similar items|Strategy|Cost Analysis|Gold efficiency|Categories|Availability|Gold ledger)$/i.test(
                    heading,
                  ),
              );
              if (
                !content ||
                !concreteSubject ||
                historicalOrAdministrative ||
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
                value = result.value;
                value = mergeExtractions(
                  known,
                  validateExtraction(value, chunk.text),
                );
              }
            }
            await this._graph.saveExtraction(
              chunk,
              model,
              validateExtraction(value, chunk.text),
            );
          } catch (error) {
            if (error instanceof InvalidModelOutput)
              await this._graph.rejectExtraction(
                chunk,
                model,
                value ?? error.output,
                error.message,
              );
            throw error;
          }
        },
      );
      return { chunkId: chunk.id };
    }
    const sources = await this._index.sources(payload.profile, payload.siteId);
    if (!sources.length)
      return payload.kind === "search"
        ? { results: [], queries: [] }
        : groundAnswer({ claims: [] }, [], {
            nodes: [],
            edges: [],
            truncated: false,
          });
    const rewriteSchema = z
      .object({
        resolvedQuestion: payload.history?.length
          ? z.string().min(2).max(600)
          : z.string().min(2).max(600).optional(),
        historical: z.boolean().default(false),
        queries: z
          .array(
            z
              .object({
                text: z.string().min(2).max(300),
                siteId: z
                  .enum(
                    sources.map((source) => source.id) as [string, ...string[]],
                  )
                  .nullable(),
              })
              .strict(),
          )
          .min(1)
          .max(3),
        relations: z
          .array(
            z.enum(
              Object.keys(endpoints) as [
                keyof typeof endpoints,
                ...(keyof typeof endpoints)[],
              ],
            ),
          )
          .max(7),
      })
      .strict();
    await this._jobs.progress(job.id, "rewriting");
    const rewritten = await this._model.generate(
      this._prompts.rewrite,
      JSON.stringify({
        question: payload.question,
        history: payload.history ?? [],
        sources,
      }),
      z.toJSONSchema(rewriteSchema) as Record<string, unknown>,
    );
    await this._jobs.recordUsage(
      job.id,
      "rewrite",
      identity.generation,
      rewritten.usage,
    );
    const plan = rewriteSchema.parse(rewritten.value);
    const queries = plan.queries;
    const question = plan.resolvedQuestion ?? payload.question;
    if (
      queries.some(
        (query) =>
          query.siteId && !sources.some((source) => source.id === query.siteId),
      )
    )
      throw new InvalidModelOutput("Rewriter selected an unknown source");
    await this._jobs.progress(job.id, "embedding-query");
    const queryEmbedding = await this._model.embed(
      queries.map((query) => query.text),
      true,
    );
    await this._jobs.recordUsage(
      job.id,
      "query-embed",
      identity.embedding,
      queryEmbedding.usage,
    );
    await this._jobs.progress(job.id, "retrieving");
    const rankings = await Promise.all(
      queries.map((query, i) =>
        this._index.retrieve(
          query.text,
          queryEmbedding.value[i]!,
          identity.embedding,
          payload.profile,
          payload.siteId ?? query.siteId ?? undefined,
          plan.historical,
        ),
      ),
    );
    const retrieved = fuseQueries(rankings);
    if (payload.kind === "search") return { results: retrieved, queries };
    let subgraph: Subgraph = { nodes: [], edges: [], truncated: false };
    if (payload.mode === "graph") {
      await this._jobs.progress(job.id, "traversing");
      const nodes = await this._graph.matchNodes(question, payload.siteId);
      subgraph = await this._graph.neighborhood(
        nodes.map((node) => node.id),
        2,
        payload.siteId,
        rewriteSchema.parse(rewritten.value).relations,
        "outgoing",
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
      payload.siteId,
    );
    const reserved = Math.min(queries.length * 2, 6);
    const candidates: RetrievedChunk[] = [
      ...retrieved.slice(0, reserved),
      ...graphChunks
        .filter(
          (chunk) =>
            plan.historical ||
            !chunk.headingPath.some((heading) =>
              /^(patch|version) history$/i.test(heading),
            ),
        )
        .map((chunk) => ({ ...chunk, score: 0 })),
      ...retrieved.slice(reserved),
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
      .filter((edge) => edge.evidence.length)
      .slice(0, 24);
    const nodeIds = new Set(
      subgraph.edges.flatMap((edge) => [edge.source, edge.target]),
    );
    subgraph.nodes = subgraph.nodes.filter((node) => nodeIds.has(node.id));
    if (!selected.length)
      return {
        resolvedQuestion: question,
        queries,
        ...groundAnswer({ claims: [] }, selected, subgraph),
      };
    const graphNames = new Map(
      subgraph.nodes.map((node) => [node.id, node.name]),
    );
    const input = JSON.stringify({
      question,
      answerLanguage:
        payload.language === "en"
          ? "English"
          : payload.language === "es"
            ? "Spanish"
            : "the language of the question",
      passages: selected.map((chunk) => ({
        chunkId: chunk.id,
        url: chunk.sourceUrl,
        version: chunk.version,
        text: chunk.text,
      })),
      facts: subgraph.edges.map((edge) => ({
        type: edge.type,
        source: graphNames.get(edge.source),
        target: graphNames.get(edge.target),
        properties: edge.properties,
        chunkIds: [
          ...new Set(edge.evidence.map((evidence) => evidence.chunkId)),
        ],
      })),
    });
    await this._jobs.progress(job.id, "answering");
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
    await this._jobs.progress(job.id, "checking-citations");
    return {
      resolvedQuestion: question,
      queries,
      ...groundAnswer(answerSchema.parse(result.value), selected, subgraph),
    };
  }
}
