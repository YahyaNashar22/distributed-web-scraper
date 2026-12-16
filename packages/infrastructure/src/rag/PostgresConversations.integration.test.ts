import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";
import { PostgresConversations } from "./PostgresConversations.js";
import { PostgresRagJobs } from "./PostgresRagJobs.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Owned RAG conversations",
  () => {
    const schema = `test_chat_${randomUUID().replaceAll("-", "")}`;
    const pool = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema},public`,
    });
    const tx = new PostgresTransactionManager(pool);
    const chats = new PostgresConversations(pool, tx),
      jobs = new PostgresRagJobs(pool, tx);
    let owner: string, other: string;
    const request = {
      question: "Who is Renekton's brother?",
      mode: "graph" as const,
      profile: "balanced" as const,
      language: "en" as const,
    };
    beforeAll(async () => {
      await pool.query(`CREATE SCHEMA ${schema}`);
      const dir = new URL("../../../../database/migrations/", import.meta.url);
      for (const file of readdirSync(dir).sort())
        await pool.query(readFileSync(new URL(file, dir), "utf8"));
    });
    afterAll(async () => {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    });
    beforeEach(async () => {
      await pool.query("TRUNCATE users CASCADE");
      const rows = (
        await pool.query(
          "INSERT INTO users(email,password_hash,role) VALUES('one@example.test','unused','viewer'),('two@example.test','unused','viewer') RETURNING id",
        )
      ).rows;
      owner = rows[0].id;
      other = rows[1].id;
    });
    async function finish(id: string, answer = "His brother is Nasus. [1]") {
      await jobs.begin(id);
      await jobs.complete(id, {
        answer,
        citations: [],
        retrieved: [],
        subgraph: { nodes: [], edges: [], truncated: false },
        refused: false,
      });
    }
    it("persists turns and supplies server-owned recent context to follow-ups", async () => {
      const first = await chats.ask(request, owner);
      await finish(first.id);
      const next = await chats.ask(
        { ...request, question: "What are his roles?" },
        owner,
        first.conversationId,
      );
      const job = await jobs.get(next.id, owner, false);
      expect(job.payload.history).toEqual([
        { question: request.question, answer: "His brother is Nasus. [1]" },
      ]);
      expect(
        (await chats.get(first.conversationId, owner))?.turns,
      ).toHaveLength(2);
      expect(await chats.list(owner)).toHaveLength(1);
    });
    it("does not expose or append to another account's conversation", async () => {
      const first = await chats.ask(request, owner);
      expect(await chats.get(first.conversationId, other)).toBeNull();
      expect(await chats.list(other)).toEqual([]);
      await expect(
        chats.ask(request, other, first.conversationId),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
    it("serializes simultaneous follow-ups so one cannot miss the pending answer", async () => {
      const first = await chats.ask(request, owner);
      await finish(first.id);
      const results = await Promise.allSettled([
        chats.ask(request, owner, first.conversationId),
        chats.ask(request, owner, first.conversationId),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const failed = results.find((r) => r.status === "rejected");
      expect(failed?.status === "rejected" && failed.reason.code).toBe(
        "CONFLICT",
      );
    });
    it("bounds model context to six completed turns and excludes failed answers", async () => {
      let id: string | undefined;
      for (let i = 0; i < 8; i++) {
        const turn = await chats.ask(
          { ...request, question: `Question ${i}` },
          owner,
          id,
        );
        id = turn.conversationId;
        await finish(turn.id, `Answer ${i}`);
      }
      const failed = await chats.ask(
        { ...request, question: "Failed question" },
        owner,
        id,
      );
      await jobs.fail(failed.id, "network", true);
      const next = await chats.ask(request, owner, id);
      const job = await jobs.get(next.id, owner, false);
      expect(
        job.payload.history.map((turn: { question: string }) => turn.question),
      ).toEqual(Array.from({ length: 6 }, (_, i) => `Question ${i + 2}`));
      await jobs.begin(next.id);
      await jobs.progress(next.id, "answering");
      expect((await jobs.get(next.id, owner, false)).stage).toBe("answering");
    });
  },
);
