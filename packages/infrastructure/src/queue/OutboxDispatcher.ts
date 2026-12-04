import type { Pool } from "pg";
import type { CrawlJobData, IJobQueue } from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

// Publishing precedes marking the event delivered. Replays use the same BullMQ ID.
export class OutboxDispatcher {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
    private readonly _queue: IJobQueue<CrawlJobData>,
  ) {}

  async dispatchBatch(limit = 50): Promise<number> {
    return this._transactions.execute(async (client) => {
      const { rows } = await client.query<{
        id: string;
        payload: CrawlJobData;
      }>(
        `SELECT id, payload FROM outbox_events
         WHERE published_at IS NULL AND event_type = 'crawl.task.created'
         ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      for (const event of rows) {
        await this._queue.enqueue(event.payload, event.id);
        await client.query(
          `UPDATE outbox_events SET published_at = NOW(), attempts = attempts + 1 WHERE id = $1`,
          [event.id],
        );
      }
      return rows.length;
    });
  }

  async pendingCount(): Promise<number> {
    const { rows } = await this._pool.query<{ count: string }>(
      "SELECT count(*) FROM outbox_events WHERE published_at IS NULL",
    );
    return Number(rows[0]?.count ?? 0);
  }
}
