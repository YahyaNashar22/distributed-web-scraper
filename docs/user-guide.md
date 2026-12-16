# League Archive: usage and operations guide

This guide takes you from a checkout to a working crawl, searchable results, version history, cited RAG/GraphRAG answers, exports, and daily operations. Commands run from the repository root. PowerShell examples use `npm.cmd` because some Windows execution policies block `npm.ps1`; on other shells, use `npm`.

## Contents

- [Understand the application](#understand-the-application)
- [Start and log in](#start-and-log-in)
- [Complete your first demo crawl](#complete-your-first-demo-crawl)
- [Configure a real source](#configure-a-real-source)
- [Run and monitor crawls](#run-and-monitor-crawls)
- [Find and inspect results](#find-and-inspect-results)
- [Re-crawl and compare versions](#re-crawl-and-compare-versions)
- [Recover failed jobs](#recover-failed-jobs)
- [Terminals, logs, and service controls](#terminals-logs-and-service-controls)
- [Export and preserve data](#export-and-preserve-data)
- [Use the API](#use-the-api)
- [Develop with workspace terminals](#develop-with-workspace-terminals)
- [Configuration reference](#configuration-reference)
- [Troubleshooting](#troubleshooting)
- [Benchmarks and assignment evidence](#benchmarks-and-assignment-evidence)
- [Ask questions with RAG and GraphRAG](#ask-questions-with-rag-and-graphrag)
- [Evaluate retrieval and answers](#evaluate-retrieval-and-answers)
- [Submission files](#submission-files)

## Understand the application

The workflow is **source → crawl → documents → index → ask/check evidence**. Keyword search and version history remain available without model indexing.

- A **source** stores a website's seed URL, request rate, fetching strategy, and extraction settings. Saving one does not fetch its page content or start a crawl.
- A **crawl** is a bounded run against one source. Its tasks are URLs, distributed through Redis/BullMQ to separate workers.
- A **document** is a cleaned page with structured headings, paragraphs, lists, tables, extracted fields, and links.
- A **version** is a retained snapshot of changed cleaned content. Fetching an unchanged page does not create another version.
- A **chunk** is a headed passage from one saved version. Embeddings make those passages searchable by meaning.
- A **graph fact** links named entities and retains the source passage that supports the relationship.

| Component      | Job                                                                                | Local access                                  |
| -------------- | ---------------------------------------------------------------------------------- | --------------------------------------------- |
| API            | Authentication, source/crawl controls, search, documents; serves the frontend      | `http://localhost:3000`                       |
| Frontend       | Dashboard, library, source configuration, versions, Ask, Graph and help            | Same address; no separate frontend process    |
| Worker         | Fetches, renders if configured, extracts, stores, retries; dispatches outbox tasks | Follow its container logs                     |
| PostgreSQL     | Sources, frontier, documents, raw responses, versions, links, dead letters         | `localhost:5433` from your computer           |
| Redis          | Queue, shared host rate limits, robots cache                                       | `localhost:6380` from your computer           |
| Fixture server | Synthetic static, JavaScript, and paginated websites                               | `http://localhost:8081` with the demo profile |
| Migrate        | Applies new SQL migrations, then exits                                             | An exited status of 0 is expected             |

These are defaults; `API_PORT` changes the frontend/API port. Within Docker, PostgreSQL is `postgres:5432`, Redis is `redis:6379`, and fixtures are reached through their configured internal hostnames.

Admins can manage sources, start crawls, and retry failed jobs. Viewers can inspect progress, sources, documents, and history. The viewer dashboard explains that its controls are read-only; the API also enforces the role.

## Start and log in

### First start

Install Node.js 26 and Docker Desktop with Linux containers and Compose. Start Docker Desktop. If you have not cloned the project:

```powershell
git clone https://github.com/YahyaNashar22/distributed-web-scraper.git
cd distributed-web-scraper
```

Start with local test websites available:

```powershell
node scripts/start.mjs --demo -d
```

The script fills missing settings in `.env`, builds images, applies migrations, and starts services. Existing settings are preserved. The first build downloads Chromium and its Linux dependencies, so it can take significantly longer than later builds.

Open **http://localhost:3000**. Use `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`. To explore the viewer role, use `VIEWER_EMAIL` and `VIEWER_PASSWORD` instead. Keep that file private.

Accounts are created on first start. Changing an existing account's password in `.env` later does **not** reset its database password. There is currently no account-management screen.

### Demo versus normal startup

| Command                            | What it starts                                              |
| ---------------------------------- | ----------------------------------------------------------- |
| `node scripts/start.mjs --demo -d` | Database, Redis, API/frontend, worker, local fixture server |
| `node scripts/start.mjs -d`        | Database, Redis, API/frontend, worker                       |

Both use the same crawler and database. Demo mode adds synthetic websites; it does not automatically register or crawl them. Normal startup does not remove existing demo sources, collected data, or an already-running fixture container.

`-d` means detached: processes run inside Docker and your terminal returns. Without it, the startup terminal follows the services; Ctrl+C stops that foreground Compose session and its services. You can open as many separate log terminals as you need.

### Check readiness

```powershell
docker compose --profile demo ps -a
Invoke-RestMethod http://localhost:3000/health
```

Expect a healthy API, healthy database/Redis, a running worker, and `migrate` exited successfully. The health response includes dependency status, queue counts, active worker connections, and pending outbox events. An online API with zero active workers can serve the library, but queued crawls need a worker to make progress.

## Complete your first demo crawl

1. Register the three local sources once:

   ```powershell
   docker compose exec -T api node scripts/seed-fixtures.mjs
   ```

   The script skips existing fixture hostnames; rerunning it does not duplicate them.

2. Refresh the browser. Open **Sources**. You should see local static, browser, and paginated sources.
3. Choose **Use for crawl** on the static source. This opens the dashboard with that source selected.
4. Choose **Full crawl**, **Page limit 10**, **Max depth 2**, then **Start crawl**.
5. Watch its card under **Recent crawls**. Progress refreshes every five seconds while the dashboard tab is visible.
6. Choose **View documents**. This opens the library filtered to that source, with keywords cleared.
7. Open a document title. Inspect its content blocks, extracted fields, links, version selector, and **Raw HTML and fetch details**.
8. Repeat with the browser source to exercise JavaScript rendering. The paginated fixture exercises link-based pagination; a full benchmark covers 601 pages including its catalog page.

For an automatic check of authentication, roles, all three strategies, unchanged incremental crawls, search, raw storage, and versions:

```powershell
docker compose exec -T api node scripts/smoke.mjs
```

Keep this synthetic dataset distinct from real-site assignment evidence.

## Configure a real source

Review the [selected sources and compliance evidence in the report](project-report.md#source-compliance-and-provenance). The profiles in `config/submission-sites.json` cover static Wiki articles, a JavaScript champion encyclopedia in Spanish, and a paginated item database with more than 500 verified pages. Set a real contact in `CRAWLER_USER_AGENT`, review the current policies, then run `node scripts/register-sources.mjs` to add missing profiles. It does not start crawls or overwrite existing configurations. You can also configure another permitted source in the UI.

Open **Sources → Add an approved source** as an admin.

Each hostname has one source record. Reuse the existing source instead of adding the same hostname again. A `www` hostname and its bare domain are different; use the canonical hostname to avoid blocked cross-host redirects.

| Field                     | Meaning and example                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                      | A readable name used in the dashboard and search filters                                                                                                       |
| Seed URL                  | First page, such as `https://example.com/champions/`; discovered pages stay on its origin (scheme, hostname, port)                                             |
| Fetching                  | **Static HTML (HTTP)** when content is present in the HTML response; **JavaScript (browser)** when scripts create the content                                  |
| Requests per second       | Shared host limit, not a separate allowance per worker. `0.5` means one request every two seconds. Use the site's stricter requirements if applicable.         |
| Content container         | CSS selector for the main content, such as `main` or `.mw-parser-output`; inspect the actual page rather than guessing                                         |
| Link path pattern         | Optional JavaScript regular expression tested against discovered paths **and query strings**, e.g. `^/(champions\|items)/`; the seed itself is always included |
| Browser ready selector    | Element that becomes visible after useful content has loaded, such as `main .item-stats`; browser mode only. An early static `h1` may be too soon.             |
| Approved script/API hosts | Comma-separated extra hostnames needed to render a browser page, such as `cdn.example.com`. These permit resources, not page navigation to other sites.        |
| Field selectors           | JSON mapping field names to CSS selectors, e.g. `{"role":".role","cost":".cost"}`. Values are extracted as text.                                               |
| Terms checkbox            | Your confirmation that the planned crawl is permitted; the application cannot establish this for you                                                           |

Expand **Content and link selectors** to see advanced fields. Browser fetching blocks images, media, fonts, stylesheets, service workers, and frame navigation. It permits approved scripts/API requests after their address and robots checks. Pages requiring blocked resources, logins, or bot-detection bypass are unsuitable for this implementation.

Start with ten pages and inspect the output before increasing the budget. If an index page contains only a shell in HTTP mode, try the correct browser strategy and a ready selector tied to the loaded data. Scope links to useful articles rather than file pages, account pages, or every URL on the domain.

### Robots and address validation

In **Sources**, open **Review crawling rules** on an existing source and choose **Check robots and scope**. You can check its seed or another URL on the same origin. The result shows the crawler user-agent, robots response status when recorded, matching rule, effective rate, cache expiry and the exact rules used. **Open robots.txt** opens the original file. Disabled sources and URLs outside the configured link scope are labelled separately. For a new source, enter the URL/rate and choose **Check robots before adding**. An unavailable check is **unknown**, not permission to proceed. This uses the same address, robots cache and rate policy as workers; it fetches no page content.

Robots permission is only one part of your review. Read the publisher's terms, content license and any API/automation rules; check your planned collection and reuse are permitted. Do not bypass logins, CAPTCHA or access denials. The existing confirmation checkbox records your acknowledgement, not an automated legal decision. Robots may allow a URL that later returns HTTP 403 or cannot render correctly.

For an optional English champion source, use [Riot's champion directory](https://www.leagueoflegends.com/en-us/champions/). **Use the English champion example** fills its settings without creating a source or checking the permission box. The December 16 check found 173 profile links in HTTP HTML and readable English Nasus role/profile content. Settings: HTTP, content container `main`, ready selector `h1`, 0.5 requests/second and link pattern `^/en-us/champions/(?:[a-z0-9-]+/)?$`. Review its current [robots.txt](https://www.leagueoflegends.com/robots.txt), terms and source rights before adding it. Start with a small full crawl, inspect the saved content, then index it. This is an optional addition; the recorded three-source evaluation still uses its original snapshot.

The order is **address validation → robots rules → shared host rate slot → page fetch**. DNS validation is not a request for the page HTML. The robots download itself is also address-checked and rate-limited.

- Every page URL, including navigation redirects, is checked against robots rules before its content is requested.
- Rules are cached in Redis for one hour and shared across workers. Each URL is still evaluated against those rules.
- Missing robots responses of 404/410 allow crawling; 401/403 deny it. Network/server errors prevent the page fetch and enter retry handling.
- `Crawl-delay` can make the effective rate slower than the configured rate.
- Private/reserved addresses are blocked unless explicitly approved as trusted local fixtures. Public websites do not belong in `LOCAL_CRAWL_HOSTS`.
- A robots-allowed page can still be unsuitable under the site's terms or content license.

### Correct settings on an existing source

The current UI/API supports adding and listing sources, but does not yet expose edit/delete controls. To correct an existing source while preserving its document history, wait for its active crawl to finish, then use the database console described below.

Inspect the record first:

```sql
SELECT id, name, hostname, fetch_strategy, content_selector, ready_selector, link_pattern
FROM sites ORDER BY name;
```

For example, after confirming that a specific source requires JavaScript, update only that record:

```sql
UPDATE sites
SET fetch_strategy = 'browser',
    ready_selector = 'main .item-stats'
WHERE id = 'REPLACE_WITH_THE_SOURCE_UUID';
```

The selector above is illustrative; use one verified on your source. You can likewise correct `content_selector`, `link_pattern`, `field_selectors` (JSONB), `resource_hosts` (text array), or `requests_per_second`. Workers read these settings when starting each task. Retry affected failed jobs after correcting the cause. A changed link pattern limits future discovery; it does not remove already-created tasks or known URLs seeded by incremental runs. If a file page should never have been collected, start a suitably filtered full crawl rather than repeatedly retrying that old task. No schema migration or container rebuild is needed for source-record changes.

## Run and monitor crawls

On **Dashboard → Start a new crawl** choose a source, mode, page limit, and maximum depth. One active crawl per source is allowed; attempting another returns a conflict until the current run settles.

- **Page limit** is the maximum number of discovered URL tasks, including the seed. It is not a promise of that many stored documents. Valid range: 1–10,000.
- **Depth** limits link hops from the run's starting URLs. A full crawl starts with the seed; an incremental crawl also treats known pages as starting URLs. Depth 0 disables link discovery but can still revisit those known pages. To fetch only the original seed, use Full crawl with depth 0 (or page limit 1). Valid range: 0–50.
- **Full crawl** starts from the seed, follows links within the budget, and fetches without conditional validators. Unchanged cleaned content still keeps its existing version.
- **Incremental crawl** also seeds known pages within the budget, uses available HTTP validators, and creates versions only when cleaned content changes. It is useful after an initial collection exists.

Starting a crawl returns immediately. The database records its frontier and outbox events, then workers distribute the tasks through BullMQ. Leaving the browser or changing UI pages does not cancel it. There is currently no per-crawl cancel button.

### Dashboard counters

| Counter           | Interpretation                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| Active workers    | Worker connections registered with BullMQ; separate containers provide distributed workers                  |
| Waiting / delayed | Jobs ready to be assigned plus jobs waiting for a retry delay                                               |
| Active jobs       | Jobs currently assigned to workers                                                                          |
| Queue failures    | Retained failed queue deliveries, including older deliveries; not the number of currently open dead letters |
| Failed jobs badge | Total unresolved database dead letters visible to admins; the table lists up to 100                         |

### Crawl cards and statuses

Each card shows the source, mode, creation time, limits, status, progress, and task breakdown. **Finished URLs** = successful + skipped + failed. The denominator is discovered tasks and may grow while new links are found. A full progress bar means every discovered task settled, not that every page was stored successfully.

| Status    | Meaning                                                                                      |
| --------- | -------------------------------------------------------------------------------------------- |
| Pending   | Run exists; workers have not started it yet                                                  |
| Running   | At least one task remains pending, queued, or processing, possibly waiting for backoff       |
| Completed | All tasks settled with no permanently failed tasks; skipped URLs are possible                |
| Failed    | All tasks settled and at least one failed permanently; successful documents remain available |

Choose **View details** for a breakdown and up to 100 recent task errors/skipped notes. Notes may include transient errors, so read their current task status. Reopen details to refresh that snapshot. Choose **View documents** to browse all retained documents for that source, including earlier crawls; the link is not a filter to this one run.

## Find and inspect results

Open **Search library**.

- Leave **Keywords** blank to browse documents across the selected source(s).
- Enter terms to run indexed English full-text search over current cleaned content. Matches have highlighted snippets. This searches your stored archive, not the live web.
- Select a source to narrow the results. **All sources** combines them.
- Use **Previous/Next** to move through pages of 20 results. The result count describes the current search/filter.
- Open a document title to read it. The source URL opens the original website.

Search supports ordinary words and the database's web-search syntax, including quoted phrases and `OR`. Very common English stop words alone may produce no results. Keyword search excludes pages marked removed; blank-keyword browsing retains them with a removal label.

The document view includes structured content, extracted fields where configured, source URL, saved versions, outgoing links, and raw fetch details. The links section records what the original page linked to; not every link is necessarily permitted or included in the crawl budget.

**Raw HTML and fetch details always shows the latest captured response for that page.** Selecting an older cleaned version does not select an older raw response. HTTP raw HTML is the response body; browser raw HTML is the rendered DOM. Raw HTML is displayed as text rather than executed.

## Re-crawl and compare versions

1. Complete an initial crawl.
2. Start an incremental crawl for the same source with a sufficient budget.
3. Open a collected document and use **Document version** to select a saved snapshot.

An unchanged page keeps its version, even after repeated full crawls. HTTP sites can return 304 with ETag/Last-Modified validators; stored links can still be traversed. Browser sites use cleaned-content hashes. Changes to structured content or extracted fields can produce a new version; changing extraction settings can therefore affect versioning too.

An explicit 404/410 marks a known page removed and keeps its previous content/history. A missing link, exhausted budget, failed request, or unvisited page does not prove removal. A removed page can remain accessible through blank-keyword browsing and its document URL.

For repeatable changes, use the [controlled local fixtures](#benchmarks-and-assignment-evidence) rather than relying on a live site changing at the right moment.

## Recover failed jobs

Workers retry transient network errors, timeouts, 429, and server errors with exponential backoff and jitter, respecting `Retry-After`. A normal transient job has up to three queue attempts. Permanent client/validation errors can enter the dead-letter queue sooner, so an attempt count of one is not necessarily wrong.

On the admin dashboard:

1. Read the failed URL and explanation. Expand **Technical details** for the original extraction/schema error when present.
2. Fix the cause: correct source settings, restore local fixtures, or wait for an unavailable service. Do not bypass robots rules or bot detection.
3. Choose **Retry** once. The job is re-enqueued, its crawl can become running again, and the open dead letter disappears.
4. Follow the crawl and inspect the document or new error after completion.

Retrying an old crawl may conflict with another active crawl for the same source; let the current one finish first. Retrying does not expand the original crawl's page/depth limits or clear all historical queue failures. Counts of attempts can include earlier executions.

Disabled sources cannot be retried. The API returns a clear error without reopening the crawl or removing its failed-job record. If a source is disabled after work was queued, the worker records a terminal failure without fetching the page, allowing the crawl to finish instead of remaining running. This applies to the retired League Builds/MOBAFire source; its historical HTTP 403 is retained. Use one of the enabled sources for a new crawl.

If a worker dies mid-task, BullMQ detects an expired lock and recovers the job. Allow roughly a minute for the demonstration. Duplicate delivery is expected and writes are idempotent. Keep PostgreSQL and Redis available and persistent.

## Terminals, logs, and service controls

Docker does not create a VS Code terminal for each workspace. Open terminals yourself in the project root, or use each container's **Logs/Exec** tabs in Docker Desktop.

API terminal:

```powershell
docker compose logs --tail=100 -f api
```

Worker terminal:

```powershell
docker compose logs --tail=100 -f worker
```

Status or all-service logs:

```powershell
docker compose --profile demo ps -a
docker compose --profile demo logs --tail=100 -f
```

Ctrl+C on a **logs command** ends the log stream only. Workers log ready, started, completed/skipped, retrying and failed events with container identity, task/delivery IDs, attempt and elapsed time. Finished crawl tasks also show the crawl ID, URL and HTTP status or skip reason. AI jobs log their start and finish without exposing prompts, answers or model reasoning. A quiet worker is normal when there are no jobs. Use `docker compose logs --tail=0 --timestamps -f worker` to follow only new activity.

Open shells inside containers when needed:

```powershell
docker compose exec api sh
docker compose exec worker sh
```

### Scale, stop, and resume

```powershell
docker compose up -d --no-deps --scale worker=4 worker
docker compose up -d --no-deps --scale worker=1 worker
docker compose stop worker
docker compose up -d --no-deps worker
```

Scaling creates separate worker containers. `WORKER_CONCURRENCY` controls simultaneous jobs inside each container; it does not replace distributed replicas or increase the shared host rate allowance. Stopping workers pauses processing across all crawls, not one selected crawl; in-flight tasks may finish during graceful shutdown.

Stop everything, retaining containers and stored data:

```powershell
docker compose --profile demo stop
```

Resume the demo stack:

```powershell
docker compose --profile demo up -d
```

Remove containers/network while retaining the database and Redis volumes:

```powershell
docker compose --profile demo down
```

Use `--profile demo` when stopping a demo stack so the fixture service is included. After `down`, run the start script or `up` to recreate containers.

### Apply code or environment changes

Docker runs the built copy of your code. It does not hot reload edits in your checkout.

```powershell
# Frontend/API changes
docker compose up -d --no-deps --build api

# Worker changes
docker compose up -d --no-deps --build worker

# Shared package changes
docker compose up -d --no-deps --build api worker
```

To rebuild and reconcile the whole demo stack, use `node scripts/start.mjs --demo -d`. Frontend files need an API image rebuild even though they have no separate frontend build tool. Refresh the browser after deployment; use Ctrl+Shift+R if it still displays an old asset.

For `.env` changes, `docker compose --profile demo up -d` recreates services whose resolved configuration changed. A plain `docker compose restart` does not load new container environment values. Keep the existing database password consistent with its initialized volume; changing `POSTGRES_PASSWORD` does not change an existing PostgreSQL role's password.

## Export and preserve data

Export all current documents with every retained cleaned version:

```powershell
New-Item -ItemType Directory -Force artifacts | Out-Null
docker compose exec -T api node scripts/export.mjs
docker compose cp api:/app/artifacts/documents.json artifacts/documents.json
```

The first command creates a host output directory. The exporter runs inside the API container; the copy command brings its file onto your computer. Containers and your checkout have separate filesystems.

The JSON contains `exportedAt` and a `documents` array. Each document includes structured content, fields, links, source identity, current version, and a `versions` array of cleaned snapshots. This is a sample-data export, not a complete database/raw-response/queue backup. It includes all sources, so separate real data from fixtures before preparing submission data. Source licenses also apply to exports.

Check counts in PowerShell:

```powershell
$export = Get-Content -Raw -Encoding UTF8 artifacts/documents.json | ConvertFrom-Json
$export.documents | Group-Object site | Select-Object Name, Count
$export.documents | Where-Object { $_.versions.Count -gt 1 } | Select-Object title, url
```

After `npm.cmd ci`, you can alternatively run `node scripts/export.mjs` on the host; it logs in through the API using `.env` and writes directly to host `artifacts/`. Set `API_URL` if your API uses a different address.

### Persistence and database inspection

PostgreSQL/Redis named volumes retain data across ordinary restarts and `down`. Keep `.env` separately so the initialized database credentials remain available. `artifacts/` is gitignored; preserve needed exports and evidence elsewhere before deleting it or replacing containers.

Open a PostgreSQL console with the configured user/database:

```powershell
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Useful read-only queries:

```sql
SELECT s.name, count(v.page_id) AS stored_documents
FROM sites s LEFT JOIN pages p ON p.site_id=s.id
LEFT JOIN document_versions v ON v.page_id=p.id AND v.version=p.current_version
GROUP BY s.id, s.name ORDER BY s.name;

SELECT status, count(*) FROM crawl_tasks GROUP BY status;
SELECT count(*) FROM outbox_events WHERE published_at IS NULL;
```

Use `\q` to leave psql. Avoid manual frontier/queue mutations; normal API actions preserve the transactional invariants.

For a PostgreSQL backup, create the binary dump inside its container and copy it out rather than piping binary data through PowerShell:

```powershell
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/league-archive.dump'
docker compose cp postgres:/tmp/league-archive.dump artifacts/league-archive.dump
```

That dump covers PostgreSQL, including raw responses and versions; it does not back up Redis. Quiesce API writes/workers if you need matching database/queue state. Test restoration in a separate database before relying on any backup. Disaster recovery after loss of durable queue/database storage is outside Phase 1's tested guarantees.

**Destructive reset:** `docker compose --profile demo down --volumes` deletes the project's database and Redis volumes. Run it only when you deliberately want to erase stored sources, documents, history, accounts, and queue state. It is not a normal troubleshooting step.

## Use the API

Log in through the frontend, then open **API docs** at `http://localhost:3000/docs/`. Swagger uses the same browser session. `/openapi.json` provides the specification. `/health` is public; data endpoints require authentication. Sessions expire after one hour.

For scripts, log in and send a bearer token. This PowerShell example prompts for credentials without putting your password directly in the command:

```powershell
$credentials = Get-Credential -Message 'League Archive account'
$loginBody = @{ email = $credentials.UserName; password = $credentials.GetNetworkCredential().Password } | ConvertTo-Json
$session = Invoke-RestMethod -Uri http://localhost:3000/auth/login -Method Post -ContentType 'application/json' -Body $loginBody
$headers = @{ Authorization = "Bearer $($session.token)" }
Invoke-RestMethod -Uri 'http://localhost:3000/documents?limit=20' -Headers $headers
Invoke-RestMethod -Uri 'http://localhost:3000/search?q=champion' -Headers $headers
```

Use Swagger for exact request/response schemas. Collection queries accept `limit`/`offset`; documents/search also accept `siteId`. API pagination permits at most 100 rows per request.

| Route                                   | Purpose                                                   |
| --------------------------------------- | --------------------------------------------------------- |
| `GET /health`                           | Public dependency health, queue counts and active workers |
| `GET /sites`, `POST /sites`             | List sources; admin adds a source                         |
| `GET /crawls`, `POST /crawls`           | Recent runs; admin starts a crawl                         |
| `GET /crawls/:id`                       | Progress and latest task errors                           |
| `GET /documents?siteId=&limit=&offset=` | Current documents                                         |
| `GET /documents/:id?version=`           | Current or historical structured document                 |
| `GET /documents/:id/versions`           | Version history                                           |
| `GET /pages/:id/raw`                    | Latest captured HTML, headers, status and timing          |
| `GET /search?q=&siteId=`                | Indexed search with marked snippets                       |
| `GET /dlq`, `POST /dlq/:id/retry`       | Admin inspects and retries failed tasks                   |

## Develop with workspace terminals

```text
apps/api/                   HTTP, authentication and composition
apps/worker/                BullMQ processing and lifecycle
apps/web/public/            Frontend served by the API
packages/application/       Models, schemas, ports and use cases
packages/infrastructure/    Database, queue, fetch and parser adapters
database/migrations/        Ordered SQL migrations
config/                     Local fixture and real-source profiles
scripts/                    Setup, migration, checks, benchmarks and exports
docs/                       Usage guide, submission report and evidence assets
```

Keep crawl decisions in application use cases and I/O in adapters; construct dependencies in app bootstraps. Source-specific extraction belongs in configuration. For Phase 2, preserve stable page IDs, immutable `(page_id, version)` identities, ordered blocks, source language, patch context and provenance. Derived indexes should consume version-created events with idempotent writes outside the crawl transaction. Default retrieval to current, nonremoved versions and retain the cited version when producing answers.

Use Docker for normal operation. For the earlier `npm -w` workflow with hot reload, keep database/Redis in Docker and run API/worker on the host.

1. Start the stack normally so migrations and dependencies are ready, then stop its application processes:

   ```powershell
   docker compose stop api worker
   npm.cmd ci
   npm.cmd run build:packages
   ```

2. Check host connection values in `.env`: `DATABASE_URL` must point to `localhost:5433` with your existing PostgreSQL user/password/database, and Redis must use `REDIS_HOST=localhost`, `REDIS_PORT=6380`. Docker-only hostnames `postgres` and `redis` do not resolve on Windows. Port 6380 keeps the project Redis separate from any local service using 6379. URL-encode special characters in the database password. Compose supplies its own container connection values independently.
3. Start two terminals:

   ```powershell
   # API terminal; also serves the frontend
   npm.cmd run dev -w @scraper/api
   ```

   ```powershell
   # Worker terminal
   npm.cmd run dev -w @scraper/worker
   ```

4. Open `http://localhost:3000`. There is no frontend `-w` command: refresh after editing `apps/web/public/`. The API/worker `tsx watch` commands reload their application source. Rebuild shared packages and restart the apps after shared-package changes.

Native browser workers also need a host Chromium installation:

```powershell
npx.cmd playwright install chromium
```

Docker's browser installation is not shared with your host. The internal fixture aliases such as `fixture-static` also work only inside Docker. For native worker tests, add a source using `http://localhost:8081/static/` (or `/browser/` with browser mode, or `/catalog/`) and explicitly include `localhost` in `LOCAL_CRAWL_HOSTS`. Only one localhost source can exist at a time because hostnames are unique. Do not mix host-local sources with Docker workers, where localhost refers to the worker container itself. Docker is the simpler workflow for all three fixtures together.

Stop host API/worker terminals before resuming the Docker application services to avoid port conflicts and workers consuming tasks with the wrong network configuration.

### Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
```

Database/Redis integration tests are enabled with `TEST_DATABASE_URL` and `TEST_REDIS_URL`; use host-accessible addresses. PostgreSQL tests create/drop a uniquely named schema, and limiter tests use unique temporary keys. Without those settings, integration tests are skipped.

Browser UI smoke checks require a running API and searchable documents:

```powershell
# With fixtures already seeded and crawled
node scripts/ui-smoke.mjs
```

The default query is `synthetic`. Set `UI_QUERY` to a word in your existing data if testing a real library. If using installed Edge on Windows, set `$env:BROWSER_CHANNEL='msedge'`; set `$env:API_URL` for another API address. Screenshots are written to `artifacts/ui-*.png`.

## Configuration reference

| Setting                                             | Used for                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Initial database settings and Compose connections                                        |
| `DATABASE_URL`                                      | Native app database connection; Compose supplies its own value                           |
| `REDIS_HOST`, `REDIS_PORT`                          | Native app Redis connection; Compose uses its service hostname                           |
| `API_PORT`                                          | Host-facing API/frontend port; default 3000                                              |
| `JWT_SECRET`                                        | Session signing secret; at least 32 characters. Changing it invalidates existing tokens. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`                     | Initial admin account                                                                    |
| `VIEWER_EMAIL`, `VIEWER_PASSWORD`                   | Initial viewer account; email must differ from admin                                     |
| `COOKIE_SECURE`                                     | `false` for local HTTP; use `true` with HTTPS deployment                                 |
| `CRAWLER_USER_AGENT`                                | Descriptive bot name/version and contact address                                         |
| `LOCAL_CRAWL_HOSTS`                                 | Explicit trusted local hosts allowed to use private addresses/nonstandard ports          |
| `WORKER_CONCURRENCY`                                | Jobs per worker container, 1–16; default 2                                               |
| `API_URL`                                           | API address for helper scripts; overrides localhost/API_PORT                             |
| `ENV_FILE`                                          | Alternate settings file for helper scripts; Compose itself needs `--env-file`            |
| `COMPOSE_PROJECT_NAME`                              | Stack name; benchmark/crash helpers must target the same project as the API              |

The default Compose ports bind to loopback. Public hosting, TLS, and production deployment require additional configuration; the local start command is not a public deployment.

## Troubleshooting

| Symptom                                                | Check and action                                                                                                                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend does not open                                 | Check Docker is running, `docker compose ps -a`, API logs, and `API_PORT`; run `/health` to distinguish a browser problem from service failure.                                                                        |
| UI still looks old                                     | Rebuild the API image, then refresh. Editing the checkout alone does not update a running image.                                                                                                                       |
| Source saved but no documents                          | Saving only configures it. Start a crawl, inspect its task breakdown, and choose **View documents**.                                                                                                                   |
| All counters stay pending                              | Check active workers, PostgreSQL/Redis health, worker startup errors, and pending outbox count.                                                                                                                        |
| Progress reaches 100% but documents are fewer          | The limit/progress count URLs, including skips, failures, 304s, and removals. Read the breakdown.                                                                                                                      |
| `Private and reserved addresses are not crawl targets` | Verify DNS/VPN/proxy answers and the hostname. Update older code to commit `a5099ed` or later and rebuild API/worker; that fixed a rule falsely rejecting public IPv4. Keep actual private-address protection enabled. |
| `Disallowed by robots.txt`                             | Expected policy enforcement. Choose an allowed path or another source; changing fetch strategy does not override robots.                                                                                               |
| `robots.txt returned ...` or a network error           | Page content was not fetched. Wait for retry or resolve connectivity; rules refresh after the one-hour cache expires.                                                                                                  |
| No readable content blocks / `Document rejected`       | Inspect raw HTML. Verify content selector, HTTP versus browser strategy, and ready selector. Exclude irrelevant file pages. Correct the existing source, then retry affected jobs.                                     |
| JavaScript page has only a title or shell              | The ready selector may appear before data loads, or a required script/API host is blocked. Inspect requests and approve only necessary resource hosts.                                                                 |
| 429 / 503 / timeout                                    | Allow backoff and Retry-After; lower the rate if appropriate. More workers do not remove site limits.                                                                                                                  |
| HTTP 403 or CAPTCHA                                    | Do not bypass the restriction. Check permission and pick another source if necessary.                                                                                                                                  |
| Page limit was not reached                             | Check depth, same-origin boundaries, link pattern, robots restrictions, and whether links are present in the chosen fetching strategy.                                                                                 |
| Search returns nothing                                 | Clear keywords and source filter. Search only stored, current, nonremoved content; blank browsing also shows removed documents.                                                                                        |
| No new version after re-crawl                          | Cleaned content has not changed, or a validator returned 304; this is expected deduplication.                                                                                                                          |
| Cannot log in after changing `.env` password           | Existing stored passwords are not reset by account seeding. Use the original account password or deliberately administer the account in PostgreSQL; do not erase the database merely to change a password.             |
| 401 after working for a while                          | Session may have expired or JWT secret changed. Log in again.                                                                                                                                                          |
| 409 on start/retry                                     | Another crawl for the source is active, or the job was already retried. Inspect the current run.                                                                                                                       |
| Native app says `ENOTFOUND postgres` / `redis`         | Use localhost and the published ports in host settings; those names are Docker service names.                                                                                                                          |
| Native browser executable missing                      | Install host Chromium with Playwright, or run the packaged Docker worker.                                                                                                                                              |
| Export cannot be found on your computer                | A container export is inside `/app/artifacts/`; use the copy command above.                                                                                                                                            |
| Docker CLI hangs while the app still responds          | Check Docker Desktop and `docker context ls`. Container processes can keep running while the management API is unresponsive. Preserve volumes; investigate Docker Desktop before resetting anything.                   |

## Benchmarks and assignment evidence

Use the local fixtures, not a public website at the fixture's test rate. With no other crawl active and host dependencies installed:

```powershell
node scripts/benchmark.mjs
node scripts/faults.mjs --crash
```

The benchmark changes the actual worker service to 1, 2, then 4 replicas and measures the same 601 existing pages. It writes JSON/CSV and leaves four workers running. The crash suite needs at least two replicas and deliberately kills a worker from the configured stack. It exercises 429, timeout, permanent failure/retry, recovery, changed content, and removal against the static fixture. It updates fixture state as part of those scenarios.

Set `ENV_FILE`, `API_URL`, and `COMPOSE_PROJECT_NAME` consistently when targeting another stack. Python plus matplotlib can plot benchmark results with `python scripts/plot-benchmark.py`; Python is not needed to run the scraper.

For a lighter failure check without killing a container, omit `--crash`. Results go to `artifacts/faults.json`; allow roughly a minute for recovery after a killed worker's lock expires. These checks intentionally change fixture state.

The fixture controller is available at `http://localhost:8081/control`. For manual version/removal experiments:

```powershell
$fixtureState = @{
  revision = 2
  delayMs = 80
  failures = @{}
  gone = @()
} | ConvertTo-Json -Depth 4
Invoke-RestMethod http://localhost:8081/control -Method Post -ContentType 'application/json' -Body $fixtureState
```

Changing `revision` changes fixture content; re-crawl to observe a new version. Add a known fixture path to `gone` and re-crawl to exercise 404/removal. A failure entry such as `"/static/": { "status": 429, "times": 1, "retryAfter": 2 }` produces one rate-limit response; omitting `times` makes it persistent. Send empty `failures` and `gone` to restore normal responses. Each update resets fixture request counters. Use `scripts/faults.mjs` for the complete automated sequence.

See [the report](project-report.md) for the architecture, measured results and limitations. Local fixtures are separate from real-source evidence.

## Ask questions with RAG and GraphRAG

### Prepare the local models once

Install Ollama, then download the models:

```powershell
ollama pull qwen3.5:4b
ollama pull qwen3-embedding:0.6b
ollama list
```

Keep Ollama running. The embedding model turns text into 1,024-dimensional vectors. The chat model rewrites questions, extracts graph relationships and writes answers. There is no hosted API charge; local electricity and hardware costs are not measured. The first request may spend a minute loading models, while later requests reuse them. Close memory-heavy GPU applications if model loading fails.

Run the project normally with `node scripts/start.mjs --demo -d`. Native workers use `OLLAMA_URL=http://localhost:11434`; Docker workers use `http://host.docker.internal:11434`. Set `DOCKER_OLLAMA_URL` for a different server. On Linux the Compose host-gateway mapping is supplied, but Ollama must listen on an address reachable from the container. Keep that service on a trusted network. The API never calls Ollama directly.

The default configuration uses `RAG_ENABLED=true`, `RAG_EMBEDDING_MODEL=qwen3-embedding:0.6b`, `RAG_CHAT_MODEL=qwen3.5:4b`, `RAG_MODEL_TIMEOUT_MS=120000` and `RAG_MAX_DISTANCE=0.6`. The distance threshold is a retrieval setting, not a confidence score. A different embedding model must support the stored 1,024 dimensions; changing dimensions requires a vector-table/index migration. Re-index after changing models. Cache keys include the actual model digest, so different weights do not share embeddings. Workers read model identity at startup: restart them after pulling or changing model weights. Tags can change; the report records the exact local digests used for its measurements.

### Index saved pages

Crawling and indexing are separate. Crawling saves the source archive; indexing prepares it for questions. As admin, open **Ask > Indexing and model usage**, choose a source, a small page limit and a chunk setting, then select **Index pages**. Leave **Extract graph** checked to build graph evidence too.

The chat's coverage notice separates saved pages from pages ready for search in the selected chunk profile. A 100-page sample is not the entire archive: a champion can appear in the library and still be absent from chat. **Only pages not indexed yet** is checked by default in the UI, so successive batches fill missing pages instead of selecting the same initial sample. Uncheck it when deliberately rebuilding an existing index, for example after changing extraction prompts. This skips pages already enrolled at their current version; it does not retry failed embeddings or extraction. Use their failed-job retry controls after fixing the cause. The API keeps `missingOnly: false` as its default for existing scripts; `node scripts/index-rag.mjs --site=SOURCE_UUID --limit=50 --missing` requests missing pages explicitly.

The two chunk settings target 180 words with 30-word sentence overlap, or 360 words with 60-word overlap. Boundaries follow headings and complete sentences/list items/table rows. A single oversized row is kept intact rather than silently split or truncated. Each chunk retains its page, version, URL and heading path.

For the supplied 300-document sample, with host dependencies installed:

```powershell
node scripts/index-rag.mjs --sample --profile=balanced
node scripts/index-rag.mjs --sample --profile=compact --no-graph
```

`--sample` reads the delivered JSON and queues its page IDs; those IDs must exist in your database. It does not import missing documents. For a fresh collection, omit `--sample`, use the UI, or specify `--site=SOURCE_UUID --limit=50`. `--file=PATH` selects another sample. Docker-only operation can run this helper in the API container after copying the sample there; the UI is simpler when no host dependencies are installed.

Watch the page/chunk counts, completed embedding/extraction counts, model token totals and failed jobs in the same screen. Each worker processes one AI job at a time alongside its crawl work. More workers share the same caches; local GPU inference may remain the bottleneck. Interactive questions take priority over background extraction. A job already running finishes before the worker takes the next one.

Re-indexing unchanged content reuses embeddings and extraction results. Once a page is enrolled, a new saved version automatically queues its replacement. Old versions immediately stop being retrieved; old graph evidence is removed during replacement, and facts supported elsewhere survive. Removed pages stop contributing as well. If you change extraction prompts, re-index to refresh existing graph facts; prompt fingerprints prevent stale cache reuse.

### Ask and check an answer

1. Open **Ask** and start a new chat or reopen a saved conversation. Messages and validated answers are saved to your account in PostgreSQL. Other accounts cannot list or open your chats. You can ask follow-ups such as "Which roles does he have?" after discussing a named champion.
2. Choose **Hybrid RAG** or **GraphRAG**. Hybrid combines keyword and vector ranking. GraphRAG also follows supported outgoing relationships for two hops.
3. Optionally filter a source. A filter applies to keyword results, vector results and graph evidence. Clear it when a question needs different sites.
4. Select **Ask**. The browser waits for the queued worker job; you can follow its activity with `docker compose logs -f worker`.
5. Read the answer and its numbered citations. Each numbered citation opens the original URL. Its source card shows the snippet and version; **Read saved version** opens the archived content that supported the answer. Short numeric quotes show surrounding text for context. **Retrieved passages** lets you inspect what the model actually received.

The notice under the composer shows the active source restriction and search-ready page count. **Search all sources on my next question** clears a restriction without resending anything. Reopening a conversation restores its last settings; **New chat** starts with all sources. Each filtered answer also records that other websites were excluded. For example, an item question restricted to the Spanish champion encyclopedia cannot use the Wiki's item data.

Choose **Answer language: English** to receive English explanations even from Spanish passages; literal citation quotes keep the original language. Spanish and **Match my question** are also available. Enter sends a message; Shift+Enter adds a line. Saved conversations survive a browser refresh and container restarts. **New chat** starts a separate context; it does not erase older conversations. A conversation accepts one pending question at a time, up to 200 turns. The model receives at most six recent completed turns (each prior answer capped at 1,800 characters) for reference resolution; full history remains readable in the chat. Failed turns are excluded. This is conversation context, not a permanent personal profile.

The activity indicator reports real queued job stages: preparing models, resolving the question, preparing search, retrieving passages, following graph edges, writing the answer and checking citations. It shows elapsed time, not private model reasoning or an estimate of confidence. Answers appear after citation validation rather than streaming unchecked claims. If you leave or refresh during a job, reopen the conversation to resume watching it. Recent answers help resolve names and pronouns, but retrieval must establish facts again; an earlier assistant answer is never accepted as evidence.

Try `What purchase cost does the Wiki snapshot list for Long Sword?`, then `Which roles does Renekton's brother have?`. For a cross-site comparison, ask why the saved Health Potion prices differ. The Data Base record is explicitly a Classic edition; its price must not be presented as the Wiki's current-edition price.

When evidence is insufficient, the answer is `I don't know based on the provided information.` Citations to unknown chunks or quotes absent from a retrieved chunk are discarded; a claim without a valid citation is removed. This checks references and quoted evidence, not logical entailment of every sentence. Evaluate answer correctness separately. A model can still misunderstand a passage, miss a relationship or refuse despite having enough evidence.

For a poor answer, first check the source filter, then find the subject in the library and check indexing coverage. Read the retrieved passages: unrelated champions indicate missing or weak evidence, not a reason to trust a fluent answer. A stat question such as "what should I buy to gain move speed" can list supported movement-speed items; it cannot establish an optimal champion build from item statistics alone. Check game mode, patch and item variant before using a recommendation. Add sources when the needed information is genuinely absent, after reviewing crawling rules and permission; more duplicated or conflicting pages can make answers worse.

Keyword matching uses the individual chunk rather than letting a match elsewhere on the same page qualify an unrelated passage. Ordinary questions exclude sections headed **Patch History** or **Version History**; the question planner enables them for explicit historical or patch questions. This is a narrow metadata rule, not proof that every other passage describes today's game. Saved pages can still contain special modes or older examples. Keep inspecting source dates, headings and quotations.

The citation check also drops a claim when it contains numerical tokens absent from its verified quotes, such as claiming 300 gold while quoting a 900-gold recipe, or naming V14.15 while quoting V14.1. This conservative check can discard valid calculations or differently formatted values. It does not prove that the right number belongs to the right item, or that a sentence follows logically from its citation.

### Explore the graph

Open **Graph**, search an entity name and choose a result. Set one, two or three hops and an optional source filter. Click a relationship line or its text button to see the supporting source/version and passage. The bounded diagram shows up to 20 entities and 30 relationships; the accompanying list includes the returned relationships. Colours distinguish entity types. The graph attached to an answer contains the facts/evidence supplied for that answer, which may be smaller than the general neighborhood.

Both graph views display known Spanish roles, statistics, regions, champion names and relationship labels in English. Search accepts the full English display name or the original name. This is a reviewed display vocabulary, not another model call; unrecognized names retain their source spelling. Stored names, entity identities and supporting quotes are unchanged. Quotes keep their original language so you can verify them against the saved page. Existing graphs receive these labels without re-indexing.

[The ontology](../graph/ontology.md) lists the seven entity types, seven allowed relationship types and identity rules. Name normalization and a reviewed role/stat vocabulary merge aliases; fuzzy guesses are not used. Numeric item IDs keep variants separate. Selector fields supply facts already extracted in Phase 1. The model extracts supported relationships from the remaining text. Historical patch sections are excluded from current graph extraction; they remain available as passages with their heading context.

### Relate this implementation to the Session 18 handbook

The handbook describes both entity-level retrieval and global search over community reports. This project implements entity-level graph retrieval combined with keyword/vector passages. It does not build node summaries, node-summary embeddings, communities or community reports. A question about themes across the entire archive therefore has no global-search guarantee; the answer still uses a bounded set of passages.

For `Which roles does Renekton's brother have?`, follow these steps:

1. The saved Renekton passage supplies an explicit relationship to Nasus. Extraction stores that relationship with its exact supporting text.
2. Identity rules join observed mentions of Nasus to the same Champion node. His page supplies separate HAS_ROLE edges.
3. At question time, name/alias matching finds Renekton. Two outgoing hops reach Nasus and then his roles; their evidence retrieves the pages behind the chain.
4. The worker combines those passages with keyword/vector results. The answer must cite retrieved text, and the returned subgraph lets you inspect the relationships it received.

One hop reaches the brother; the second reaches his roles. The assignment explicitly requires at least two hops, so this differs from the handbook's one-hop example. Seeds come from names/aliases rather than similarity over node summaries. Both retrieval modes share the selected chunk profile; compact and balanced are comparison settings, not separate graph/vector corpora.

The handbook's example strength score is not stored here. The UI exposes supporting passages instead; neither a valid extraction nor a literal citation is a calibrated confidence score. Keep this distinction when explaining results: evidence can be traced and still be misunderstood by the model.

### Failed AI jobs

The admin indexing panel lists failed embedding, extraction and answer jobs with their reasons and a **Retry** button. Network/server failures use the same three-attempt exponential-backoff pattern as crawling. Invalid JSON, unsupported spans or incompatible graph endpoints are rejected into this durable failed-job queue. Correct the model/prompt/configuration before retrying. Rejected extraction responses and their reasons are cached in `rag_extraction_cache.rejection`. Retrying unchanged input reuses the rejection; change the relevant prompt, model or source content before expecting a new extraction call. Do not weaken validation just to remove an error count.

On worker startup, unfinished database jobs are checked against their Redis deliveries. A missing delivery is published again through a new outbox event; a live processor holding its database lock is left alone. Failure history is retained even after a successful retry. `GET /rag/status` shows aggregates, model usage and recent failures. `POST /rag/jobs/:id/retry` retries one failed job through the outbox. This is separate from a crawl's URL failures in the original dashboard.

### Follow the code

The useful path to read is:

1. `packages/application/src/rag/chunkDocument.ts`: convert ordered source blocks into bounded chunks.
2. `packages/application/src/rag/ProcessAiJob.ts`: orchestrate indexing, retrieval and cited answers through ports.
3. `packages/infrastructure/src/rag/OllamaModel.ts`: the replaceable model adapter; no model SDK is needed elsewhere.
4. `PostgresRagIndex.ts`: embeddings, current-version joins, source filters and hybrid ranking.
5. `PostgresKnowledgeGraph.ts`: identities, aliases, evidence and recursive traversal.
6. `apps/worker/src/AiWorkerApplication.ts`: retries, recovery and outbox dispatch.
7. `apps/api/src/modules/rag/rag.routes.ts` and `apps/web/public/rag.js`: authenticated job submission and the user interface.

A question rewrite produces at most three searches, one per named comparison subject where needed. When the question explicitly names a website, the rewriter can scope that search to an indexed source ID; a user-selected source filter always takes precedence. Each planned search retains two leading candidates before rank fusion, with a per-page cap to preserve comparison subjects. Graph mode adds evidence from relevant outgoing ontology edges, preserving two leading passages per planned search so graph facts do not displace every comparison subject. The explorer can show relationships in both directions; answer traversal avoids expanding through shared roles/statistics to unrelated entities. Generation sees bounded passages and compact graph facts. There are no open-ended agent/tool loops.

### API additions

`POST /ask` accepts `{ "question": "...", "mode": "rag", "profile": "balanced" }` with optional `siteId`. `GET /search/hybrid?q=...` accepts optional `siteId` and `profile`. Both return **202** with `id` and `statusUrl`, because embedding and generation run on workers. Poll `GET /rag/jobs/:id` until `completed` or `failed`; the completed job's `result` contains the answer/citations/subgraph or scored hybrid results. Users can inspect their own jobs; admins can inspect all jobs.

Graph endpoints are `GET /graph/nodes?q=...` and `GET /graph/nodes/:id/neighbors?depth=2`. Admin-only indexing uses `POST /rag/index`; source/limit/profile/graph settings match the UI. Swagger documents these alongside the Phase 1 API.

`GET /rag/coverage?profile=balanced` returns each source's saved, indexed and fully embedded page counts. `POST /rag/index` also accepts `missingOnly: true` to skip current enrolled versions. With `false`, it deliberately re-indexes them. Search-ready counts describe embedding completion, not graph completeness or answer correctness.

## Evaluate retrieval and answers

`eval/questions.json` contains 30 questions: 10 single-fact, 6 multi-source, 8 multi-hop, 2 listing and 4 unanswerable. Expected answers include source URLs and checked evidence from stored versions. Finish indexing before recording final comparison results.

```powershell
node scripts/evaluate-rag.mjs --profile=balanced --mode=both
node scripts/evaluate-rag.mjs --profile=compact --mode=rag
```

The evaluator waits for background indexing to settle, then submits questions through the authenticated API, polls their jobs and submits answer grading as another worker job. It saves progress after each answer and resumes successful entries when rerun. Results record the source commit, prompt/question hashes and retrieval-code fingerprint. A changed pipeline cannot silently resume an old run. Use a new `--output=PATH` to start a fresh experiment after changing code, models or prompts.

Results report per-category Recall@5, mean expected-source coverage in the first five passages, model-judged correctness and correct refusal rate for unanswerable questions. Recall@5 counts any expected URL; coverage exposes partial multi-source retrieval that this hit metric can hide. Both raw answers and citations are retained for inspection. The judge sees the verified expected answer/evidence; its scores still require review, especially translations, concatenated roles and partial answers.

The assignment calls for checking 10 judge decisions and 20 real alias merges against their evidence. `GET /graph/merges` supplies observed merge pairs with both sources. Read the report for the audit results and the limits of that review. Do not report model judgments as independent human verification.

For Docker-only evaluation, write under the writable artifacts directory and copy the results out:

```powershell
docker compose exec -T api node scripts/evaluate-rag.mjs --profile=balanced --mode=both --output=artifacts/eval/results-balanced.json
docker compose cp api:/app/artifacts/eval/results-balanced.json eval/results-balanced.json
```

With demo fixtures running and host dependencies installed, check the complete changed-page path:

```powershell
node scripts/rag-smoke.mjs
```

This changes the static fixture to revision 1, indexes it, asks a source-filtered question, changes it to revision 2 and checks that the next citation uses the new version. It removes only its synthetic RAG chunks after success, preserving source history. Run it when no other fixture test is active. The checked delivery evidence is in `eval/reindexing.json`.

### Walk through the project in your presentation

Use the restored/prepared database and keep Ollama running. These examples correspond to the recorded evaluation; model output can vary.

1. Open the library and a saved document. Show headings, selector fields, source URL and version history. This is the evidence both retrieval modes depend on.
2. In **Ask > Hybrid RAG**, ask `What purchase cost does the Wiki snapshot list for Long Sword?`. The saved selector says 350 gold. Open its numbered citation and **Read saved version**.
3. Ask `Compare the Wiki's Long Sword cost/stat with Data Base's Guardian's Horn cost/health.` in Hybrid RAG. Check both sources: 350 gold/+10 attack damage and 950 gold/+150 health. This demonstrates a question that needs two websites.
4. Ask `Which roles does Renekton's brother have? Establish the brother first.` in both modes. GraphRAG can follow Renekton to Nasus and then his Fighter/Tank roles. Inspect the returned relationships and their source passages; the baseline may find only Renekton's page.
5. In **Graph**, search Renekton, choose two hops and click a relationship. Explain that the diagram represents saved claims with evidence, not live game knowledge.
6. Ask `What is the current real-money USD price of every skin for Morgana?`. The recorded runs return the fixed unknown-answer refusal. The archive does not contain a complete current price list.
7. Run `node scripts/rag-smoke.mjs` from a host terminal with demo fixtures active. It proves the changed-page-to-new-citation path without editing a real website or counting synthetic pages as source data.
8. Open the report's comparison tables and explain one failure. In q13 graph mode can focus on historical prices despite receiving the right pages. A valid quote alone does not establish that the answer addresses the right version or question.

The report records the local judge's metrics and your confirmed source audits separately. Use them to explain both improvements and limits. The video is omitted per your updated requirement.

## Submission files

The handoff contains:

- `docs/user-guide.md`: this complete operating guide.
- `docs/project-report.pdf` and its editable Markdown source: the submission report.
- `docs/benchmarks/`: the report's measured chart, raw benchmark/failure results and source-validation evidence.
- `config/submission-sites.json`: the three selected source profiles and attribution notices.
- `artifacts/submission/documents.json`: the separately supplied 300-document sample with fields, source notices and retained versions.
- `eval/`: the 30 checked questions, recorded comparisons, source audits and reindexing evidence.
- `graph/ontology.md` and `prompts/`: the ontology and worker model instructions.
- `artifacts/submission/league-archive.dump`: the database with chunks, vectors, graph, source history and model jobs; local user accounts are removed.
- `artifacts/submission/submission-bundle.zip`: the complete source, report, sample and database handoff. Its manifest identifies the source commit, and `SHA256SUMS` records file hashes. Generated data and the bundle are gitignored.

A fresh checkout has an empty archive. Startup does not import the sample or collect live websites. To reproduce the collection, review current source policies and your crawler contact, register profiles, then start full crawls in the admin dashboard. The validation used page budgets of 115 for Wiki, 115 for the browser source, and 620 with depth 50 for the paginated source. Budgets include index/catalogue pages. Inspect a small run before increasing limits.

With host dependencies installed, register missing profiles using `node scripts/register-sources.mjs`. Existing profiles are preserved, so correct them through the procedure under [source configuration](#configure-a-real-source) if needed. After crawling, export and check:

```powershell
node scripts/export.mjs --submission
node scripts/check-submission.mjs artifacts/submission/documents.json
```

The focused exporter takes 100 current reference/detail documents per selected source, keeps all their versions and adds source notices. It excludes removed records, legacy hosts, catalogue seeds and records without extracted fields; a static reference article used as a seed is retained. It fails if any source has fewer than 100 eligible documents. Set `EXPORT_FILE` to change the output path. Ordinary `node scripts/export.mjs` exports the entire archive instead.

For Docker-only operation:

```powershell
New-Item -ItemType Directory -Force artifacts/submission | Out-Null
docker compose exec -T api node scripts/register-sources.mjs
# Start the real crawls in the dashboard and wait for completion.
docker compose exec -T api node scripts/export.mjs --submission
docker compose exec -T api node scripts/check-submission.mjs artifacts/submission/documents.json
docker compose cp api:/app/artifacts/submission/documents.json artifacts/submission/documents.json
```

### Restore the supplied Phase 2 database

The custom-format dump includes the archive, vectors, graph and model-job history. Use the pinned PostgreSQL 17.12 vector image in Compose. The supplied dump was exported with a 17.12 client and verified through a fresh restore. An older dump client can emit internal `pg_attver` metadata that an older server rejects; do not solve that by editing system catalogs or deleting data. It excludes local login accounts; API startup seeds accounts from your own private `.env`. Use a separate database for review so your existing archive stays available. These commands assume the Compose PostgreSQL service is running and its default user is `scraper`; substitute your `POSTGRES_USER` if different.

```powershell
docker compose stop api worker
docker compose cp artifacts/submission/league-archive.dump postgres:/tmp/league-archive.dump
docker compose exec -T postgres createdb -U scraper phase2_review
docker compose exec -T postgres pg_restore -U scraper --no-owner --no-acl --exit-on-error -d phase2_review /tmp/league-archive.dump
```

Choose an unused database name; `createdb` should fail if it already exists. Set `POSTGRES_DB=phase2_review` in `.env`. For native workspace processes, also change only the database name in `DATABASE_URL` to `phase2_review`, keeping the existing credentials and host port 5433. Docker derives its connection from `POSTGRES_DB`. Run `node scripts/start.mjs --demo -d` to migrate and start the restored project. Keep Ollama running to ask new questions. The restored chunks/graph can be explored immediately.

Redis is a separate queue store. Use a fresh Compose project for a separate review stack, or ensure this stack has no unfinished work before switching databases; do not point two active stacks at each other's queues. Restoring the dump does not require clearing either database or deleting volumes. The original database remains available by restoring the previous `.env` database names.

The checker works offline and validates document schemas, counts, uniqueness, fields and retained history. It does not establish permission, semantic completeness or JavaScript behavior; those are recorded separately in the report. Inspect the sample and use the UI to search `Aatrox`, filter sources, open raw fetch details and compare the Wiki Item article's versions. Source labels in an existing database may differ from fresh profile names.

Source content retains its recorded rights separately from the code license. The video was waived by the updated delivery requirement. Autoscaling is an optional bonus and is not implemented. CI results are available in [GitHub Actions](https://github.com/YahyaNashar22/distributed-web-scraper/actions/workflows/ci.yml).
