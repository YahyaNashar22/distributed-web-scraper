import type { Pool, PoolClient } from "pg";
import {
  ApplicationError,
  calculateContentHash,
  normalizeUrl,
  type CrawlTaskContext,
  type ICrawlTaskRepository,
  type IFetchResult,
  type ExtractedDocument,
} from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

export class PostgresCrawlTaskRepository implements ICrawlTaskRepository {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}

  async begin(taskId: string): Promise<CrawlTaskContext | null> {
    return this._transactions.execute(async (client) => {
      const crawlId = await this.lockCrawl(client, taskId);
      if (!crawlId) return null;
      const { rows } = await client.query<{ context: CrawlTaskContext }>(
        `SELECT jsonb_build_object(
           'task', jsonb_build_object('id', t.id, 'crawlId', t.crawl_id, 'normalizedUrl', t.normalized_url, 'depth', t.depth, 'status', t.status, 'attempts', t.attempts + 1),
           'crawl', jsonb_build_object('id', c.id, 'siteId', c.site_id, 'mode', c.mode, 'status', c.status, 'maxPages', c.max_pages, 'maxDepth', c.max_depth, 'createdAt', c.created_at),
           'site', jsonb_build_object('id', s.id, 'name', s.name, 'hostname', s.hostname, 'seedUrl', s.seed_url, 'fetchStrategy', s.fetch_strategy, 'requestsPerSecond', s.requests_per_second, 'enabled', s.enabled, 'contentSelector', s.content_selector, 'fieldSelectors', s.field_selectors, 'linkPattern', s.link_pattern, 'readySelector', s.ready_selector, 'resourceHosts', s.resource_hosts),
           'etag', CASE WHEN p.current_version > 0 THEN p.etag END,
           'lastModified', CASE WHEN p.current_version > 0 THEN p.last_modified END
         ) AS context
         FROM crawl_tasks t JOIN crawls c ON c.id=t.crawl_id JOIN sites s ON s.id=c.site_id
         LEFT JOIN pages p ON p.site_id=s.id AND p.normalized_url=t.normalized_url
         WHERE t.id=$1 AND t.status IN ('pending','queued','processing') AND c.status IN ('pending','running')`,
        [taskId],
      );
      const context = rows[0]?.context;
      if (!context) return null;
      if (!context.site.enabled)
        throw new ApplicationError(
          "FORBIDDEN",
          "This source is disabled. The page was not fetched.",
        );
      context.crawl.createdAt = new Date(context.crawl.createdAt);
      await client.query(
        "UPDATE crawl_tasks SET status='processing', attempts=attempts+1 WHERE id=$1",
        [taskId],
      );
      await client.query(
        "UPDATE crawls SET status='running', started_at=COALESCE(started_at,NOW()) WHERE id=$1",
        [crawlId],
      );
      return context;
    });
  }

  async recordFetch(
    context: CrawlTaskContext,
    result: IFetchResult,
  ): Promise<void> {
    await this._pool.query(
      `INSERT INTO raw_fetches(task_id,status_code,html,headers,duration_ms,fetched_at)
       SELECT id,$2,$3,$4::jsonb,$5,$6 FROM crawl_tasks WHERE id=$1 AND status='processing'
       ON CONFLICT(task_id) DO UPDATE SET status_code=EXCLUDED.status_code,html=EXCLUDED.html,
       headers=EXCLUDED.headers,duration_ms=EXCLUDED.duration_ms,fetched_at=EXCLUDED.fetched_at`,
      [
        context.task.id,
        result.statusCode,
        result.html,
        JSON.stringify(result.headers),
        result.durationMs,
        result.fetchedAt,
      ],
    );
  }

  async complete(
    context: CrawlTaskContext,
    result: IFetchResult,
    document: ExtractedDocument | null,
  ): Promise<void> {
    await this._transactions.execute(async (client) => {
      await this.lockCrawl(client, context.task.id);
      if (!(await this.isOpen(client, context.task.id))) return;
      const { rows } = await client.query<{
        id: string;
        current_version: number;
      }>(
        `INSERT INTO pages(site_id,normalized_url,last_fetched_at,etag,last_modified,removed_at)
         VALUES($1,$2,$3,$4,$5,CASE WHEN $6 IN (404,410) THEN NOW() END)
         ON CONFLICT(site_id,normalized_url) DO UPDATE SET last_fetched_at=EXCLUDED.last_fetched_at,
         etag=CASE WHEN $6=304 THEN COALESCE(EXCLUDED.etag,pages.etag) ELSE EXCLUDED.etag END,
         last_modified=CASE WHEN $6=304 THEN COALESCE(EXCLUDED.last_modified,pages.last_modified) ELSE EXCLUDED.last_modified END,
         removed_at=CASE WHEN $6 IN (404,410) THEN NOW() ELSE NULL END RETURNING id,current_version`,
        [
          context.site.id,
          context.task.normalizedUrl,
          result.fetchedAt,
          result.headers.etag ?? null,
          result.headers["last-modified"] ?? null,
          result.statusCode,
        ],
      );
      const page = rows[0]!;
      await client.query("UPDATE raw_fetches SET page_id=$2 WHERE task_id=$1", [
        context.task.id,
        page.id,
      ]);
      if (document) {
        const hash = calculateContentHash(document);
        const previous = await client.query<{ content_hash: string }>(
          "SELECT content_hash FROM document_versions WHERE page_id=$1 AND version=$2",
          [page.id, page.current_version],
        );
        if (previous.rows[0]?.content_hash !== hash) {
          const version = page.current_version + 1;
          const plainText = document.blocks
            .map((block) =>
              block.type === "list"
                ? block.items.join(" ")
                : block.type === "table"
                  ? [...block.headers, ...block.rows.flat()].join(" ")
                  : block.text,
            )
            .join("\n");
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO document_versions(page_id,version,title,content_blocks,extracted_fields,plain_text,content_hash,crawled_at)
             VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8) RETURNING id`,
            [
              page.id,
              version,
              document.title,
              JSON.stringify(document.blocks),
              JSON.stringify(document.extractedFields),
              plainText,
              hash,
              result.fetchedAt,
            ],
          );
          await client.query(
            "UPDATE pages SET current_version=$2 WHERE id=$1",
            [page.id, version],
          );
          await client.query(
            `INSERT INTO page_links(document_version_id,target_url,link_text)
             SELECT $1,link->>'url',link->>'text' FROM jsonb_array_elements($2::jsonb) link ON CONFLICT DO NOTHING`,
            [inserted.rows[0]!.id, JSON.stringify(document.links)],
          );
        }
      }
      let links = document?.links.map((link) => link.url) ?? [];
      if (result.statusCode === 304) {
        const saved = await client.query<{ target_url: string }>(
          `SELECT l.target_url FROM page_links l JOIN document_versions v ON v.id=l.document_version_id WHERE v.page_id=$1 AND v.version=$2`,
          [page.id, page.current_version],
        );
        links = saved.rows.map((row) => row.target_url);
      }
      await this.discover(client, context, links);
      await client.query(
        "UPDATE crawl_tasks SET status='completed',last_error=NULL,completed_at=NOW() WHERE id=$1",
        [context.task.id],
      );
      await this.settleCrawl(client, context.crawl.id);
    });
  }

  async skip(context: CrawlTaskContext, reason: string): Promise<void> {
    await this._transactions.execute(async (client) => {
      await this.lockCrawl(client, context.task.id);
      await client.query(
        "UPDATE crawl_tasks SET status='skipped',last_error=$2,completed_at=NOW() WHERE id=$1 AND status IN ('pending','queued','processing')",
        [context.task.id, reason],
      );
      await this.settleCrawl(client, context.crawl.id);
    });
  }

  async fail(
    taskId: string,
    reason: string,
    terminal: boolean,
    deliveryId?: string,
  ): Promise<void> {
    await this._transactions.execute(async (client) => {
      const crawlId = await this.lockCrawl(client, taskId);
      if (!crawlId || !(await this.isOpen(client, taskId))) return;
      if (deliveryId) {
        const latest = await client.query<{ id: string }>(
          "SELECT id FROM outbox_events WHERE payload->>'taskId'=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
          [taskId],
        );
        if (latest.rows[0]?.id !== deliveryId) return;
      }
      await client.query(
        "UPDATE crawl_tasks SET status=$2,last_error=$3,completed_at=CASE WHEN $2='failed' THEN NOW() END WHERE id=$1",
        [taskId, terminal ? "failed" : "queued", reason.slice(0, 4000)],
      );
      if (terminal) {
        await client.query(
          `INSERT INTO dead_letters(task_id,url,last_error,attempts) SELECT id,normalized_url,last_error,attempts FROM crawl_tasks WHERE id=$1 ON CONFLICT DO NOTHING`,
          [taskId],
        );
        await this.settleCrawl(client, crawlId);
      }
    });
  }

  private async lockCrawl(
    client: PoolClient,
    taskId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      "SELECT c.id FROM crawls c JOIN crawl_tasks t ON t.crawl_id=c.id WHERE t.id=$1 FOR UPDATE OF c",
      [taskId],
    );
    return rows[0]?.id ?? null;
  }

  private async isOpen(client: PoolClient, taskId: string): Promise<boolean> {
    const { rows } = await client.query(
      "SELECT id FROM crawl_tasks WHERE id=$1 AND status IN ('pending','queued','processing')",
      [taskId],
    );
    return rows.length > 0;
  }

  private async discover(
    client: PoolClient,
    context: CrawlTaskContext,
    links: string[],
  ) {
    if (context.task.depth >= context.crawl.maxDepth) return;
    const pattern = context.site.linkPattern
      ? new RegExp(context.site.linkPattern)
      : null;
    const urls = new Set<string>();
    for (const link of links) {
      try {
        const normalized = normalizeUrl(link);
        const url = new URL(normalized);
        if (
          url.origin === new URL(context.site.seedUrl).origin &&
          (!pattern || pattern.test(url.pathname + url.search))
        )
          urls.add(normalized);
      } catch {
        /* Non-HTTP links cannot become crawl tasks. */
      }
    }
    const count = await client.query<{ count: string }>(
      "SELECT count(*) FROM crawl_tasks WHERE crawl_id=$1",
      [context.crawl.id],
    );
    let remaining = context.crawl.maxPages - Number(count.rows[0]!.count);
    for (const url of urls) {
      if (remaining <= 0) break;
      const inserted = await client.query<{ id: string }>(
        "INSERT INTO crawl_tasks(crawl_id,normalized_url,depth) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
        [context.crawl.id, url, context.task.depth + 1],
      );
      if (inserted.rows[0]) {
        remaining--;
        await client.query(
          "INSERT INTO outbox_events(event_type,payload) VALUES('crawl.task.created',$1::jsonb)",
          [JSON.stringify({ taskId: inserted.rows[0].id })],
        );
      }
    }
  }

  private async settleCrawl(client: PoolClient, crawlId: string) {
    await client.query(
      `UPDATE crawls SET status=CASE WHEN EXISTS(SELECT 1 FROM crawl_tasks WHERE crawl_id=$1 AND status='failed') THEN 'failed' ELSE 'completed' END,completed_at=NOW()
       WHERE id=$1 AND status IN ('pending','running') AND NOT EXISTS(SELECT 1 FROM crawl_tasks WHERE crawl_id=$1 AND status IN ('pending','queued','processing'))`,
      [crawlId],
    );
  }
}
