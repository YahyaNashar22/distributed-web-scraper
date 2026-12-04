import type { Pool } from "pg";

export interface DocumentQuery {
  siteId?: string | undefined;
  limit: number;
  offset: number;
}

const fields = `p.id,p.normalized_url AS url,p.site_id AS "siteId",s.name AS site,
  p.removed_at AS "removedAt",v.version,v.title,v.content_hash AS "contentHash",v.crawled_at AS "crawledAt"`;
const current = `FROM pages p JOIN sites s ON s.id=p.site_id
  JOIN document_versions v ON v.page_id=p.id AND v.version=p.current_version`;

export class PostgresDocumentRepository {
  constructor(private readonly _pool: Pool) {}

  async list(query: DocumentQuery) {
    return (
      await this._pool.query(
        `SELECT ${fields},count(*) OVER()::int AS total ${current}
      WHERE ($1::uuid IS NULL OR p.site_id=$1) ORDER BY v.crawled_at DESC,p.id LIMIT $2 OFFSET $3`,
        [query.siteId ?? null, query.limit, query.offset],
      )
    ).rows;
  }

  async findById(id: string, version?: number) {
    const { rows } = await this._pool.query(
      `SELECT ${fields},v.content_blocks AS blocks,v.extracted_fields AS "extractedFields",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('url',target_url,'text',link_text) ORDER BY target_url,link_text) FROM page_links WHERE document_version_id=v.id),'[]'::jsonb) AS links
      FROM pages p JOIN sites s ON s.id=p.site_id JOIN document_versions v ON v.page_id=p.id
      WHERE p.id=$1 AND v.version=COALESCE($2,p.current_version)`,
      [id, version ?? null],
    );
    return rows[0] ?? null;
  }

  async versions(id: string) {
    return (
      await this._pool.query(
        'SELECT version,title,content_hash AS "contentHash",crawled_at AS "crawledAt" FROM document_versions WHERE page_id=$1 ORDER BY version DESC',
        [id],
      )
    ).rows;
  }

  async raw(id: string) {
    const { rows } = await this._pool.query(
      `SELECT r.status_code AS "statusCode",r.html,r.headers,r.duration_ms AS "durationMs",r.fetched_at AS "fetchedAt"
      FROM raw_fetches r JOIN crawl_tasks t ON t.id=r.task_id JOIN crawls c ON c.id=t.crawl_id
      JOIN pages p ON p.normalized_url=t.normalized_url AND p.site_id=c.site_id
      WHERE p.id=$1 ORDER BY r.fetched_at DESC LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async search(q: string, query: DocumentQuery) {
    return (
      await this._pool.query(
        `SELECT ${fields},count(*) OVER()::int AS total,
      ts_headline('english',v.plain_text,websearch_to_tsquery('english',$1),
        'StartSel=⟦,StopSel=⟧,MaxWords=35,MinWords=15') AS snippet,
      ts_rank(v.search_vector,websearch_to_tsquery('english',$1)) AS rank ${current}
      WHERE v.search_vector @@ websearch_to_tsquery('english',$1) AND p.removed_at IS NULL
      AND ($2::uuid IS NULL OR p.site_id=$2)
      ORDER BY rank DESC,p.id LIMIT $3 OFFSET $4`,
        [q, query.siteId ?? null, query.limit, query.offset],
      )
    ).rows;
  }
}
