import type { Pool } from "pg";
import { ApplicationError, type ISite } from "@scraper/application";

export type CreateSiteInput = Omit<ISite, "id" | "enabled">;
const columns = `id,name,hostname,seed_url AS "seedUrl",fetch_strategy AS "fetchStrategy",requests_per_second::float AS "requestsPerSecond",enabled,content_selector AS "contentSelector",field_selectors AS "fieldSelectors",link_pattern AS "linkPattern",ready_selector AS "readySelector",resource_hosts AS "resourceHosts"`;

export class PostgresSiteRepository {
  constructor(private readonly _pool: Pool) {}
  async list(): Promise<ISite[]> {
    return (
      await this._pool.query<ISite>(
        `SELECT ${columns} FROM sites ORDER BY name`,
      )
    ).rows;
  }
  async create(input: CreateSiteInput): Promise<ISite> {
    try {
      return (
        await this._pool.query<ISite>(
          `INSERT INTO sites(name,hostname,seed_url,fetch_strategy,requests_per_second,content_selector,field_selectors,link_pattern,ready_selector,resource_hosts,enabled)
        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,true) RETURNING ${columns}`,
          [
            input.name,
            input.hostname,
            input.seedUrl,
            input.fetchStrategy,
            input.requestsPerSecond,
            input.contentSelector,
            JSON.stringify(input.fieldSelectors),
            input.linkPattern,
            input.readySelector,
            input.resourceHosts,
          ],
        )
      ).rows[0]!;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
      )
        throw new ApplicationError(
          "CONFLICT",
          "This hostname is already configured",
        );
      throw error;
    }
  }
}
