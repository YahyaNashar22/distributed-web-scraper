import type { Pool } from "pg";
import { ApplicationError } from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

const progress = `SELECT c.id,c.site_id AS "siteId",c.mode,c.status,c.max_pages AS "maxPages",c.max_depth AS "maxDepth",
  c.created_at AS "createdAt",c.started_at AS "startedAt",c.completed_at AS "completedAt",s.name AS site,
  count(t.id)::int AS total,
  count(t.id) FILTER(WHERE t.status='completed')::int AS completed,
  count(t.id) FILTER(WHERE t.status='failed')::int AS failed,
  count(t.id) FILTER(WHERE t.status='skipped')::int AS skipped,
  count(t.id) FILTER(WHERE t.status='processing')::int AS processing
  FROM crawls c JOIN sites s ON s.id=c.site_id LEFT JOIN crawl_tasks t ON t.crawl_id=c.id`;

export class PostgresCrawlMonitor {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}
  async list(limit: number, offset: number) {
    return (
      await this._pool.query(
        `${progress} GROUP BY c.id,s.name ORDER BY c.created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset],
      )
    ).rows;
  }
  async findById(id: string) {
    const { rows } = await this._pool.query(
      `${progress} WHERE c.id=$1 GROUP BY c.id,s.name`,
      [id],
    );
    if (!rows[0]) return null;
    const errors = await this._pool.query(
      "SELECT normalized_url AS url,status,attempts,last_error AS error FROM crawl_tasks WHERE crawl_id=$1 AND last_error IS NOT NULL ORDER BY created_at DESC LIMIT 100",
      [id],
    );
    return { ...rows[0], errors: errors.rows };
  }
  async deadLetters(limit: number, offset: number) {
    return (
      await this._pool.query(
        `SELECT id,task_id AS "taskId",url,last_error AS error,attempts,created_at AS "createdAt",count(*) OVER()::int AS total FROM dead_letters WHERE retried_at IS NULL ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset],
      )
    ).rows;
  }
  async retry(id: string) {
    try {
      return await this._transactions.execute(async (client) => {
        const { rows } = await client.query<{
          task_id: string;
          crawl_id: string;
          enabled: boolean;
        }>(
          "SELECT d.task_id,t.crawl_id,s.enabled FROM dead_letters d JOIN crawl_tasks t ON t.id=d.task_id JOIN crawls c ON c.id=t.crawl_id JOIN sites s ON s.id=c.site_id WHERE d.id=$1 AND d.retried_at IS NULL FOR UPDATE OF c FOR SHARE OF s",
          [id],
        );
        const row = rows[0];
        if (!row)
          throw new ApplicationError("NOT_FOUND", "Open dead letter not found");
        if (!row.enabled)
          throw new ApplicationError(
            "FORBIDDEN",
            "This source is disabled. Its jobs cannot be retried.",
          );
        // Recheck under the crawl lock so simultaneous retries enqueue only once.
        const updated = await client.query(
          "UPDATE dead_letters SET retried_at=NOW() WHERE id=$1 AND retried_at IS NULL RETURNING id",
          [id],
        );
        if (!updated.rowCount)
          throw new ApplicationError("CONFLICT", "Job was already retried");
        await client.query(
          "UPDATE crawls SET status='running',completed_at=NULL WHERE id=$1",
          [row.crawl_id],
        );
        await client.query(
          "UPDATE crawl_tasks SET status='pending',last_error=NULL,completed_at=NULL WHERE id=$1",
          [row.task_id],
        );
        await client.query(
          "INSERT INTO outbox_events(event_type,payload) VALUES('crawl.task.created',$1::jsonb)",
          [JSON.stringify({ taskId: row.task_id })],
        );
        return { taskId: row.task_id, crawlId: row.crawl_id };
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      )
        throw new ApplicationError(
          "CONFLICT",
          "Finish the active crawl for this site before retrying an older crawl",
        );
      throw error;
    }
  }
}
