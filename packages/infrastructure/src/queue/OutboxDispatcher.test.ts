import { expect, it, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";
import { OutboxDispatcher } from "./OutboxDispatcher.js";

it("rolls back failed publication and replays with a stable queue ID", async () => {
  const event = { id: "event-id", payload: { taskId: "task-id" } };
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("SELECT id") ? [event] : [],
  }));
  const release = vi.fn();
  const client = { query, release } as unknown as PoolClient;
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
  const enqueue = vi
    .fn()
    .mockRejectedValueOnce(new Error("Redis unavailable"))
    .mockResolvedValue("event-id");
  const dispatcher = new OutboxDispatcher(
    pool,
    new PostgresTransactionManager(pool),
    { enqueue },
  );
  await expect(dispatcher.dispatchBatch()).rejects.toThrow("Redis unavailable");
  expect(query).toHaveBeenCalledWith("ROLLBACK");
  expect(query.mock.calls.some(([sql]) => sql.includes("UPDATE outbox"))).toBe(
    false,
  );
  await expect(dispatcher.dispatchBatch()).resolves.toBe(1);
  expect(enqueue).toHaveBeenNthCalledWith(1, event.payload, event.id);
  expect(enqueue).toHaveBeenNthCalledWith(2, event.payload, event.id);
  expect(query).toHaveBeenCalledWith("COMMIT");
  expect(release).toHaveBeenCalledTimes(2);
});
