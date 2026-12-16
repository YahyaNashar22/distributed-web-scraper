import type { ExtractedDocument } from "../schemas/DocumentSchema.js";

export interface AiJobData {
  taskId: string;
  priority?: number;
}
export const AI_QUEUE_NAME = "rag-jobs";
export type RagMode = "rag" | "graph";
export type ChunkProfile = "compact" | "balanced";
export interface RagRequest {
  question: string;
  mode: RagMode;
  profile: ChunkProfile;
  siteId?: string | undefined;
  language?: "en" | "es" | "auto" | undefined;
  history?: { question: string; answer: string }[];
}
export interface IndexRequest {
  pageId: string;
  profile: ChunkProfile;
  graph: boolean;
}
export type AiPayload =
  | {
      kind: "grade";
      question: string;
      expectedAnswer: string;
      expectedUnanswerable: boolean;
      evidence: { url: string; quote: string }[];
      answer: string;
      refused: boolean;
    }
  | ({ kind: "index" } & IndexRequest)
  | { kind: "embed"; chunkId: string; graph: boolean }
  | { kind: "extract"; chunkId: string }
  | ({ kind: "ask" | "search" } & RagRequest);
export interface AiJob {
  id: string;
  payload: AiPayload;
  status: string;
  attempts: number;
  createdBy: string | null;
}
export interface IndexedPage extends ExtractedDocument {
  pageId: string;
  versionId: string;
  version: number;
  sourceUrl: string;
  siteId: string;
}
export interface StoredChunk {
  id: string;
  pageId: string;
  versionId: string;
  version: number;
  sourceUrl: string;
  siteId: string;
  profile: ChunkProfile;
  title: string;
  text: string;
  headingPath: string[];
  contentHash: string;
  extractedFields: Record<string, unknown>;
}
export interface RetrievedChunk extends StoredChunk {
  score: number;
  distance?: number;
  keywordRank?: number;
  vectorRank?: number;
}
export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}
export interface ModelResult<T> {
  value: T;
  usage: ModelUsage;
}
export interface IRagModel {
  identity(): Promise<{ embedding: string; generation: string }>;
  embed(texts: string[], query?: boolean): Promise<ModelResult<number[][]>>;
  generate(
    system: string,
    input: string,
    schema: Record<string, unknown>,
  ): Promise<ModelResult<unknown>>;
}
export interface GraphNode {
  id: string;
  type: string;
  name: string;
  key: string;
  aliases?: string[];
}
export interface GraphEvidence {
  chunkId: string;
  pageId: string;
  version: number;
  sourceUrl: string;
  span: string;
}
export interface GraphEdge {
  id: string;
  type: string;
  source: string;
  target: string;
  properties: Record<string, string>;
  evidence: GraphEvidence[];
  depth?: number;
}
export interface Subgraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
}
export interface Citation {
  number: number;
  chunkId: string;
  pageId: string;
  version: number;
  url: string;
  title: string;
  snippet: string;
}
export interface CitedAnswer {
  answer: string;
  refused: boolean;
  citations: Citation[];
  retrieved: RetrievedChunk[];
  subgraph: Subgraph;
}

export interface IRagJobs {
  progress(id: string, stage: string): Promise<void>;
  withLock<T>(key: string, work: () => Promise<T>): Promise<T>;
  recordUsage(
    jobId: string,
    operation: string,
    model: string,
    usage: ModelUsage,
  ): Promise<void>;
  begin(id: string): Promise<AiJob | null>;
  complete(id: string, result: unknown): Promise<void>;
  fail(
    id: string,
    reason: string,
    terminal: boolean,
    deliveryId?: string,
  ): Promise<void>;
}
export interface IRagIndex {
  sources(
    profile: ChunkProfile,
    siteId?: string,
  ): Promise<{ id: string; name: string; hostname: string }[]>;
  removePage(pageId: string): Promise<void>;
  page(pageId: string): Promise<IndexedPage | null>;
  replaceChunks(
    page: IndexedPage,
    profile: ChunkProfile,
    chunks: import("./chunkDocument.js").DocumentChunk[],
    graph: boolean,
  ): Promise<number>;
  chunk(id: string): Promise<StoredChunk | null>;
  cachedEmbedding(model: string, hash: string): Promise<number[] | null>;
  saveEmbedding(
    chunk: StoredChunk,
    model: string,
    vector: number[],
    graph: boolean,
  ): Promise<void>;
  retrieve(
    question: string,
    vector: number[],
    model: string,
    profile: ChunkProfile,
    siteId?: string,
    includeHistory?: boolean,
  ): Promise<RetrievedChunk[]>;
  evidenceChunks(ids: string[], siteId?: string): Promise<StoredChunk[]>;
}

export interface IKnowledgeGraph {
  rejectExtraction(
    chunk: StoredChunk,
    model: string,
    response: unknown,
    reason: string,
  ): Promise<void>;
  cachedExtraction(model: string, hash: string): Promise<unknown | null>;
  saveExtraction(
    chunk: StoredChunk,
    model: string,
    extraction: import("./ontology.js").GraphExtraction,
  ): Promise<void>;
  matchNodes(question: string, siteId?: string): Promise<GraphNode[]>;
  neighborhood(
    nodeIds: string[],
    depth: number,
    siteId?: string,
    edgeTypes?: string[],
    direction?: "both" | "outgoing",
  ): Promise<Subgraph>;
}
