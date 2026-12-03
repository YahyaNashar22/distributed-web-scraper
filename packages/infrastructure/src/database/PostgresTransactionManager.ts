import type { Pool, PoolClient } from "pg";

// reusable transaction execution boundary using a higher-order function.

export class PostgresTransactionManager {
  constructor(private readonly _pool: Pool) {}

  public async execute<TResult>(
    operation: (client: PoolClient) => Promise<TResult>,
  ): Promise<TResult> {
    const client = await this._pool.connect();

    let discardConnection = false;

    try {
      await client.query("BEGIN");

      const result = await operation(client);

      await client.query("COMMIT");

      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        discardConnection = true;

        console.error("Transaction rollback failed:", rollbackError);
      }
      throw error;
    } finally {
      client.release(discardConnection);
    }
  }
}
