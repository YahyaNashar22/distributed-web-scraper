import { Pool, type PoolConfig } from "pg";

export class PostgresConnectionManager {
  private readonly _pool: Pool;
  private _closed: boolean = false;

  constructor(config: PoolConfig) {
    this._pool = new Pool({
      ...config,
      max: config.max ?? 5,
      connectionTimeoutMillis: config.connectionTimeoutMillis ?? 5000,
      idleTimeoutMillis: config.idleTimeoutMillis ?? 30000,
    });

    this._pool.on("error", (error) => {
      console.error("Unexpected idle PostgreSQL client error:", error);
    });
  }

  public async checkConnection(): Promise<void> {
    if (this._closed) {
      throw new Error("Database pool is closed");
    }

    const client = await this._pool.connect();

    try {
      await client.query("SELECT 1");
    } finally {
      client.release();
    }
  }

  public getPool(): Pool {
    if (this._closed) {
      throw new Error("Database pool is closed");
    }

    return this._pool;
  }

  public async close(): Promise<void> {
    if (this._closed) return;

    this._closed = true;
    await this._pool.end();
  }
}
