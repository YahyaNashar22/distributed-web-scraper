import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresTransactionManager } from "../database/PostgresTransactionManager.js";
import { PostgresCrawlRepository } from "./PostgresCrawlRepository.js";
import { PostgresCrawlTaskRepository } from "./PostgresCrawlTaskRepository.js";
import { PostgresDocumentRepository } from "./PostgresDocumentRepository.js";
import { PostgresCrawlMonitor } from "./PostgresCrawlMonitor.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "PostgreSQL crawl persistence",
  () => {
    const schema = `test_${randomUUID().replaceAll("-", "")}`;
    const pool = new Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
      max: 5,
    });
    const transactions = new PostgresTransactionManager(pool);
    const crawls = new PostgresCrawlRepository(pool, transactions);
    const tasks = new PostgresCrawlTaskRepository(pool, transactions);
    let siteId: string;
    const result = {
      url: "https://example.com/",
      statusCode: 200,
      html: "<h1>Aatrox</h1>",
      headers: { etag: '"1"' },
      durationMs: 1,
      fetchedAt: new Date(),
    };
    const document = {
      title: "Aatrox",
      blocks: [{ type: "paragraph" as const, text: "The Darkin Blade" }],
      links: [{ url: "https://example.com/ahri", text: "Ahri" }],
      extractedFields: {},
    };

    beforeAll(async () => {
      await pool.query(`CREATE SCHEMA ${schema}`);
      const directory = new URL(
        "../../../../database/migrations/",
        import.meta.url,
      );
      for (const file of readdirSync(directory).sort())
        await pool.query(readFileSync(new URL(file, directory), "utf8"));
    });
    afterAll(async () => {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    });
    beforeEach(async () => {
      await pool.query(
        "TRUNCATE sites, crawls, crawl_tasks, pages, document_versions, raw_fetches, page_links, outbox_events, dead_letters CASCADE",
      );
      siteId = (
        await pool.query(
          "INSERT INTO sites(name,hostname,seed_url,fetch_strategy,enabled) VALUES('League','example.com','https://example.com/','http',true) RETURNING id",
        )
      ).rows[0].id;
    });
    async function start(maxPages = 1, mode: "full" | "incremental" = "full") {
      const crawl = await crawls.create({
        siteId,
        mode,
        maxPages,
        maxDepth: 3,
      });
      const task = (
        await pool.query(
          "SELECT id FROM crawl_tasks WHERE crawl_id=$1 ORDER BY created_at,id LIMIT 1",
          [crawl.id],
        )
      ).rows[0];
      return (await tasks.begin(task.id))!;
    }

    it("keeps writes idempotent under duplicate delivery and discovers within the page budget", async () => {
      const context = await start(2);
      await tasks.recordFetch(context, result);
      await Promise.all([
        tasks.complete(context, result, document),
        tasks.complete(context, result, document),
      ]);
      expect(
        (await pool.query("SELECT * FROM document_versions")).rowCount,
      ).toBe(1);
      expect((await pool.query("SELECT * FROM crawl_tasks")).rowCount).toBe(2);
      expect((await pool.query("SELECT * FROM outbox_events")).rowCount).toBe(
        2,
      );
      expect(await tasks.begin(context.task.id)).toBeNull();
    });

    it("versions changed content only and retains old versions after a 404", async () => {
      let context = await start();
      await tasks.complete(context, result, document);
      context = await start(1, "incremental");
      expect(context.etag).toBe('"1"');
      await tasks.complete(
        context,
        { ...result, statusCode: 304, html: null },
        null,
      );
      context = await start();
      await tasks.complete(context, result, document);
      expect(
        (await pool.query("SELECT * FROM document_versions")).rowCount,
      ).toBe(1);
      context = await start();
      await tasks.complete(context, result, {
        ...document,
        title: "Updated Aatrox",
      });
      expect(
        (
          await pool.query(
            "SELECT version FROM document_versions ORDER BY version",
          )
        ).rows,
      ).toEqual([{ version: 1 }, { version: 2 }]);
      context = await start();
      await tasks.complete(context, { ...result, statusCode: 404 }, null);
      expect(
        (await pool.query("SELECT removed_at FROM pages")).rows[0].removed_at,
      ).toBeInstanceOf(Date);
      expect(
        (await pool.query("SELECT * FROM document_versions")).rowCount,
      ).toBe(2);
    });

    it("serves structured documents, raw fetches and indexed search snippets", async () => {
      const context = await start();
      await tasks.recordFetch(context, result);
      await tasks.complete(context, result, document);
      const documents = new PostgresDocumentRepository(pool);
      const listed = await documents.list({ limit: 20, offset: 0 });
      expect(listed).toHaveLength(1);
      expect((await documents.findById(listed[0]!.id)).links).toEqual(
        document.links,
      );
      expect((await documents.raw(listed[0]!.id)).html).toBe(result.html);
      expect(
        (await documents.search("Darkin", { limit: 20, offset: 0 }))[0]
          ?.snippet,
      ).toContain("⟦Darkin⟧");
    });

    it("fences an old failed queue delivery after an admin retry", async () => {
      const context = await start();
      const delivery = (await pool.query("SELECT id FROM outbox_events"))
        .rows[0].id;
      await tasks.fail(context.task.id, "timeout", true, delivery);
      const monitor = new PostgresCrawlMonitor(pool, transactions);
      const deadLetter = (await monitor.deadLetters(20, 0))[0]!;
      await monitor.retry(deadLetter.id);
      await tasks.fail(context.task.id, "old timeout", true, delivery);
      expect(
        (
          await pool.query("SELECT status FROM crawl_tasks WHERE id=$1", [
            context.task.id,
          ])
        ).rows[0].status,
      ).toBe("pending");
      const resumed = await tasks.begin(context.task.id);
      await tasks.complete(resumed!, result, document);
      expect(await monitor.deadLetters(20, 0)).toHaveLength(0);
      expect((await crawls.findById(context.crawl.id))?.status).toBe(
        "completed",
      );
    });

    it("creates one durable dead letter for repeated final failures", async () => {
      const context = await start();
      await tasks.fail(context.task.id, "timeout", false);
      expect((await pool.query("SELECT * FROM dead_letters")).rowCount).toBe(0);
      await tasks.begin(context.task.id);
      await Promise.all([
        tasks.fail(context.task.id, "timeout", true),
        tasks.fail(context.task.id, "timeout", true),
      ]);
      expect((await pool.query("SELECT * FROM dead_letters")).rowCount).toBe(1);
      expect((await crawls.findById(context.crawl.id))?.status).toBe("failed");
    });

    it("rejects retries for disabled sources without reopening their crawl", async () => {
      const context = await start();
      await tasks.fail(context.task.id, "HTTP 403", true);
      const monitor = new PostgresCrawlMonitor(pool, transactions);
      const deadLetter = (await monitor.deadLetters(20, 0))[0]!;
      await pool.query("UPDATE sites SET enabled=false WHERE id=$1", [siteId]);

      await expect(monitor.retry(deadLetter.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: "This source is disabled. Its jobs cannot be retried.",
      });

      expect((await crawls.findById(context.crawl.id))?.status).toBe("failed");
      expect(await monitor.deadLetters(20, 0)).toHaveLength(1);
      expect((await pool.query("SELECT * FROM outbox_events")).rowCount).toBe(
        1,
      );
      expect(
        (await pool.query("SELECT status FROM crawl_tasks")).rows[0].status,
      ).toBe("failed");
    });

    it("settles queued work if its source is disabled before processing", async () => {
      const context = await start();
      const delivery = (await pool.query("SELECT id FROM outbox_events"))
        .rows[0].id;
      await pool.query("UPDATE sites SET enabled=false WHERE id=$1", [siteId]);

      await expect(tasks.begin(context.task.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: "This source is disabled. The page was not fetched.",
      });
      // The worker records permanent application errors through the normal DLQ path.
      await tasks.fail(
        context.task.id,
        "This source is disabled. The page was not fetched.",
        true,
        delivery,
      );

      expect((await crawls.findById(context.crawl.id))?.status).toBe("failed");
      expect(
        (await pool.query("SELECT * FROM document_versions")).rowCount,
      ).toBe(0);
      const monitor = new PostgresCrawlMonitor(pool, transactions);
      expect((await monitor.deadLetters(20, 0))[0]?.error).toContain(
        "disabled",
      );
    });
  },
);
