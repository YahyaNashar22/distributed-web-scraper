import type { Pool } from "pg";
import {
  ApplicationError,
  type AiJob,
  type AiPayload,
  type IRagJobs,
  type ModelUsage,
  type ChunkProfile,
} from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

export class PostgresRagJobs implements IRagJobs {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}

  async withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const client = await this._pool.connect();
    try {
      // Session lock, not a transaction: model calls never hold a DB transaction open.
      await client.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [
        key,
      ]);
      return await work();
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
        key,
      ]);
      client.release();
    }
  }
  async enqueue(payload: AiPayload, userId?: string) {
    const { rows } = await this._pool.query(
      "INSERT INTO rag_jobs(payload,created_by) VALUES($1::jsonb,$2) RETURNING id,status",
      [JSON.stringify(payload), userId ?? null],
    );
    return rows[0] as { id: string; status: string };
  }
  async schedule(
    input: {
      profile: ChunkProfile;
      graph: boolean;
      pageIds?: string[] | undefined;
      siteId?: string | undefined;
      limit: number;
      missingOnly?: boolean;
    },
    userId: string,
  ) {
    return this._transactions.execute(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT p.id FROM pages p JOIN sites s ON s.id=p.site_id
         WHERE p.current_version>0 AND p.removed_at IS NULL AND s.enabled
         AND ($1::uuid IS NULL OR p.site_id=$1) AND ($2::uuid[] IS NULL OR p.id=ANY($2))
         AND (NOT $4 OR NOT EXISTS(SELECT 1 FROM rag_indexes i JOIN document_versions v ON v.id=i.version_id WHERE i.page_id=p.id AND i.profile=$5 AND v.version=p.current_version))
         ORDER BY p.id LIMIT $3`,
        [
          input.siteId ?? null,
          input.pageIds ?? null,
          input.limit,
          input.missingOnly ?? false,
          input.profile,
        ],
      );
      for (const row of rows)
        await client.query(
          `INSERT INTO rag_jobs(payload,created_by) VALUES($1::jsonb,$2)`,
          [
            JSON.stringify({
              kind: "index",
              pageId: row.id,
              profile: input.profile,
              graph: input.graph,
            }),
            userId,
          ],
        );
      return {
        scheduled: rows.length,
        profile: input.profile,
        graph: input.graph,
      };
    });
  }
  async begin(id: string): Promise<AiJob | null> {
    const { rows } = await this._pool.query<AiJob>(
      `UPDATE rag_jobs SET status='processing',stage='preparing',attempts=attempts+1,last_error=NULL
       WHERE id=$1 AND status IN ('pending','processing') RETURNING id,payload,status,attempts,created_by AS "createdBy"`,
      [id],
    );
    return rows[0] ?? null;
  }
  async complete(id: string, result: unknown): Promise<void> {
    await this._pool.query(
      "UPDATE rag_jobs SET status='completed',stage='completed',result=$2::jsonb,completed_at=NOW(),last_error=NULL WHERE id=$1 AND status='processing'",
      [id, JSON.stringify(result)],
    );
  }
  async progress(id: string, stage: string): Promise<void> {
    await this._pool.query(
      "UPDATE rag_jobs SET stage=$2 WHERE id=$1 AND status='processing'",
      [id, stage],
    );
  }
  async fail(
    id: string,
    reason: string,
    terminal: boolean,
    deliveryId?: string,
  ): Promise<void> {
    await this._pool.query(
      `WITH failed AS (UPDATE rag_jobs SET status=$2,stage=CASE WHEN $2='failed' THEN 'failed' ELSE 'queued' END,last_error=$3,completed_at=CASE WHEN $2='failed' THEN NOW() END
       WHERE id=$1 AND status IN ('pending','processing') AND ($4::uuid IS NULL OR $4=(
         SELECT id FROM outbox_events WHERE event_type='rag.job.created' AND payload->>'taskId'=$1::text ORDER BY created_at DESC,id DESC LIMIT 1)) RETURNING id,attempts)
       INSERT INTO rag_job_failures(job_id,attempt,delivery_id,reason,terminal) SELECT id,attempts,$4,$3,$5 FROM failed`,
      [
        id,
        terminal ? "failed" : "pending",
        reason.slice(0, 4000),
        deliveryId ?? null,
        terminal,
      ],
    );
  }
  async retry(id: string) {
    return this._transactions.execute(async (client) => {
      const conversationId = (
        await client.query("SELECT conversation_id FROM rag_jobs WHERE id=$1", [
          id,
        ])
      ).rows[0]?.conversation_id;
      if (conversationId) {
        await client.query(
          "SELECT id FROM rag_conversations WHERE id=$1 FOR UPDATE",
          [conversationId],
        );
        const active = await client.query(
          "SELECT id FROM rag_jobs WHERE conversation_id=$1 AND status IN ('pending','processing')",
          [conversationId],
        );
        if (active.rowCount)
          throw new ApplicationError(
            "CONFLICT",
            "Another question is already running in this conversation",
          );
      }
      const { rowCount } = await client.query(
        "UPDATE rag_jobs SET status='pending',stage='queued',last_error=NULL,completed_at=NULL WHERE id=$1 AND status='failed'",
        [id],
      );
      if (!rowCount)
        throw new ApplicationError(
          "CONFLICT",
          "Only a failed AI job can be retried",
        );
      await client.query(
        "INSERT INTO outbox_events(event_type,payload) VALUES('rag.job.created',jsonb_build_object('taskId',$1::text))",
        [id],
      );
      return { id, status: "pending" };
    });
  }
  async unfinishedDeliveries(
    afterId: string | null,
    limit = 250,
  ): Promise<{ id: string; deliveryId: string }[]> {
    return (
      await this._pool.query<{ id: string; deliveryId: string }>(
        `SELECT j.id,o.id AS "deliveryId" FROM rag_jobs j
      JOIN LATERAL (SELECT id,published_at FROM outbox_events WHERE event_type='rag.job.created' AND payload->>'taskId'=j.id::text ORDER BY created_at DESC,id DESC LIMIT 1) o ON o.published_at IS NOT NULL
      WHERE j.status IN ('pending','processing') AND ($1::uuid IS NULL OR j.id>$1) ORDER BY j.id LIMIT $2`,
        [afterId, limit],
      )
    ).rows;
  }
  async redeliver(id: string, deliveryId: string): Promise<boolean> {
    return this._transactions.execute(async (client) => {
      const lock = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked",
        [`rag-job:${id}`],
      );
      if (!lock.rows[0]?.locked) return false;
      const current = await client.query(
        `SELECT id FROM rag_jobs WHERE id=$1 AND status IN ('pending','processing') FOR UPDATE`,
        [id],
      );
      if (!current.rowCount) return false;
      const latest = await client.query<{ id: string }>(
        "SELECT id FROM outbox_events WHERE event_type='rag.job.created' AND payload->>'taskId'=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
        [id],
      );
      if (latest.rows[0]?.id !== deliveryId) return false;
      await client.query("UPDATE rag_jobs SET status='pending' WHERE id=$1", [
        id,
      ]);
      await client.query(
        "INSERT INTO outbox_events(event_type,payload) SELECT event_type,payload FROM outbox_events WHERE id=$1",
        [deliveryId],
      );
      return true;
    });
  }
  async get(id: string, userId: string, admin: boolean) {
    const { rows } = await this._pool.query(
      `SELECT id,payload,status,stage,attempts,result,last_error AS error,created_at AS "createdAt",completed_at AS "completedAt"
       FROM rag_jobs WHERE id=$1 AND ($3 OR created_by=$2)`,
      [id, userId, admin],
    );
    return rows[0] ?? null;
  }
  async coverage(profile: ChunkProfile) {
    return (
      await this._pool.query(
        `WITH inventory AS (
          SELECT p.id,p.site_id,count(c.id) AS chunks,count(c.embedding_model) AS embedded
          FROM pages p JOIN document_versions v ON v.page_id=p.id AND v.version=p.current_version
          LEFT JOIN rag_chunks c ON c.version_id=v.id AND c.profile=$1
          WHERE p.removed_at IS NULL GROUP BY p.id
        )
        SELECT s.id,s.name,count(i.id)::int AS saved,
          count(i.id) FILTER(WHERE i.chunks>0)::int AS indexed,
          count(i.id) FILTER(WHERE i.chunks>0 AND i.embedded=i.chunks)::int AS ready
        FROM sites s LEFT JOIN inventory i ON i.site_id=s.id
        GROUP BY s.id ORDER BY s.name`,
        [profile],
      )
    ).rows;
  }
  async status() {
    const [jobs, chunks, graph, usage, failures] = await Promise.all([
      this._pool.query(
        "SELECT payload->>'kind' AS kind,status,count(*)::int AS count FROM rag_jobs GROUP BY 1,2 ORDER BY 1,2",
      ),
      this._pool.query(
        `SELECT c.profile,count(*)::int AS chunks,count(DISTINCT v.page_id)::int AS pages,count(c.embedding_model)::int AS embedded,count(c.graph_model)::int AS extracted FROM rag_chunks c JOIN document_versions v ON v.id=c.version_id JOIN pages p ON p.id=v.page_id AND p.current_version=v.version WHERE p.removed_at IS NULL GROUP BY c.profile`,
      ),
      this._pool.query(
        "SELECT (SELECT count(*)::int FROM kg_nodes) AS nodes,(SELECT count(*)::int FROM kg_edges) AS edges,(SELECT count(*)::int FROM kg_evidence) AS evidence",
      ),
      this._pool.query(
        'SELECT operation,model,count(*)::int AS calls,sum(input_tokens)::bigint AS "inputTokens",sum(output_tokens)::bigint AS "outputTokens",sum(duration_ms)::bigint AS "durationMs",sum(cost_usd) AS "costUsd" FROM rag_model_usage GROUP BY operation,model ORDER BY operation,model',
      ),
      this._pool.query(
        "SELECT id,payload,last_error AS error,attempts FROM rag_jobs WHERE status='failed' ORDER BY created_at DESC LIMIT 30",
      ),
    ]);
    return {
      jobs: jobs.rows,
      indexes: chunks.rows,
      graph: graph.rows[0],
      usage: usage.rows,
      failures: failures.rows,
    };
  }
  async recordUsage(
    jobId: string,
    operation: string,
    model: string,
    usage: ModelUsage,
  ): Promise<void> {
    await this._pool.query(
      "INSERT INTO rag_model_usage(job_id,operation,model,input_tokens,output_tokens,duration_ms) VALUES($1,$2,$3,$4,$5,$6)",
      [
        jobId,
        operation,
        model,
        usage.inputTokens,
        usage.outputTokens,
        usage.durationMs,
      ],
    );
  }
}
