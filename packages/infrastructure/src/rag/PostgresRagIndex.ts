import type { Pool } from "pg";
import {
  reciprocalRankFusion,
  type IRagIndex,
  type IndexedPage,
  type DocumentChunk,
  type ChunkProfile,
  type StoredChunk,
} from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

export const chunkFields = `c.id,p.id AS "pageId",v.id AS "versionId",v.version,p.normalized_url AS "sourceUrl",p.site_id AS "siteId",
 c.profile,v.title,c.text,c.heading_path AS "headingPath",c.content_hash AS "contentHash",v.extracted_fields AS "extractedFields"`;
export const currentChunks = `FROM rag_chunks c JOIN document_versions v ON v.id=c.version_id
 JOIN pages p ON p.id=v.page_id AND p.current_version=v.version AND p.removed_at IS NULL`;
export class PostgresRagIndex implements IRagIndex {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
    private readonly _maxDistance = 0.6,
  ) {}
  async sources(profile: ChunkProfile, siteId?: string) {
    return (
      await this._pool.query<{ id: string; name: string; hostname: string }>(
        `SELECT DISTINCT s.id,s.name,s.hostname ${currentChunks} JOIN sites s ON s.id=p.site_id WHERE c.profile=$1 AND c.embedding_model IS NOT NULL AND ($2::uuid IS NULL OR s.id=$2) ORDER BY s.hostname`,
        [profile, siteId ?? null],
      )
    ).rows;
  }

  async removePage(pageId: string): Promise<void> {
    await this._transactions.execute(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(738204)");
      await client.query(
        "DELETE FROM rag_chunks c USING document_versions v,pages p WHERE c.version_id=v.id AND v.page_id=p.id AND p.id=$1 AND p.removed_at IS NOT NULL",
        [pageId],
      );
      await client.query(
        "DELETE FROM kg_edges e WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.edge_id=e.id)",
      );
      await client.query(
        "DELETE FROM kg_nodes n WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.node_id=n.id) AND NOT EXISTS(SELECT 1 FROM kg_edges e WHERE e.source_id=n.id OR e.target_id=n.id)",
      );
    });
  }

  async page(id: string): Promise<IndexedPage | null> {
    const { rows } = await this._pool.query<IndexedPage>(
      `SELECT p.id AS "pageId",v.id AS "versionId",v.version,p.normalized_url AS "sourceUrl",p.site_id AS "siteId",
       v.title,v.content_blocks AS blocks,v.extracted_fields AS "extractedFields",'[]'::jsonb AS links
       FROM pages p JOIN document_versions v ON v.page_id=p.id AND v.version=p.current_version WHERE p.id=$1 AND p.removed_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }
  async replaceChunks(
    page: IndexedPage,
    profile: ChunkProfile,
    chunks: DocumentChunk[],
    graph: boolean,
  ): Promise<number> {
    return this._transactions.execute(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(738204)");
      const current = await client.query(
        "SELECT id FROM pages WHERE id=$1 AND current_version=$2 AND removed_at IS NULL FOR UPDATE",
        [page.pageId, page.version],
      );
      if (!current.rowCount) return 0;
      const existing = await client.query<{
        ordinal: number;
        content_hash: string;
      }>(
        "SELECT ordinal,content_hash FROM rag_chunks WHERE version_id=$1 AND profile=$2 ORDER BY ordinal",
        [page.versionId, profile],
      );
      if (
        existing.rows.length &&
        (existing.rows.length !== chunks.length ||
          existing.rows.some(
            (row, i) => row.content_hash !== chunks[i]?.contentHash,
          ))
      ) {
        await client.query(
          "DELETE FROM rag_chunks WHERE version_id=$1 AND profile=$2",
          [page.versionId, profile],
        );
      }
      await client.query(
        "DELETE FROM rag_chunks c USING document_versions v WHERE c.version_id=v.id AND v.page_id=$1 AND c.profile=$2 AND c.version_id<>$3",
        [page.pageId, profile, page.versionId],
      );
      await client.query(
        `INSERT INTO rag_indexes(page_id,profile,version_id,graph_enabled) VALUES($1,$2,$3,$4)
        ON CONFLICT(page_id,profile) DO UPDATE SET version_id=EXCLUDED.version_id,graph_enabled=EXCLUDED.graph_enabled,updated_at=NOW()`,
        [page.pageId, profile, page.versionId, graph],
      );
      for (const chunk of chunks) {
        const { rows } = await client.query<{
          id: string;
          embedding_model: string | null;
          graph_model: string | null;
        }>(
          `INSERT INTO rag_chunks(version_id,profile,ordinal,text,heading_path,content_hash) VALUES($1,$2,$3,$4,$5::jsonb,$6)
           ON CONFLICT(version_id,profile,ordinal) DO UPDATE SET text=EXCLUDED.text RETURNING id,embedding_model,graph_model`,
          [
            page.versionId,
            profile,
            chunk.ordinal,
            chunk.text,
            JSON.stringify(chunk.headingPath),
            chunk.contentHash,
          ],
        );
        const saved = rows[0]!;
        // Replays use the caches, and changing a model is resolved by the worker.
        await client.query("INSERT INTO rag_jobs(payload) VALUES($1::jsonb)", [
          JSON.stringify({ kind: "embed", chunkId: saved.id, graph }),
        ]);
      }
      await client.query(
        "DELETE FROM kg_edges e WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.edge_id=e.id)",
      );
      await client.query(
        "DELETE FROM kg_nodes n WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.node_id=n.id) AND NOT EXISTS(SELECT 1 FROM kg_edges e WHERE e.source_id=n.id OR e.target_id=n.id)",
      );
      return chunks.length;
    });
  }
  async chunk(id: string): Promise<StoredChunk | null> {
    return (
      (
        await this._pool.query<StoredChunk>(
          `SELECT ${chunkFields} ${currentChunks} WHERE c.id=$1`,
          [id],
        )
      ).rows[0] ?? null
    );
  }
  async cachedEmbedding(model: string, hash: string): Promise<number[] | null> {
    const { rows } = await this._pool.query<{ embedding: string }>(
      "SELECT embedding::text FROM rag_embedding_cache WHERE model=$1 AND content_hash=$2",
      [model, hash],
    );
    return rows[0] ? (JSON.parse(rows[0].embedding) as number[]) : null;
  }
  async saveEmbedding(
    chunk: StoredChunk,
    model: string,
    vector: number[],
    graph: boolean,
  ): Promise<void> {
    await this._transactions.execute(async (client) => {
      await client.query(
        `INSERT INTO rag_embedding_cache(model,content_hash,embedding) VALUES($1,$2,$3::public.vector) ON CONFLICT DO NOTHING`,
        [model, chunk.contentHash, JSON.stringify(vector)],
      );
      const saved = await client.query(
        "UPDATE rag_chunks SET embedding_model=$2 WHERE id=$1 RETURNING graph_model",
        [chunk.id, model],
      );
      if (saved.rowCount && graph)
        await client.query("INSERT INTO rag_jobs(payload) VALUES($1::jsonb)", [
          JSON.stringify({ kind: "extract", chunkId: chunk.id }),
        ]);
    });
  }
  async evidenceChunks(ids: string[], siteId?: string): Promise<StoredChunk[]> {
    return (
      await this._pool.query<StoredChunk>(
        `SELECT ${chunkFields} ${currentChunks} WHERE c.id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR p.site_id=$2) ORDER BY array_position($1::uuid[],c.id)`,
        [ids, siteId ?? null],
      )
    ).rows;
  }
  async retrieve(
    question: string,
    vector: number[],
    model: string,
    profile: ChunkProfile,
    siteId?: string,
    includeHistory = false,
  ) {
    const [keywords, semantic] = await Promise.all([
      this._pool.query<StoredChunk>(
        `SELECT ${chunkFields} ${currentChunks}
        WHERE c.profile=$2 AND ($3::uuid IS NULL OR p.site_id=$3) AND c.embedding_model=$4
        AND ($5 OR c.heading_path::text !~* '"(patch|version) history"')
        AND (c.search_vector @@ websearch_to_tsquery('simple',$1) OR to_tsvector('english',c.text) @@ websearch_to_tsquery('english',$1))
        ORDER BY GREATEST(ts_rank(c.search_vector,websearch_to_tsquery('simple',$1)),ts_rank(to_tsvector('english',c.text),websearch_to_tsquery('english',$1))) DESC,c.id LIMIT 20`,
        [question, profile, siteId ?? null, model, includeHistory],
      ),
      this._pool.query<StoredChunk & { distance: number }>(
        `SELECT ${chunkFields},ec.embedding OPERATOR(public.<=>) $1::public.vector AS distance ${currentChunks}
        JOIN rag_embedding_cache ec ON ec.content_hash=c.content_hash AND ec.model=c.embedding_model
        WHERE c.embedding_model=$2 AND c.profile=$3 AND ($4::uuid IS NULL OR p.site_id=$4)
        AND ($6 OR c.heading_path::text !~* '"(patch|version) history"')
        AND ec.embedding OPERATOR(public.<=>) $1::public.vector < $5
        ORDER BY ec.embedding OPERATOR(public.<=>) $1::public.vector,c.id LIMIT 20`,
        [
          JSON.stringify(vector),
          model,
          profile,
          siteId ?? null,
          this._maxDistance,
          includeHistory,
        ],
      ),
    ]);
    return reciprocalRankFusion(keywords.rows, semantic.rows);
  }
}
