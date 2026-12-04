# League Archive - Phase 1 report

Prepared December 4, 2026. This report describes the delivered implementation and the three-source sample. The video was waived by the user's updated delivery requirement. Source rights and runtime limits remain part of the handoff.

## Theme and source selection

League Archive collects League of Legends reference knowledge: champions, abilities, items and related game mechanics. It preserves structured content and provenance for cross-source retrieval in Phase 2. Source language and game-patch context must remain visible when comparing records.

| Role                      | Selected website                                                               | Evidence                                                                                                                                      | Stored documents                             | Sample |
| ------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------ |
| A: static                 | [League Wiki](https://wiki.leagueoflegends.com/en-us/Item)                     | Article content in raw HTML; selector fields for name, stats, cost and license                                                                | 123, including 115 with the reviewed profile | 100    |
| B: JavaScript             | [La Enciclopedia del Invocador](https://lol-encyclopedia.vercel.app/champions) | Raw index has zero champion links; guarded browser rendering discovers 172. A 115-page browser crawl completed without failures               | 115                                          | 100    |
| C: pagination, 500+ pages | [League of Data Base](https://league-of-data-base.com/en/items)                | Catalogue has a Next link and 72 pages for 858 entries; crawler followed pages 2 through 10 and stored 620 distinct successful HTML responses | 620                                          | 100    |

The JSON sample contains exactly 300 current documents with selector fields and all their retained versions. Seventy-nine sampled Wiki documents have history, including the Item article with three versions. Version 2 added reviewed selector fields; version 3 preserved definition lists as term/value tables. These reflect richer extraction, not a claim that the remote source changed. Actual content-change, unchanged-content and removal behavior were verified with controlled local fixtures as allowed by section 2.3. Old versions remain queryable through the API and UI.

The browser source publishes in Mexican Spanish; the other two sources are English. Spanish text is kept as published, with source language recorded in the export. No LLM or AI extraction/translation is used. Phase 1 search supports keyword and champion-name lookup; it does not translate cross-language queries.

The original League of Items collection remains in the full local archive but is excluded from the submission sample. MOBAFire was replaced after its guide index returned HTTP 403. No block, login, paywall or CAPTCHA was bypassed. Synthetic fixtures are used only for repeatable failure tests and scaling measurements; they are not counted as live-source documents.

## Source compliance and provenance

The compliance review below records source scope and rights. The applied profiles and machine-readable notices are in [submission-sites.json](../config/submission-sites.json); exact counts, crawl IDs, timestamps, followed pagination URLs and raw/rendered hashes are in [source-validation.json](benchmarks/source-validation.json).

Wiki article paths were allowed by robots rules for the project bot; namespace and query links are excluded from new discovery. The browser source's robots URL returned 404, treated as no REP restrictions. Its navigation scope is limited to champion pages, with `ddragon.leagueoflegends.com` explicitly approved for the public data requests the page needs. Data Base's robots allows the English item catalogue, detail pages and pagination links; accounts, APIs, builds, donations, other languages and alternate patch paths are outside the configured scope.

A descriptive bot uses the public project issues URL as its contact. The shared rates are 0.5 requests/second for Wiki and 1 request/second for each new source. These are project settings, not published site limits. Stricter robots Crawl-delay takes precedence. The same hostname limit applies across worker containers and to browser network resources. Public fresh scripts may be served from Redis without a new network slot, but cached resources still pass address and robots checks.

The [publisher's licensing page](https://meta.weirdgloop.org/w/Meta:Copyrights) requires checking each wiki's actual license and retaining attribution. Wiki page footers identify text as [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Source titles, URLs, attribution, license notices and the cleaning/adaptation notice are retained. Wiki text adaptations keep that license; media are omitted. The other sources display Riot Data Dragon game content. Data Base's [terms](https://league-of-data-base.com/en/legal/terms) and [legal notice](https://league-of-data-base.com/en/legal/notice), and the Encyclopedia's [published project documentation](https://github.com/AlexMdz5620/LoL-encyclopedia), were reviewed. Public encyclopedia access is used for this noncommercial educational fan project under the conditions of Riot's [fan-content policy](https://www.riotgames.com/en/legal) and applicable terms. No site code, artwork, accounts or user builds are redistributed. Those game-content rights are not relicensed under the repository's ISC license or a new Creative Commons grant. Riot Games does not endorse or sponsor League Archive.

## Architecture

```mermaid
flowchart LR
    User[Browser or API client] --> API[API and static UI container]
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis and BullMQ)]
    Migration[One-shot migration container] --> PG
    Worker1[Worker container 1] --> PG
    Worker2[Worker containers 2 through N] --> PG
    Worker1 <--> Redis
    Worker2 <--> Redis
    Worker1 --> Sites[Approved websites]
    Worker2 --> Sites
```

Workers share PostgreSQL and Redis, not memory or files. The database owns URL deduplication, crawl budgets, raw fetches, versions, links, and dead letters. Redis owns queue state, cached robots rules, and shared domain rate slots. Browser processes are disposable per-worker resources; browser contexts are fresh per task.

The API and worker entry points compose application ports with concrete infrastructure adapters. Application code does not import Express, PostgreSQL, Redis or Playwright. Read repositories expose focused queries rather than adding a generic repository framework.

## URL lifecycle

```mermaid
flowchart TD
    Start[Admin transaction: crawl, seed task and outbox] --> Queue[Dispatcher publishes stable task ID to BullMQ]
    Queue --> Guard[Worker loads task, checks host and robots, acquires shared rate slot]
    Guard --> Fetch[HTTP or browser fetch, store latest raw response]
    Fetch --> Parse[Clean structured blocks and validate schema]
    Parse --> Save[Transaction: compare hash, save changed version and links]
    Save --> Discover[Discover unseen links within limits, write child outbox, finish task]
    Discover --> Queue
    Fetch --> Retry[Transient failure: backoff, jitter and Retry-After]
    Retry -->|Attempts remain| Queue
    Retry -->|Exhausted| DLQ[Durable dead letter]
    Parse -->|Invalid document| DLQ
    DLQ -->|Admin retries through new outbox event| Queue
    Guard --> Skip[Disallowed URL: mark skipped]
```

Publishing happens before the outbox event is marked delivered. A crash in between replays the same BullMQ ID. Database writes remain idempotent even if a completed queue ID has already aged out. Row locks serialize completion and frontier expansion per crawl, so competing workers cannot exceed the page budget or create duplicate versions. Fetching happens outside transactions.

Tasks receive three queue attempts. Network/server failures and 429 responses retry with exponential backoff and positive jitter; Retry-After sets a minimum delay. Final failures retain the URL, reason and durable attempt count. Failed queue jobs remain available for reconciliation if a worker loses its database connection before writing the dead letter. A delivery-ID check prevents an older failed queue job from undoing an admin retry.

## Worker crash recovery

```mermaid
sequenceDiagram
    participant Q as Redis and BullMQ
    participant A as Worker A
    participant DB as PostgreSQL
    participant B as Worker B
    Q->>A: Deliver task and acquire renewable lock
    A->>DB: Mark task processing
    Note over A: Container is killed during fetch
    Note over Q: Lock expires, stalled check returns task to wait
    Q->>B: Deliver recovered task
    B->>DB: Reload context, completed tasks become no-ops
    B->>DB: Commit document, links, child tasks and completion atomically
    B->>Q: Acknowledge completion
```

If Worker A committed before dying, Worker B sees a terminal task and performs no writes. If the transaction did not commit, PostgreSQL rolls it back and Worker B can safely repeat it. BullMQ renews locks while a worker is healthy; its default lock duration/stalled interval mean recovery is not immediate.

## Storage and versioning

`sites` holds per-source fetching and extraction configuration. `crawls` holds mode, limits, progress state and timestamps. `crawl_tasks` is the shared seen set through a unique `(crawl_id, normalized_url)` constraint. `outbox_events` bridges PostgreSQL and the queue.

`pages` identifies a source URL across crawls and tracks validators and removal state. `document_versions` retains structured blocks, selector-extracted fields, plain text for indexing, content hash, crawl time and version number. `page_links` associates source versions with target URLs and link text. `raw_fetches` retains the latest response per task, including status, HTML, headers and timing. `dead_letters` retains terminal failures; old attempts stay recorded when retried.

The content hash canonicalizes object keys while preserving block order. Both crawl modes create a version only when structured content changes. Incremental HTTP fetching sends validators; a 304 preserves the document and discovers its saved outgoing links. Browser pages use the content hash. Explicit 404/410 responses mark removal without deleting earlier versions. Bounded crawls never interpret an unvisited URL as removed.

Search uses a stored PostgreSQL tsvector and GIN index with title weighting, websearch queries, ranking, site filters and snippets. Only current, non-removed versions appear in search. The API returns plain text snippets with markers, and the UI builds highlighted DOM nodes without injecting source HTML.

## Technology choices

| Choice                         | Alternative                | Reason                                                                                                                                                                            |
| ------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript / Node.js           | Python                     | Matches the existing strict workspace, shares schemas across services, and fits asynchronous queue/network work; Python would also be viable but would duplicate this foundation. |
| BullMQ / Redis                 | RabbitMQ                   | Durable jobs, lock-based recovery, retries and queue inspection are already integrated with Node; RabbitMQ would require more retry and scheduling plumbing here.                 |
| PostgreSQL                     | MongoDB                    | Relational URL/version/link constraints, transactions, an outbox, and native full-text search fit the data model.                                                                 |
| Cheerio                        | Regex extraction           | Parses real HTML structure and supports configurable selectors while preserving headings, lists and tables.                                                                       |
| Playwright per configured site | Rendering every URL        | Keeps static crawling lightweight and still handles JavaScript-generated content.                                                                                                 |
| Redis atomic per-host slot     | Per-worker delays          | Enforces a single shared domain rate across all worker containers.                                                                                                                |
| Small native browser UI        | React                      | The required four views can use browser modules without introducing another dependency/build stack.                                                                               |
| Transactional outbox           | Direct DB-then-queue calls | A Redis outage cannot silently lose a committed crawl task.                                                                                                                       |

## Validation and limits

Unit tests use saved HTML and robots rules. PostgreSQL integration tests exercise duplicate completion, unchanged/changed versions, explicit removals, stored links and raw fetches, indexed search, dead letters and retry fencing. A Redis integration test acquires slots through independent limiter instances. API tests verify login, cookies and viewer/admin boundaries. Browser smoke checks cover login, navigation, role controls and mobile width.

The quality suite passed 69 unit/integration tests across 15 files, including URL/robots policy, change detection, saved-HTML cleaning, definition lists, PostgreSQL/Redis behavior, authentication and public-script cache freshness/privacy. Lint, type checking and container compilation passed; the runtime dependency audit reported no vulnerabilities. GitHub CI runs quality checks, image builds and container fixture smoke checks on each push. The worker browser-policy driver verifies shared script reuse, robots enforcement on cache hits and blocked redirects. Desktop/mobile UI checks passed against the running container, including admin/viewer roles, source filters, search, raw HTML, fields, versions and 320-pixel width. Live crawls completed 115/115 browser tasks and 620/620 paginated-source tasks with no failures. See the [CI workflow](https://github.com/YahyaNashar22/distributed-web-scraper/actions/workflows/ci.yml), [source evidence](benchmarks/source-validation.json) and [operations guide](user-guide.md#benchmarks-and-assignment-evidence).

The service is configured for local development. Public deployment needs HTTPS and secure cookies. Approved source hosts are DNS-checked against private/reserved addresses; a deployment requiring strong protection against DNS rebinding should also enforce egress rules outside the application. There is no CAPTCHA bypass, authenticated-site scraping, PDF extraction or autoscaling. Tables satisfy the extra content-type requirement. Infrastructure backups and disaster recovery after losing Redis/PostgreSQL storage are outside this implementation.

HTTP redirects are guarded individually. Browser redirects are rejected, including script/resource redirects, because Playwright routing does not reliably intercept every redirect hop; use canonical URLs. Browser navigation is bounded at 120 seconds plus a 15-second ready-selector wait, while individual routed network requests have a 15-second timeout. Fresh contexts do not share cookies or logins. Only explicitly public JavaScript with positive freshness may enter the shared cache: at most 512 KB per response and one hour, respecting response age, shorter shared-cache lifetimes, privacy/no-store directives and Vary. HTML and live data are not cached by that adapter.

## Measured local evidence

On December 4, 2026, Docker Desktop provided 16 virtual CPUs and 31.2 GiB of memory to the Linux containers. Worker concurrency was fixed at two jobs per container. The local HTTP fixture imposed 80 ms response delay and a shared limit of 100 requests/second. All timed runs fetched the same 601 already-stored pages without conditional requests; unchanged hashes avoided new document versions. These are single runs, not repeated statistical estimates.

| Worker containers | Pages | Seconds | Pages/minute |
| ----------------- | ----- | ------- | ------------ |
| 1                 | 601   | 39.96   | 902.48       |
| 2                 | 601   | 15.87   | 2,271.52     |
| 4                 | 601   | 8.22    | 4,385.83     |

![Measured local HTTP crawling throughput](benchmarks/benchmark.svg)

These dated measurements used separate worker containers and exercised HTTP fetching; browser rendering was validated separately. They were collected before the definition-list and browser-cache updates. The HTTP fixture has no definition lists, and the script cache affects browser requests only. They are retained as controlled fixture measurements, not new live-source performance claims. The observed four-worker throughput was about 4.86 times the one-worker throughput, but single-run timings do not establish steady-state or linear scaling. Saturation was not observed. The configured host rate caps throughput at 6,000 requests/minute regardless of further worker increases; transaction serialization, parsing, dispatch and network overhead also limit gains.

The container failure suite passed: a two-second Retry-After recovered in 2.40 s; a timeout followed by retry recovered in 16.59 s; a permanent failure and admin retry completed in 4.57 s; killing the active worker recovered its task without duplicate versions in 51.06 s; changed-content/removal history checks passed. See the [raw measurements](benchmarks/benchmark.json), [CSV](benchmarks/benchmark.csv), and [failure evidence](benchmarks/faults.json).

## Delivered artifacts and operation

The repository includes setup/scaling instructions, the complete operations guide, source profiles and evidence, measured benchmark data/chart, fault evidence, this report and its rendered PDF. The separately packaged sample contains 100 documents per selected source, their fields, links, hashes, timestamps and retained versions, plus source notices. It omits legacy and synthetic sources.

```sh
node scripts/start.mjs --demo -d
node scripts/register-sources.mjs
node scripts/export.mjs --submission
node scripts/check-submission.mjs artifacts/submission/documents.json
```

Registration does not start crawls. A clean checkout has an empty archive: use the admin dashboard to collect the configured sources before exporting, or inspect the delivered sample JSON. `node scripts/export.mjs` remains the full-archive export. For Docker-only operation, run the helper scripts through `docker compose exec -T api node ...` and copy generated files out of `/app/artifacts/` as explained in the [usage guide](user-guide.md).

The video was omitted per the user's updated requirement. Autoscaling is an optional bonus and is not implemented. Historical dead letters remain visible; they were not erased to make the dashboard appear successful. The selected-source validation crawls have zero failures.
