# League Archive — Distributed Web Scraper

A TypeScript crawler for League of Legends champions, items, and related reference material. PostgreSQL owns the crawl frontier and versioned documents; BullMQ distributes work across independent worker containers. Extraction uses Cheerio rules, with Playwright only for sites configured for browser fetching.

**New here? Read the [complete usage and operations guide](docs/user-guide.md).** It covers startup, the frontend, sources, crawls, results, logs, exports, troubleshooting, and the workspace development workflow. The UI also includes a **How to use** screen.

For delivery, use the [submission checklist](docs/submission-checklist.md), [report](docs/phase-1-report.md), and [source evidence](docs/site-selection.md). The focused export selects 100 real detail documents from each configured submission source and retains their versions and attribution.

## Start

Install Node.js 26 and Docker with Compose, then run from the repository root:

```sh
node scripts/start.mjs --demo -d
```

This creates missing local settings in the gitignored `.env`, builds the images, applies migrations, and starts PostgreSQL, Redis, the API/UI, a worker, and the local fixture server. Existing settings are preserved. Open **http://localhost:3000**. Credentials are the `ADMIN_EMAIL` / `ADMIN_PASSWORD` and `VIEWER_EMAIL` / `VIEWER_PASSWORD` entries in `.env`; generated passwords are unique to your checkout.

Accounts are seeded on first start. Editing a password in `.env` later does not reset a password already stored in PostgreSQL.

After setup, ordinary Compose commands work:

```sh
docker compose --profile demo up -d
docker compose up -d --no-deps --scale worker=4 worker
docker compose logs -f worker
docker compose down
```

Volumes retain data when containers stop. `docker compose down --volumes` deletes that local database and queue; use it only when you intend to reset them.

To add the three **synthetic local test sources** and exercise the system:

```sh
docker compose exec -T api node scripts/seed-fixtures.mjs
docker compose exec -T api node scripts/smoke.mjs
```

The local fixtures demonstrate static HTML, JavaScript rendering, and a 600-page paginated collection. They are development fixtures, **not three real websites or a submission dataset**.

## Real League of Legends sources

Add approved sources in the admin **Sources** screen. Configure a seed URL, HTTP/browser strategy, per-host request limit, content container, field selectors, and an optional link path pattern. For browser pages, set a ready selector that appears after rendering; explicitly approve any additional script/API hostnames. Cross-domain crawl navigation stays blocked.

Before crawling a real source, set a real contact address in `CRAWLER_USER_AGENT`, review that source's terms, and choose a conservative rate. The application checks robots.txt for every fetched URL and honors Crawl-delay. A missing robots file allows crawling; access-denied rules block it; network/server errors cause retry rather than permission to proceed. Robots files are cached in Redis for one hour.

Request order is address validation, robots rules, a shared rate-limit slot, then page content. Saving a source validates its address without fetching its HTML; workers read robots rules when crawling starts and evaluate them for every URL, including redirects. `LOCAL_CRAWL_HOSTS` is only for trusted local fixtures; public websites do not need that exception.

The selected sources are League Wiki (static), La Enciclopedia del Invocador (JavaScript, Spanish), and League of Data Base (paginated, more than 500 verified pages). Their profiles and source notices are in [submission-sites.json](config/submission-sites.json). Read the [source review](docs/site-selection.md), set your contact, then run `node scripts/register-sources.mjs` to register missing profiles. Registration does not crawl or overwrite existing sources. No live source is silently registered or crawled at startup.

After collecting the selected sources, run `node scripts/export.mjs --submission`, then `node scripts/check-submission.mjs artifacts/submission/documents.json`. Ordinary `node scripts/export.mjs` still exports the full archive. Source content retains its original rights; the code license does not relicense game data.

## API and UI

Login at `/auth/login`; use the HttpOnly browser cookie or `Authorization: Bearer <token>`. Sessions expire after one hour. `/health` and login are public; data and Swagger endpoints require authentication. Admins can read everything and manage sources, crawls and retries; viewers have read access. Enable `COOKIE_SECURE=true` when serving behind HTTPS.

