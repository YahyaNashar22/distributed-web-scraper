import type { Pool } from "pg";
import {
  InvalidModelOutput,
  entityKey,
  normalizeName,
  type IKnowledgeGraph,
  type GraphExtraction,
  type StoredChunk,
  type GraphNode,
  type GraphEdge,
  type Subgraph,
} from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

export class PostgresKnowledgeGraph implements IKnowledgeGraph {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}

  async cachedExtraction(model: string, hash: string): Promise<unknown | null> {
    const outcome = (
      await this._pool.query(
        "SELECT extraction,rejection FROM rag_extraction_cache WHERE model=$1 AND content_hash=$2",
        [model, hash],
      )
    ).rows[0];
    if (outcome?.rejection)
      throw new InvalidModelOutput(
        `Cached extraction rejection: ${outcome.rejection.reason}`,
      );
    return outcome?.extraction ?? null;
  }
  async rejectExtraction(
    chunk: StoredChunk,
    model: string,
    response: unknown,
    reason: string,
  ): Promise<void> {
    await this._pool.query(
      "INSERT INTO rag_extraction_cache(model,content_hash,rejection) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
      [
        model,
        chunk.contentHash,
        JSON.stringify({ reason, response: response ?? null }),
      ],
    );
  }
  async saveExtraction(
    chunk: StoredChunk,
    model: string,
    extraction: GraphExtraction,
  ): Promise<void> {
    await this._transactions.execute(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(738204)");
      const current = await client.query(
        "SELECT p.id FROM pages p JOIN document_versions v ON v.page_id=p.id AND v.version=p.current_version JOIN rag_chunks c ON c.version_id=v.id WHERE c.id=$1 AND p.removed_at IS NULL FOR SHARE OF p",
        [chunk.id],
      );
      if (!current.rowCount) return;
      await client.query(
        "INSERT INTO rag_extraction_cache(model,content_hash,extraction) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
        [model, chunk.contentHash, JSON.stringify(extraction)],
      );
      await client.query("DELETE FROM kg_evidence WHERE chunk_id=$1", [
        chunk.id,
      ]);
      const ids: string[] = [];
      for (const node of extraction.nodes) {
        const identity = { ...node };
        if (identity.type === "Item") {
          const itemId = new URL(chunk.sourceUrl).pathname.match(
            /\/items\/(\d+)-/,
          )?.[1];
          identity.scope =
            itemId &&
            normalizeName(String(chunk.extractedFields.name ?? chunk.title)) ===
              normalizeName(node.name)
              ? `id ${itemId}`
              : "unknown";
        }
        if (
          identity.type === "Ability" &&
          !normalizeName(chunk.text).includes(normalizeName(identity.scope))
        )
          throw new InvalidModelOutput(
            "Ability owner must appear in the chunk",
          );
        const key = entityKey(identity);
        const { rows } = await client.query<{ id: string }>(
          "INSERT INTO kg_nodes(type,key,name) VALUES($1,$2,$3) ON CONFLICT(key) DO UPDATE SET key=EXCLUDED.key RETURNING id",
          [node.type, key, node.name],
        );
        const id = rows[0]!.id;
        ids.push(id);
        for (const alias of new Set([
          node.name,
          ...(["Stat", "Role"].includes(node.type)
            ? [key.split(":").at(-1)!]
            : []),
        ]))
          await client.query(
            "INSERT INTO kg_aliases(node_id,alias,normalized) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [id, alias, normalizeName(alias)],
          );
        await client.query(
          "INSERT INTO kg_evidence(node_id,chunk_id,span) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [id, chunk.id, node.span],
        );
      }
      for (const edge of extraction.edges) {
        const { rows } = await client.query<{ id: string }>(
          "INSERT INTO kg_edges(type,source_id,target_id,properties) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(type,source_id,target_id,properties) DO UPDATE SET type=EXCLUDED.type RETURNING id",
          [
            edge.type,
            ids[edge.source],
            ids[edge.target],
            JSON.stringify(edge.properties),
          ],
        );
        await client.query(
          "INSERT INTO kg_evidence(edge_id,chunk_id,span) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [rows[0]!.id, chunk.id, edge.span],
        );
      }
      await client.query("UPDATE rag_chunks SET graph_model=$2 WHERE id=$1", [
        chunk.id,
        model,
      ]);
      await this.prune(client);
    });
  }
  private async prune(client: import("pg").PoolClient) {
    await client.query(
      "DELETE FROM kg_edges e WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.edge_id=e.id)",
    );
    await client.query(
      "DELETE FROM kg_nodes n WHERE NOT EXISTS(SELECT 1 FROM kg_evidence ev WHERE ev.node_id=n.id) AND NOT EXISTS(SELECT 1 FROM kg_edges e WHERE e.source_id=n.id OR e.target_id=n.id)",
    );
  }
  async matchNodes(question: string, siteId?: string): Promise<GraphNode[]> {
    const query = ` ${normalizeName(question)} `;
    return (
      await this._pool.query<GraphNode>(
        `SELECT DISTINCT n.id,n.type,n.key,n.name FROM kg_nodes n JOIN kg_aliases a ON a.node_id=n.id
       JOIN kg_evidence ev ON ev.node_id=n.id JOIN rag_chunks c ON c.id=ev.chunk_id
       JOIN document_versions v ON v.id=c.version_id JOIN pages p ON p.id=v.page_id AND p.current_version=v.version
       WHERE p.removed_at IS NULL AND ($2::uuid IS NULL OR p.site_id=$2)
       AND position(' ' || a.normalized || ' ' in $1)>0 ORDER BY n.name,n.id LIMIT 8`,
        [query, siteId ?? null],
      )
    ).rows;
  }
  async search(query: string, siteId?: string): Promise<GraphNode[]> {
    return (
      await this._pool.query<GraphNode>(
        `SELECT DISTINCT n.id,n.type,n.key,n.name FROM kg_nodes n JOIN kg_aliases a ON a.node_id=n.id
       JOIN kg_evidence ev ON ev.node_id=n.id JOIN rag_chunks c ON c.id=ev.chunk_id JOIN document_versions v ON v.id=c.version_id
       JOIN pages p ON p.id=v.page_id AND p.current_version=v.version
       WHERE p.removed_at IS NULL AND ($2::uuid IS NULL OR p.site_id=$2) AND a.normalized LIKE '%' || $1 || '%'
       ORDER BY n.name,n.id LIMIT 30`,
        [normalizeName(query), siteId ?? null],
      )
    ).rows;
  }
  async neighborhood(
    nodeIds: string[],
    depth: number,
    siteId?: string,
    edgeTypes?: string[],
    direction: "both" | "outgoing" = "both",
  ): Promise<Subgraph> {
    if (!nodeIds.length) return { nodes: [], edges: [], truncated: false };
    const { rows } = await this._pool.query<GraphEdge>(
      `WITH RECURSIVE live AS MATERIALIZED (
         SELECT DISTINCT e.id,e.source_id,e.target_id FROM kg_edges e JOIN kg_evidence ev ON ev.edge_id=e.id
         JOIN rag_chunks c ON c.id=ev.chunk_id JOIN document_versions v ON v.id=c.version_id
         JOIN pages p ON p.id=v.page_id AND p.current_version=v.version
         WHERE p.removed_at IS NULL AND ($3::uuid IS NULL OR p.site_id=$3) AND ($4::text[] IS NULL OR e.type=ANY($4))
       ), walk(node_id,depth,path,edge_id) AS (
         SELECT seed,0,ARRAY[seed],NULL::uuid FROM unnest($1::uuid[]) seed
         UNION ALL
         SELECT CASE WHEN e.source_id=w.node_id THEN e.target_id ELSE e.source_id END,w.depth+1,
           w.path || CASE WHEN e.source_id=w.node_id THEN e.target_id ELSE e.source_id END,e.id
         FROM walk w JOIN LATERAL (SELECT * FROM live WHERE source_id=w.node_id OR ($5='both' AND target_id=w.node_id) ORDER BY id LIMIT 24) e ON TRUE
         WHERE w.depth<$2 AND NOT (CASE WHEN e.source_id=w.node_id THEN e.target_id ELSE e.source_id END=ANY(w.path))
       ), selected AS (SELECT edge_id,min(depth) AS depth FROM walk WHERE edge_id IS NOT NULL GROUP BY edge_id ORDER BY min(depth),edge_id LIMIT 101)
       SELECT e.id,e.type,e.source_id AS source,e.target_id AS target,e.properties,s.depth,
         jsonb_agg(DISTINCT jsonb_build_object('chunkId',c.id,'pageId',p.id,'version',v.version,'sourceUrl',p.normalized_url,'span',ev.span)) AS evidence
       FROM selected s JOIN kg_edges e ON e.id=s.edge_id JOIN kg_evidence ev ON ev.edge_id=e.id
       JOIN rag_chunks c ON c.id=ev.chunk_id JOIN document_versions v ON v.id=c.version_id
       JOIN pages p ON p.id=v.page_id AND p.current_version=v.version
       WHERE p.removed_at IS NULL AND ($3::uuid IS NULL OR p.site_id=$3)
       GROUP BY e.id,s.depth ORDER BY s.depth,e.id`,
      [
        nodeIds,
        Math.max(1, Math.min(3, depth)),
        siteId ?? null,
        edgeTypes?.length ? edgeTypes : null,
        direction,
      ],
    );
    const edges = rows.slice(0, 100);
    const ids = [
      ...new Set([
        ...nodeIds,
        ...edges.flatMap((edge) => [edge.source, edge.target]),
      ]),
    ];
    const nodes = (
      await this._pool.query<GraphNode>(
        "SELECT id,type,key,name FROM kg_nodes WHERE id=ANY($1::uuid[]) ORDER BY name,id",
        [ids],
      )
    ).rows;
    return { nodes, edges, truncated: rows.length > 100 };
  }
  async merges() {
    return (
      await this._pool.query(`WITH mentions AS (
      SELECT DISTINCT ON (n.id,p.id,a.alias) n.id,n.type,n.key,n.name,p.id AS page_id,a.alias,p.normalized_url AS url,v.version,ev.span
      FROM kg_nodes n JOIN kg_aliases a ON a.node_id=n.id JOIN kg_evidence ev ON ev.node_id=n.id
      JOIN rag_chunks c ON c.id=ev.chunk_id JOIN document_versions v ON v.id=c.version_id
      JOIN pages p ON p.id=v.page_id AND p.current_version=v.version
      WHERE p.removed_at IS NULL AND position(a.alias in ev.span)>0 ORDER BY n.id,p.id,a.alias,ev.id
    ), pairs AS (
      SELECT a.id,a.type,a.key,a.name,
      jsonb_build_object('alias',a.alias,'url',a.url,'version',a.version,'span',a.span) AS "left",
      jsonb_build_object('alias',b.alias,'url',b.url,'version',b.version,'span',b.span) AS "right",
      row_number() OVER(PARTITION BY a.id ORDER BY a.page_id,b.page_id,a.alias,b.alias) AS position
      FROM mentions a JOIN mentions b ON a.id=b.id AND a.alias<b.alias AND a.page_id<>b.page_id
    ) SELECT id,type,key,name,"left","right" FROM pairs ORDER BY position,type,name LIMIT 100`)
    ).rows;
  }
}
