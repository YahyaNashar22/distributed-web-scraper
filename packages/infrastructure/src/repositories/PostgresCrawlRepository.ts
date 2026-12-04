import type { Pool } from "pg";

import {
  ApplicationError,
  normalizeUrl,
  type ICrawl,
  type CrawlMode,
  type CrawlStatus,
  type ICrawlRepository,
  type IStartCrawlInput,
} from "@scraper/application";

import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

interface ICrawlRow {
  id: string;
  site_id: string;
  mode: CrawlMode;
  status: CrawlStatus;
  max_pages: number;
  max_depth: number;
  created_at: Date;
}

interface ISiteRow {
  id: string;
  hostname: string;
  seed_url: string;
  enabled: boolean;
}

interface TaskRow {
  id: string;
}

export class PostgresCrawlRepository implements ICrawlRepository {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}

  public async create(input: IStartCrawlInput): Promise<ICrawl> {
    try {
      return await this._transactions.execute(async (client) => {
        const siteResult = await client.query<ISiteRow>(
          `
                        SELECT id, hostname, seed_url, enabled
                        FROM sites
                        WHERE id = $1
                        FOR SHARE 
                        `,
          [input.siteId],
        );
        const site = siteResult.rows[0];

        if (!site || !site.enabled) {
          throw new ApplicationError("NOT_FOUND", "Approved site not found");
        }

        const seedUrl = normalizeUrl(site.seed_url);

        if (new URL(seedUrl).hostname !== site.hostname) {
          throw new ApplicationError(
            "VALIDATION_ERROR",
            "Invalid site seed hostname",
          );
        }

        const crawlResult = await client.query<ICrawlRow>(
          `
                        INSERT INTO crawls(
                        site_id,
                        mode,
                        max_pages,
                        max_depth
                        )
                        VALUES ($1, $2, $3, $4)
                        RETURNING *
                        `,
          [input.siteId, input.mode, input.maxPages, input.maxDepth],
        );

        const crawl = crawlResult.rows[0];

        if (!crawl) {
          throw new Error("Failed to create crawl");
        }

        const taskResult = await client.query<TaskRow>(
          `
                        INSERT INTO crawl_tasks (
                        crawl_id,
                        normalized_url,
                        depth
                        )
                        VALUES ($1, $2, 0)
                        RETURNING id
                        `,
          [crawl.id, seedUrl],
        );

        const task = taskResult.rows[0];

        if (!task) {
          throw new Error("Failed to create crawl task");
        }

        await client.query(
          `
                        INSERT INTO outbox_events (
                        event_type,
                        payload
                        )
                        VALUES ($1, $2::jsonb)
                        `,
          [
            "crawl.task.created",
            JSON.stringify({
              taskId: task.id,
            }),
          ],
        );

        // Revisit known URLs even if a changed index page no longer links to them.
        if (input.mode === "incremental" && input.maxPages > 1) {
          await client.query(
            `WITH inserted AS (
               INSERT INTO crawl_tasks(crawl_id, normalized_url, depth)
               SELECT $1, normalized_url, 0 FROM pages
               WHERE site_id=$2 AND normalized_url<>$3
               ORDER BY normalized_url LIMIT $4
               ON CONFLICT DO NOTHING RETURNING id
             ) INSERT INTO outbox_events(event_type,payload)
               SELECT 'crawl.task.created',jsonb_build_object('taskId',id) FROM inserted`,
            [crawl.id, input.siteId, seedUrl, input.maxPages - 1],
          );
        }
        return this.mapRow(crawl);
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error &&
        error.constraint === "idx_one_active_crawl_per_site"
      ) {
        throw new ApplicationError(
          "CONFLICT",
          "This site already has an active crawl",
        );
      }

      throw error;
    }
  }

  public async findById(id: string): Promise<ICrawl | null> {
    const result = await this._pool.query<ICrawlRow>(
      `
            SELECT * FROM crawls WHERE id = $1
            `,
      [id],
    );

    const row = result.rows[0];

    return row ? this.mapRow(row) : null;
  }

  private mapRow(row: ICrawlRow): ICrawl {
    return {
      id: row.id,
      siteId: row.site_id,
      mode: row.mode,
      status: row.status,
      maxPages: row.max_pages,
      maxDepth: row.max_depth,
      createdAt: row.created_at,
    };
  }
}
