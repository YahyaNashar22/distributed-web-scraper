import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import {
  chunkDocument,
  ProcessAiJob,
  type GraphExtraction,
} from "@scraper/application";
import { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";
import { PostgresRagJobs } from "./PostgresRagJobs.js";
import { PostgresRagIndex } from "./PostgresRagIndex.js";
import { PostgresKnowledgeGraph } from "./PostgresKnowledgeGraph.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "RAG storage and graph updates",
  () => {
    const schema = `test_rag_${randomUUID().replaceAll("-", "")}`;
    const pool = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema},public`,
    });
    const tx = new PostgresTransactionManager(pool),
      index = new PostgresRagIndex(pool, tx),
      graph = new PostgresKnowledgeGraph(pool, tx),
      jobs = new PostgresRagJobs(pool, tx);
    let siteId: string, pageId: string;
    const vector = [1, ...Array<number>(1023).fill(0)];
    const document = {
      title: "Renekton",
      blocks: [
        {
          type: "paragraph" as const,
          text: "Renekton is Nasus's brother. Nasus is from Shurima. Sivir is from Shurima.",
        },
      ],
      extractedFields: {},
      links: [],
    };
    beforeAll(async () => {
      await pool.query(`CREATE SCHEMA ${schema}`);
      const directory = new URL(
        "../../../../database/migrations/",
        import.meta.url,
      );
      for (const file of readdirSync(directory).sort())
        await pool.query(readFileSync(new URL(file, directory), "utf8"));
    });
    afterAll(async () => {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    });
    beforeEach(async () => {
      await pool.query(
        "TRUNCATE sites,users,rag_embedding_cache,rag_extraction_cache,kg_nodes CASCADE",
      );
      siteId = (
        await pool.query(
          "INSERT INTO sites(name,hostname,seed_url,fetch_strategy,enabled) VALUES('Test','example.test','https://example.test/','http',true) RETURNING id",
        )
      ).rows[0].id;
      pageId = (
        await pool.query(
          "INSERT INTO pages(site_id,normalized_url,current_version) VALUES($1,'https://example.test/renekton',1) RETURNING id",
          [siteId],
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO document_versions(page_id,version,title,content_blocks,plain_text,content_hash,crawled_at) VALUES($1,1,$2,$3::jsonb,$4,'hash',NOW())",
        [
          pageId,
          document.title,
          JSON.stringify(document.blocks),
          document.blocks[0]!.text,
        ],
      );
    });
    async function prepare() {
      const page = (await index.page(pageId))!;
      await index.replaceChunks(
        page,
        "balanced",
        chunkDocument(document),
        true,
      );
      const id = (await pool.query("SELECT id FROM rag_chunks LIMIT 1")).rows[0]
        .id;
      const chunk = (await index.chunk(id))!;
      await index.saveEmbedding(chunk, "model-a", vector, true);
      return chunk;
    }
    it("hides old versions immediately, enrolls a single-page refresh and reuses embeddings", async () => {
      const chunk = await prepare();
      expect(await index.cachedEmbedding("model-a", chunk.contentHash)).toEqual(
        vector,
      );
      expect(
        await index.cachedEmbedding("model-b", chunk.contentHash),
      ).toBeNull();
      expect(
        await index.retrieve("Renekton", vector, "model-a", "balanced", siteId),
      ).toHaveLength(1);
      expect(
        await index.retrieve(
          "Renekton",
          vector,
          "model-a",
          "balanced",
          randomUUID(),
        ),
      ).toHaveLength(0);
      await pool.query(
        "INSERT INTO document_versions(page_id,version,title,content_blocks,plain_text,content_hash,crawled_at) VALUES($1,2,'New','[]','Changed','newhash',NOW())",
        [pageId],
      );
      await pool.query("UPDATE pages SET current_version=2 WHERE id=$1", [
        pageId,
      ]);
      expect(
        await index.retrieve("Renekton", vector, "model-a", "balanced"),
      ).toHaveLength(0);
      expect(
        (
          await pool.query(
            "SELECT payload FROM rag_jobs WHERE payload->>'kind'='index'",
          )
        ).rows,
      ).toHaveLength(1);
      expect(await index.chunk(chunk.id)).toBeNull();
    });
    it("matches keywords inside each passage and keeps patch history opt-in", async () => {
      const page = (await index.page(pageId))!;
      await index.replaceChunks(
        page,
        "balanced",
        [
          {
            ordinal: 0,
            text: "Renekton is Nasus's brother.",
            headingPath: [],
            contentHash: "a".repeat(64),
            wordCount: 5,
          },
          {
            ordinal: 1,
            text: "Unrelated passage about armor.",
            headingPath: ["Statistics"],
            contentHash: "b".repeat(64),
            wordCount: 4,
          },
          {
            ordinal: 2,
            text: "Renekton had different statistics in patch V1.0.",
            headingPath: ["Patch History"],
            contentHash: "c".repeat(64),
            wordCount: 8,
          },
        ],
        false,
      );
      for (const row of (
        await pool.query("SELECT id FROM rag_chunks ORDER BY ordinal")
      ).rows)
        await index.saveEmbedding(
          (await index.chunk(row.id))!,
          "model-a",
          vector,
          false,
        );
      const distant = [0, 1, ...Array<number>(1022).fill(0)];
      const keyword = await index.retrieve(
        "Renekton",
        distant,
        "model-a",
        "balanced",
      );
      expect(keyword.map((chunk) => chunk.text)).toEqual([
        "Renekton is Nasus's brother.",
      ]);
      const ordinary = await index.retrieve(
        "Renekton",
        vector,
        "model-a",
        "balanced",
      );
      expect(ordinary).toHaveLength(2);
      expect(
        ordinary.every((chunk) => !chunk.headingPath.includes("Patch History")),
      ).toBe(true);
      const historical = await index.retrieve(
        "Renekton",
        vector,
        "model-a",
        "balanced",
        undefined,
        true,
      );
      expect(historical).toHaveLength(3);
    });
    it("reports current searchable coverage separately from saved and pending pages", async () => {
      expect(
        (await jobs.coverage("balanced")).find((site) => site.id === siteId),
      ).toMatchObject({ saved: 1, indexed: 0, ready: 0 });
      const page = (await index.page(pageId))!;
      await index.replaceChunks(
        page,
        "balanced",
        chunkDocument(document),
        false,
      );
      expect(
        (await jobs.coverage("balanced")).find((site) => site.id === siteId),
      ).toMatchObject({ saved: 1, indexed: 1, ready: 0 });
      const chunk = (await index.chunk(
        (await pool.query("SELECT id FROM rag_chunks LIMIT 1")).rows[0].id,
      ))!;
      await index.saveEmbedding(chunk, "model-a", vector, false);
      expect(
        (await jobs.coverage("balanced")).find((site) => site.id === siteId),
      ).toMatchObject({ saved: 1, indexed: 1, ready: 1 });
      expect(
        (await jobs.coverage("compact")).find((site) => site.id === siteId),
      ).toMatchObject({ saved: 1, indexed: 0, ready: 0 });
      await pool.query("UPDATE pages SET removed_at=NOW() WHERE id=$1", [
        pageId,
      ]);
      expect(
        (await jobs.coverage("balanced")).find((site) => site.id === siteId),
      ).toMatchObject({ saved: 0, indexed: 0, ready: 0 });
    });
    it("fills missing pages without repeatedly selecting the already indexed sample", async () => {
      const userId = (
        await pool.query(
          "INSERT INTO users(email,password_hash,role) VALUES('index@test.invalid','unused','admin') RETURNING id",
        )
      ).rows[0].id;
      const request = {
        profile: "balanced" as const,
        graph: false,
        limit: 50,
        missingOnly: true,
      };
      expect((await jobs.schedule(request, userId)).scheduled).toBe(1);
      await prepare();
      expect((await jobs.schedule(request, userId)).scheduled).toBe(0);
      expect(
        (await jobs.schedule({ ...request, profile: "compact" }, userId))
          .scheduled,
      ).toBe(1);
      expect(
        (await jobs.schedule({ ...request, missingOnly: false }, userId))
          .scheduled,
      ).toBe(1);
      await pool.query(
        "INSERT INTO document_versions(page_id,version,title,content_blocks,plain_text,content_hash,crawled_at) VALUES($1,2,'Changed','[]','Changed','newhash',NOW())",
        [pageId],
      );
      await pool.query("UPDATE pages SET current_version=2 WHERE id=$1", [
        pageId,
      ]);
      expect((await jobs.schedule(request, userId)).scheduled).toBe(1);
    });
    it("traverses two supported hops, respects site filters and removes unsupported edges", async () => {
      const chunk = await prepare();
      const extraction: GraphExtraction = {
        nodes: [
          {
            type: "Champion",
            name: "Renekton",
            scope: "",
            span: document.blocks[0]!.text,
          },
          {
            type: "Champion",
            name: "Nasus",
            scope: "",
            span: document.blocks[0]!.text,
          },
          {
            type: "Region",
            name: "Shurima",
            scope: "",
            span: document.blocks[0]!.text,
          },
        ],
        edges: [
          {
            type: "RELATED_TO",
            source: 0,
            target: 1,
            properties: { relationship: "brother" },
            span: "Renekton is Nasus's brother.",
          },
          {
            type: "FROM_REGION",
            source: 1,
            target: 2,
            properties: {},
            span: "Nasus is from Shurima.",
          },
        ],
      };
      await graph.saveExtraction(chunk, "model", extraction);
      await graph.saveExtraction(chunk, "model", extraction);
      const seed = (
        await graph.matchNodes("Where is Renekton's brother from?")
      )[0]!;
      const result = await graph.neighborhood([seed.id], 2);
      expect(result.edges).toHaveLength(2);
      expect(result.edges.some((edge) => edge.depth === 2)).toBe(true);
      expect(
        result.edges.every((edge) => edge.evidence[0]!.version === 1),
      ).toBe(true);
      expect(
        (await graph.neighborhood([seed.id], 2, randomUUID())).edges,
      ).toHaveLength(0);
      extraction.nodes.push({
        type: "Champion",
        name: "Sivir",
        scope: "",
        span: "Sivir is from Shurima.",
      });
      extraction.edges.push({
        type: "FROM_REGION",
        source: 3,
        target: 2,
        properties: {},
        span: "Sivir is from Shurima.",
      });
      await graph.saveExtraction(chunk, "model", extraction);
      const nasus = result.nodes.find((node) => node.name === "Nasus")!;
      expect(
        (await graph.neighborhood([nasus.id], 2)).nodes.some(
          (node) => node.name === "Sivir",
        ),
      ).toBe(true);
      const directed = await graph.neighborhood(
        [seed.id],
        2,
        undefined,
        undefined,
        "outgoing",
      );
      expect(directed.edges).toHaveLength(2);
      expect(directed.edges.some((edge) => edge.depth === 2)).toBe(true);
      expect(directed.nodes.some((node) => node.name === "Sivir")).toBe(false);
      await graph.saveExtraction(chunk, "model", { nodes: [], edges: [] });
      expect((await graph.neighborhood([seed.id], 2)).edges).toHaveLength(0);
    });
    it("records durable model failures, permits admin retry and fences older deliveries", async () => {
      const created = await jobs.enqueue({
        kind: "index",
        pageId,
        profile: "balanced",
        graph: true,
      });
      const first = (
        await pool.query(
          "SELECT id FROM outbox_events WHERE payload->>'taskId'=$1",
          [created.id],
        )
      ).rows[0].id;
      await jobs.begin(created.id);
      await jobs.fail(created.id, "Invalid model JSON", true, first);
      expect((await jobs.get(created.id, randomUUID(), true)).status).toBe(
        "failed",
      );
      await jobs.retry(created.id);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS count FROM rag_job_failures WHERE job_id=$1",
            [created.id],
          )
        ).rows[0].count,
      ).toBe(1);
      await jobs.fail(created.id, "Old failure", true, first);
      expect((await jobs.get(created.id, randomUUID(), true)).status).toBe(
        "pending",
      );
    });
    it("makes one model call when concurrent deliveries need the same content hash", async () => {
      const chunk = await prepare();
      await pool.query("DELETE FROM rag_embedding_cache");
      const embed = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          value: [vector],
          usage: { inputTokens: 10, outputTokens: 0, durationMs: 40 },
        };
      });
      const model = {
        identity: async () => ({
          embedding: "new-model",
          generation: "generator",
        }),
        embed,
        generate: vi.fn(),
      };
      const processor = new ProcessAiJob(jobs, index, graph, model, {
        extract: "",
        answer: "",
        rewrite: "",
        grade: "",
      });
      const a = await jobs.enqueue({
        kind: "embed",
        chunkId: chunk.id,
        graph: false,
      });
      const b = await jobs.enqueue({
        kind: "embed",
        chunkId: chunk.id,
        graph: false,
      });
      await Promise.all([processor.execute(a.id), processor.execute(b.id)]);
      expect(embed).toHaveBeenCalledTimes(1);
      expect((await jobs.get(a.id, randomUUID(), true)).status).toBe(
        "completed",
      );
      expect((await jobs.get(b.id, randomUUID(), true)).status).toBe(
        "completed",
      );
    });
    it("re-publishes a missing delivery once and leaves a running processor alone", async () => {
      const created = await jobs.enqueue({
        kind: "index",
        pageId,
        profile: "balanced",
        graph: false,
      });
      await pool.query(
        "UPDATE outbox_events SET published_at=NOW() WHERE payload->>'taskId'=$1",
        [created.id],
      );
      const delivery = (await jobs.unfinishedDeliveries(null)).find(
        (job) => job.id === created.id,
      )!;
      const results = await Promise.all([
        jobs.redeliver(created.id, delivery.deliveryId),
        jobs.redeliver(created.id, delivery.deliveryId),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const latest = (
        await pool.query(
          "SELECT id FROM outbox_events WHERE payload->>'taskId'=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
          [created.id],
        )
      ).rows[0].id;
      await jobs.withLock(`rag-job:${created.id}`, async () => {
        expect(await jobs.redeliver(created.id, latest)).toBe(false);
      });
    });
    it("resolves follow-ups before graph lookup and keeps conversation text out of answer evidence", async () => {
      await prepare();
      const usage = { inputTokens: 1, outputTokens: 1, durationMs: 1 };
      const generate = vi.fn(async (_system: string, input: string) => ({
        value: JSON.parse(input).sources
          ? {
              resolvedQuestion: "Which roles does Nasus have?",
              queries: [{ text: "Nasus roles", siteId: null }],
              relations: ["HAS_ROLE"],
            }
          : { claims: [] },
        usage,
      }));
      const match = vi.spyOn(graph, "matchNodes");
      try {
        const processor = new ProcessAiJob(
          jobs,
          index,
          graph,
          {
            identity: async () => ({
              embedding: "model-a",
              generation: "test",
            }),
            embed: async () => ({ value: [vector], usage }),
            generate,
          },
          { rewrite: "", answer: "", extract: "", grade: "" },
        );
        const job = await jobs.enqueue({
          kind: "ask",
          question: "Which roles does he have?",
          mode: "graph",
          profile: "balanced",
          language: "en",
          history: [
            { question: "Who is Renekton's brother?", answer: "Nasus." },
          ],
        });
        await processor.execute(job.id);
        expect(match).toHaveBeenCalledWith(
          "Which roles does Nasus have?",
          undefined,
        );
        const answerInput = JSON.parse(generate.mock.calls[1]![1]);
        expect(answerInput.answerLanguage).toBe("English");
        expect(answerInput).not.toHaveProperty("history");
        expect(
          (await jobs.get(job.id, randomUUID(), true)).result.resolvedQuestion,
        ).toBe("Which roles does Nasus have?");
      } finally {
        match.mockRestore();
      }
    });
    it("retains a rejected model response and does not call extraction again for the same input", async () => {
      await pool.query(
        "UPDATE pages SET normalized_url='https://example.test/champions/Renekton' WHERE id=$1",
        [pageId],
      );
      const chunk = await prepare();
      const generate = vi.fn(async () => ({
        value: { bad: true },
        usage: { inputTokens: 5, outputTokens: 3, durationMs: 1 },
      }));
      const model = {
        identity: async () => ({
          embedding: "model-a",
          generation: "generator",
        }),
        embed: vi.fn(),
        generate,
      };
      const processor = new ProcessAiJob(jobs, index, graph, model, {
        extract: "",
        answer: "",
        rewrite: "",
        grade: "",
      });
      const a = await jobs.enqueue({ kind: "extract", chunkId: chunk.id });
      const b = await jobs.enqueue({ kind: "extract", chunkId: chunk.id });
      await expect(processor.execute(a.id)).rejects.toThrow(
        "Invalid graph JSON",
      );
      await expect(processor.execute(b.id)).rejects.toThrow(
        "Cached extraction rejection",
      );
      expect(generate).toHaveBeenCalledTimes(1);
      expect(
        (
          await pool.query(
            "SELECT rejection FROM rag_extraction_cache WHERE rejection IS NOT NULL",
          )
        ).rows[0].rejection.response,
      ).toEqual({ bad: true });
    });
  },
);
