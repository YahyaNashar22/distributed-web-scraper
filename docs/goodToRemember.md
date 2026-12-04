# Working notes

- Build order: `application` → `infrastructure` → `api` / `worker`. `npm run build` handles it.
- Put models, ports, schemas and orchestration in `packages/application`.
- Put SQL, queues, Redis, fetching and parsing adapters in `packages/infrastructure`.
- Wire dependencies in each app's bootstrap, and keep routes focused on HTTP concerns.
- Complete a crawl task's document writes, discovered URLs and outbox events in the same transaction.
- Lock the crawl before changing task state or expanding its frontier; keep network calls outside transactions.
- Preserve blocks, tables, links, source identity and document versions for Phase 2.

See [README](../README.md), [report](phase-1-report.md), [demo](demo.md), and [Phase 2 notes](phase-2-notes.md) for the full workflow.