Authenticated Swagger UI: **http://localhost:3000/docs/**. OpenAPI JSON: `/openapi.json`.

| Route                                   | Purpose                                         |
| --------------------------------------- | ----------------------------------------------- |
| `GET /health`                           | Dependency health, queue counts, active workers |
| `GET /sites`, `POST /sites`             | List sources; admin adds an approved source     |
| `GET /crawls`, `POST /crawls`           | Recent progress; admin starts a crawl           |
| `GET /crawls/:id`                       | Progress and latest task errors                 |
| `GET /documents?siteId=&limit=&offset=` | Paginated current documents                     |
| `GET /documents/:id?version=`           | Structured current or historical document       |
| `GET /documents/:id/versions`           | Version history                                 |
| `GET /pages/:id/raw`                    | Latest HTML, headers, status and timing         |
| `GET /search?q=&siteId=`                | Indexed full-text search with marked snippets   |
| `GET /dlq`, `POST /dlq/:id/retry`       | Admin inspects and retries failed tasks         |

Document IDs identify a page across all its versions. Tables, ordered blocks, extracted fields, links, hashes and timestamps remain separate. Raw browser fetches contain the rendered HTML. Each task retains its latest raw response, including unsuccessful HTTP responses.

Full crawls fetch without conditional validators. Incremental crawls revisit the seed and known pages within the page budget, send ETag / Last-Modified validators on HTTP sites, and traverse stored links after 304. Content hashes decide whether to create a version for either mode; browser pages use hashes. Explicit 404/410 responses mark a page removed while retaining its history. A bounded crawl does not infer removal merely because a page was not visited.

## Structure

```text
apps/api/                   HTTP, authentication, configuration, composition
apps/worker/                BullMQ processing and lifecycle
apps/web/public/            Small browser UI served by the API
packages/application/       Models, ports, schemas, use cases, pure utilities
packages/infrastructure/    PostgreSQL, Redis, BullMQ, HTTP/browser and parser adapters
database/migrations/        Ordered SQL migrations
config/fixture-sites.json   Local demo sources
scripts/                    Setup, migration, demo, validation, benchmark and export
docs/                       Architecture, report notes, demo instructions
```

Construct dependencies in each app's bootstrap. Keep crawl decisions in application use cases and I/O in adapters. The UI uses native browser modules and has no build step. The API serves its static files; workers remain separate containers with no local durable state.

## Development and checks

```sh
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

Integration tests run when `TEST_DATABASE_URL` and/or `TEST_REDIS_URL` are set. PostgreSQL tests create and remove their own uniquely named schema. Saved HTML and robots fixtures keep unit tests independent of live websites. Build shared packages before running either app with its workspace `dev` script. For host development, `.env` uses PostgreSQL on localhost:5433 and Redis on localhost:6379; Compose supplies container hostnames separately.

On Windows PowerShell with restricted script execution, use `npm.cmd` instead of `npm`.

CI runs lint, type checking, unit/PostgreSQL/Redis integration tests, all container builds, and a running-system smoke test on pushes and pull requests.

The migration runner records applied files and serializes runners with an advisory lock. On a legacy database where migrations were applied manually, baseline `schema_migrations` against the actual applied SQL before switching to this runner; it intentionally does not drop or guess the contents of existing tables.

## Benchmark, export, and Phase 2

With no other crawl running, run the local benchmark from a host with dependencies installed:

```sh
node scripts/benchmark.mjs
node scripts/export.mjs
```

The benchmark scales the actual worker service to 1, 2 and 4 replicas, crawling the same 601 local pages in each run. It writes measured JSON and CSV to `artifacts/`; the final run leaves four workers running. The export writes all documents and retained versions to `artifacts/documents.json`. Generated files are gitignored. Never label fixture exports as real-site evidence.

For a standalone report chart, install Python's `matplotlib` and run `python scripts/plot-benchmark.py`; it reads the measured JSON and produces PNG and SVG files. Python is optional and is not needed to run the application.

See [demo instructions](docs/demo.md), [report notes](docs/phase-1-report.md), and [Phase 2 extension notes](docs/phase-2-notes.md).
