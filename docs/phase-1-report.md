# Phase 1 implementation report

**Audit draft, December 4, 2026. The implementation is validated locally; the required three-source dataset and source-compliance evidence remain incomplete. See [submission-checklist.md](submission-checklist.md) for the delivery gate.**

## Theme and site selection

The project collects League of Legends reference knowledge: champions, abilities, items, and related game concepts. Keeping these concepts consistent across sources will support cross-source retrieval in Phase 2.

The selected websites are [League Wiki](https://wiki.leagueoflegends.com/en-us/Item), [League of Items](https://leagueofitems.com/faq), and [MOBAFire](https://www.mobafire.com/league-of-legends/build). Selection does not establish permission or the required site behavior. League Wiki has static reference articles; League of Items needs a raw-versus-rendered comparison to establish the JavaScript requirement; MOBAFire exposes a paginated guide index in the research browser but the crawler's direct request returned a 403 block page. No bypass was attempted. See the [source review](site-selection.md) for terms and remaining checks.

The demo profile provides three explicitly synthetic sources on separate local hostnames. One serves static HTML, one renders its main content with JavaScript, and one exposes 600 paginated pages. They make failure tests and benchmarks repeatable without creating traffic on real services. They do not fulfill the requirement for three real websites or 100 real documents per source.

Before submission, record the following for each chosen domain:

| Source          | Required behavior                                       | Terms/permission evidence                                           | robots rules and rate                                        | Collected documents |
| --------------- | ------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------- |
| League Wiki     | Mostly static HTML                                      | Confirm per-page license and retain attribution                     | Seed allowed by reviewed robots; current setting 1 request/s | 98                  |
| League of Items | JavaScript-rendered content, still to prove             | Reuse permission unverified                                         | Seed allowed by reviewed robots; current setting 1 request/s | 97                  |
| MOBAFire        | Pagination/infinite scroll, 500+ pages, still to verify | Personal downloads permitted with notice; redistribution restricted | Seed allowed by reviewed robots, but content returns 403     | 0                   |

These are current stored-document counts, not a claim that all records are submission quality. Both configured sources use default selectors with no extracted fields. The archive contains a 15-character rune index and Wiki file/category pages; refine the crawl scope and validate the intended item/champion fields before exporting the final dataset. There are 195 versions for 195 documents, so no live-source history has been collected. The assignment expressly permits local page copies to demonstrate changes when live sites remain unchanged.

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
    Start[Admin starts crawl] --> Commit[Transaction creates crawl, seed task and outbox event]
    Commit --> Dispatch[Dispatcher locks unpublished events]
    Dispatch --> Queue[Publish with stable event ID in BullMQ]
    Queue --> Begin[Worker loads durable task context]
    Begin --> Guard[Check approved host and robots, acquire shared rate slot]
    Guard --> Fetch[HTTP fetch or browser render]
    Fetch --> Raw[Save latest raw fetch]
    Raw --> Parse[Clean structured blocks and validate schema]
    Parse --> Save[Transaction compares hash and stores changed version]
    Save --> Discover[Insert unseen links within depth and page limits]
    Discover --> More[Create child outbox events, finish task and settle crawl]
    Fetch --> Retry[Transient failure: exponential backoff with jitter and Retry-After]
    Retry --> Queue
    Retry --> DLQ[Exhausted attempts: durable dead letter]
    DLQ --> Admin[Admin retries through a new outbox event]
    Admin --> Queue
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
    Note over Q: Lock expires; stalled check returns task to wait
    Q->>B: Deliver recovered task
    B->>DB: Reload context; completed tasks become no-ops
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

The final API and Chromium worker images passed the container smoke driver for all three fixture strategies, incremental deduplication, authentication, roles, raw storage, search and versions. Desktop/mobile UI checks passed against the containerized API, and the API image exported 607 synthetic documents with retained history. The local quality suite passed 46 unit/integration tests, including public/private address regression checks and robots-before-content ordering, plus type checking, compilation and lint; npm audit reported no vulnerabilities. Benchmark and failure instructions are in [demo.md](demo.md).

The service is configured for local development. Public deployment needs HTTPS and secure cookies. Approved source hosts are DNS-checked against private/reserved addresses; a deployment requiring strong protection against DNS rebinding should also enforce egress rules outside the application. There is no CAPTCHA bypass, authenticated-site scraping, PDF extraction or autoscaling. Tables satisfy the extra content-type requirement. Infrastructure backups and disaster recovery after losing Redis/PostgreSQL storage are outside this implementation.

## Measured local evidence

On December 4, 2026, Docker Desktop provided 16 virtual CPUs and 31.2 GiB of memory to the Linux containers. Worker concurrency was fixed at two jobs per container. The local HTTP fixture imposed 80 ms response delay and a shared limit of 100 requests/second. All timed runs fetched the same 601 already-stored pages without conditional requests; unchanged hashes avoided new document versions. These are single runs, not repeated statistical estimates.

| Worker containers | Pages | Seconds | Pages/minute |
| ----------------- | ----- | ------- | ------------ |
| 1                 | 601   | 39.96   | 902.48       |
| 2                 | 601   | 15.87   | 2,271.52     |
| 4                 | 601   | 8.22    | 4,385.83     |

![Measured local HTTP crawling throughput](benchmarks/benchmark.svg)

These measurements used the final worker image in separate containers and exercised HTTP fetching; browser rendering was validated separately. The observed four-worker throughput was about 4.86 times the one-worker throughput, but single-run timings do not establish steady-state or linear scaling. Saturation was not observed. The configured host rate caps throughput at 6,000 requests/minute regardless of further worker increases; transaction serialization, parsing, dispatch and network overhead also limit gains.

The container failure suite passed: a two-second Retry-After recovered in 2.40 s; a timeout followed by retry recovered in 16.59 s; a permanent failure and admin retry completed in 4.57 s; killing the active worker recovered its task without duplicate versions in 51.06 s; changed-content/removal history checks passed. See the [raw measurements](benchmarks/benchmark.json), [CSV](benchmarks/benchmark.csv), and [failure evidence](benchmarks/faults.json).

## Submission evidence still needed

- Resolve permission/access and verify the required static/browser/pagination behaviors for the three [selected sources](site-selection.md).
- Collect and export at least 100 real cleaned documents from each source, with retained version changes.
- Include the local results and chart above in the final PDF; rerun if deployment or benchmark configuration changes.
- The user stated on December 4 that the video is no longer needed. It is omitted from the active delivery checklist; the original assignment PDF requests one.
- Replace this working report's pending evidence with verified results and export the final report to PDF.
- Push the commits and confirm the remote CI run passes.
