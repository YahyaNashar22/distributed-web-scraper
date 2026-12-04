import type { Pool } from "pg";
import type { IUserRepository, User, UserRole } from "@scraper/application";

export class PostgresUserRepository implements IUserRepository {
  constructor(private readonly _pool: Pool) {}
  async findByEmail(email: string): Promise<User | null> {
    const { rows } = await this._pool.query<User>(
      'SELECT id,email,password_hash AS "passwordHash",role FROM users WHERE email=$1',
      [email],
    );
    return rows[0] ?? null;
  }
  async findById(id: string): Promise<User | null> {
    const { rows } = await this._pool.query<User>(
      'SELECT id,email,password_hash AS "passwordHash",role FROM users WHERE id=$1',
      [id],
    );
    return rows[0] ?? null;
  }
  async seed(
    email: string,
    passwordHash: string,
    role: UserRole,
  ): Promise<void> {
    await this._pool.query(
      "INSERT INTO users(email,password_hash,role) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING",
      [email, passwordHash, role],
    );
  }
}
