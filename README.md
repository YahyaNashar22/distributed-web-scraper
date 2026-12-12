# League Archive - Distributed Web Scraper

A TypeScript crawler for League of Legends reference material, with distributed workers, structured extraction, version history and searchable results.

**Phase 2 track: Track 1 — GraphRAG**, including a standard hybrid/vector RAG baseline. Both use the existing archive; the graph adds evidence-backed relationship traversal. The [ontology](graph/ontology.md) defines the allowed entities, relationships and identity rules.

- [Complete usage and operations guide](docs/user-guide.md): setup, frontend, crawls, results, logs, API, exports, troubleshooting and development.
- [Submission report](docs/phase-1-report.pdf) ([editable source](docs/phase-1-report.md)): architecture, source compliance, validation and measured results.

## Quick start

Install Node.js 26 and Docker Desktop with Linux containers and Compose. From the repository root:

```sh
node scripts/start.mjs --demo -d
```

Open **http://localhost:3000**. Log in using `ADMIN_EMAIL` / `ADMIN_PASSWORD` or `VIEWER_EMAIL` / `VIEWER_PASSWORD` in the generated, private `.env`. Existing settings are preserved. Accounts are seeded on first start; editing `.env` later does not reset stored passwords.

Demo mode adds local test websites. Register and check them with:

```sh
docker compose exec -T api node scripts/seed-fixtures.mjs
docker compose exec -T api node scripts/smoke.mjs
```

For normal startup without the fixture server, use `node scripts/start.mjs -d`. Neither mode automatically registers or crawls live sources. The three selected real-source profiles are in [config/submission-sites.json](config/submission-sites.json); follow the guide before collecting them.

## Operate

```sh
docker compose ps
docker compose logs -f api worker
docker compose up -d --no-deps --scale worker=4 worker
docker compose down
```

Containers run in the background. The API serves the frontend; workers have separate containers and logs. Stopping services preserves database/queue volumes. See the guide for native workspace terminals, configuration, backup and deliberate resets.

## Develop

```sh
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

On Windows with restricted PowerShell script execution, use `npm.cmd`. PostgreSQL/Redis integration tests run when `TEST_DATABASE_URL` / `TEST_REDIS_URL` are set. CI runs quality checks, builds containers and verifies the local fixtures and browser policy. Python/matplotlib is optional for plotting benchmark results.
