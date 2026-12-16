import type { Pool } from "pg";
import { ApplicationError, type RagRequest } from "@scraper/application";
import type { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";

// A turn is the existing owned question job and its validated result; no duplicate messages.
export class PostgresConversations {
  constructor(
    private readonly _pool: Pool,
    private readonly _transactions: PostgresTransactionManager,
  ) {}

  async list(userId: string) {
    return (
      await this._pool.query(
        'SELECT id,title,updated_at AS "updatedAt" FROM rag_conversations WHERE user_id=$1 ORDER BY updated_at DESC,id DESC LIMIT 50',
        [userId],
      )
    ).rows;
  }

  async get(id: string, userId: string) {
    const conversation = (
      await this._pool.query(
        "SELECT id,title FROM rag_conversations WHERE id=$1 AND user_id=$2",
        [id, userId],
      )
    ).rows[0];
    if (!conversation) return null;
    const turns = (
      await this._pool.query(
        `SELECT id,payload->>'question' AS question,payload->>'mode' AS mode,payload->>'language' AS language,
       payload->>'profile' AS profile,payload->>'siteId' AS "siteId",status,stage,result,last_error AS error,
       created_at AS "createdAt" FROM rag_jobs WHERE conversation_id=$1 ORDER BY created_at,id LIMIT 200`,
        [id],
      )
    ).rows;
    return { ...conversation, turns };
  }

  async ask(input: RagRequest, userId: string, conversationId?: string) {
    return this._transactions.execute(async (client) => {
      let id = conversationId;
      if (id) {
        const owned = await client.query(
          "SELECT id FROM rag_conversations WHERE id=$1 AND user_id=$2 FOR UPDATE",
          [id, userId],
        );
        if (!owned.rowCount)
          throw new ApplicationError("NOT_FOUND", "Conversation not found");
      } else {
        id = (
          await client.query(
            "INSERT INTO rag_conversations(user_id,title) VALUES($1,$2) RETURNING id",
            [userId, input.question.slice(0, 80)],
          )
        ).rows[0].id as string;
      }
      const active = await client.query(
        "SELECT id FROM rag_jobs WHERE conversation_id=$1 AND status IN ('pending','processing')",
        [id],
      );
      if (active.rowCount)
        throw new ApplicationError(
          "CONFLICT",
          "Wait for the current answer before sending another message",
        );
      const count = (
        await client.query(
          "SELECT count(*)::int AS total FROM rag_jobs WHERE conversation_id=$1",
          [id],
        )
      ).rows[0].total as number;
      if (count >= 200)
        throw new ApplicationError(
          "CONFLICT",
          "This conversation is full. Start a new chat.",
        );
      const prior = (
        await client.query(
          `SELECT payload->>'question' AS question,left(result->>'answer',1800) AS answer
         FROM rag_jobs WHERE conversation_id=$1 AND status='completed' ORDER BY created_at DESC,id DESC LIMIT 6`,
          [id],
        )
      ).rows.reverse();
      const job = (
        await client.query(
          "INSERT INTO rag_jobs(payload,created_by,conversation_id) VALUES($1::jsonb,$2,$3) RETURNING id,status",
          [
            JSON.stringify({ kind: "ask", ...input, history: prior }),
            userId,
            id,
          ],
        )
      ).rows[0];
      await client.query(
        "UPDATE rag_conversations SET updated_at=NOW() WHERE id=$1",
        [id],
      );
      return { ...job, conversationId: id } as {
        id: string;
        status: string;
        conversationId: string;
      };
    });
  }
}
