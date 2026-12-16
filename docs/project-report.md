# League Archive - Project report

Phase 1 evidence was collected on December 4, 2026; Phase 2 was validated on December 12, 2026. **Track 1: GraphRAG**, with a hybrid keyword/vector RAG baseline. The same versioned League of Legends archive supports both modes. This report covers the implementation, measured results and delivery limits. The presentation is live; the video requirement was waived by the user.

## Theme and source selection

League Archive collects League of Legends reference knowledge: champions, abilities, items and related game mechanics. It preserves structured content and provenance for cross-source retrieval in Phase 2. Source language and game-patch context must remain visible when comparing records.

| Role                      | Selected website                                                               | Evidence                                                                                                                                      | Stored documents                             | Sample |
| ------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------ |
| A: static                 | [League Wiki](https://wiki.leagueoflegends.com/en-us/Item)                     | Article content in raw HTML; selector fields for name, stats, cost and license                                                                | 123, including 115 with the reviewed profile | 100    |
| B: JavaScript             | [La Enciclopedia del Invocador](https://lol-encyclopedia.vercel.app/champions) | Raw index has zero champion links; guarded browser rendering discovers 172. A 115-page browser crawl completed without failures               | 115                                          | 100    |
| C: pagination, 500+ pages | [League of Data Base](https://league-of-data-base.com/en/items)                | Catalogue has a Next link and 72 pages for 858 entries; crawler followed pages 2 through 10 and stored 620 distinct successful HTML responses | 620                                          | 100    |

The JSON sample contains exactly 300 current documents with selector fields and all their retained versions. Seventy-nine sampled Wiki documents have history, including the Item article with three versions. Version 2 added reviewed selector fields; version 3 preserved definition lists as term/value tables. These reflect richer extraction, not a claim that the remote source changed. Actual content-change, unchanged-content and removal behavior were verified with controlled local fixtures as allowed by section 2.3. Old versions remain queryable through the API and UI.

The browser source publishes in Mexican Spanish; the other two sources are English. Spanish text is kept as published, with source language recorded in the export. Phase 1 extraction uses no LLM or AI translation. Phase 2 adds multilingual model retrieval while preserving the original text. Phase 1 search supports keyword and champion-name lookup; it does not translate cross-language queries.

The original League of Items collection remains in the full local archive but is excluded from the submission sample. MOBAFire was replaced after its guide index returned HTTP 403. No block, login, paywall or CAPTCHA was bypassed. Synthetic fixtures are used only for repeatable failure tests and scaling measurements; they are not counted as live-source documents.

## Source compliance and provenance

The compliance review below records source scope and rights. The applied profiles and machine-readable notices are in [submission-sites.json](../config/submission-sites.json); exact counts, crawl IDs, timestamps, followed pagination URLs and raw/rendered hashes are in [source-validation.json](benchmarks/source-validation.json).

Wiki article paths were allowed by robots rules for the project bot; namespace and query links are excluded from new discovery. The browser source's robots URL returned 404, treated as no REP restrictions. Its navigation scope is limited to champion pages, with `ddragon.leagueoflegends.com` explicitly approved for the public data requests the page needs. Data Base's robots allows the English item catalogue, detail pages and pagination links; accounts, APIs, builds, donations, other languages and alternate patch paths are outside the configured scope.

A descriptive bot uses the public project issues URL as its contact. The shared rates are 0.5 requests/second for Wiki and 1 request/second for each new source. These are project settings, not published site limits. Stricter robots Crawl-delay takes precedence. The same hostname limit applies across worker containers and to browser network resources. Public fresh scripts may be served from Redis without a new network slot, but cached resources still pass address and robots checks.

The [publisher's licensing page](https://meta.weirdgloop.org/w/Meta:Copyrights) requires checking each wiki's actual license and retaining attribution. Wiki page footers identify text as [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Source titles, URLs, attribution, license notices and the cleaning/adaptation notice are retained. Wiki text adaptations keep that license; media are omitted. The other sources display Riot Data Dragon game content. Data Base's [terms](https://league-of-data-base.com/en/legal/terms) and [legal notice](https://league-of-data-base.com/en/legal/notice), and the Encyclopedia's [published project documentation](https://github.com/AlexMdz5620/LoL-encyclopedia), were reviewed. Public encyclopedia access is used for this noncommercial educational fan project under the conditions of Riot's [fan-content policy](https://www.riotgames.com/en/legal) and applicable terms. The cleaned JSON sample omits site code, artwork, accounts and user builds. The database dump retains original public HTML for inspection; it is an academic handoff with the original source rights, not a reusable website-code or media collection. Those game-content rights are not relicensed under the repository's ISC license or a new Creative Commons grant. Riot Games does not endorse or sponsor League Archive.

## Architecture

```mermaid
flowchart LR
    User[Browser or API client] --> API[Authenticated API and static UI]
    API --> PG[(PostgreSQL 17 and pgvector)]
    API --> Redis[(Redis and BullMQ)]
    Migration[One-shot migrations] --> PG
    Workers[Worker containers 1 through N] <--> Redis
    Workers <--> PG
    Workers --> Sites[Approved websites]
    Workers --> Models[Local Ollama models]
    PG --- Archive[Versions, raw HTML and links]
    PG --- Retrieval[Chunks, vectors, graph and evidence]
```

Workers share PostgreSQL and Redis, not memory or files. The database owns URL deduplication, crawl budgets, raw fetches, versions, links, and dead letters. Redis owns separate crawl and AI queues, cached robots rules, and shared domain rate slots. Ollama runs on the host; only workers call it. Each worker has one AI consumer alongside the existing crawl consumer. Interactive answers and grading take priority over background extraction. Browser processes are disposable per-worker resources; browser contexts are fresh per task.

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
| Small native browser UI        | React                      | The dashboard, archive, Ask and Graph views use browser modules without another dependency/build stack.                                                                           |
| Transactional outbox           | Direct DB-then-queue calls | A Redis outage cannot silently lose a committed crawl task.                                                                                                                       |

## Validation and limits

Unit tests use saved HTML and robots rules. PostgreSQL integration tests exercise duplicate completion, unchanged/changed versions, explicit removals, stored links and raw fetches, indexed search, dead letters and retry fencing. A Redis integration test acquires slots through independent limiter instances. API tests verify login, cookies and viewer/admin boundaries. Browser smoke checks cover login, navigation, role controls and mobile width.

The December 4 Phase 1 suite passed 69 unit/integration tests across 15 files, including URL/robots policy, change detection, saved-HTML cleaning, definition lists, PostgreSQL/Redis behavior, authentication and public-script cache freshness/privacy. Lint, type checking and container compilation passed; the runtime dependency audit reported no vulnerabilities. GitHub CI runs quality checks, image builds and container fixture smoke checks on each push. The worker browser-policy driver verifies shared script reuse, robots enforcement on cache hits and blocked redirects. Desktop/mobile UI checks passed against the running container, including admin/viewer roles, source filters, search, raw HTML, fields, versions and 320-pixel width. Live crawls completed 115/115 browser tasks and 620/620 paginated-source tasks with no failures. See the [CI workflow](https://github.com/YahyaNashar22/distributed-web-scraper/actions/workflows/ci.yml), [source evidence](benchmarks/source-validation.json) and [operations guide](user-guide.md#benchmarks-and-assignment-evidence).

The service is configured for local development. Public deployment needs HTTPS and secure cookies. Approved source hosts are DNS-checked against private/reserved addresses; a deployment requiring strong protection against DNS rebinding should also enforce egress rules outside the application. There is no CAPTCHA bypass, authenticated-site scraping, PDF extraction or autoscaling. Tables satisfy the extra content-type requirement. Backups and restore instructions are supplied. Worker startup can recover AI deliveries missing from Redis through the database outbox; full disaster recovery and high availability remain operational concerns.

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

## Phase 2: models and retrieval design

The implementation follows Track 1 and retains a standard hybrid RAG baseline. Both modes use the same question set, source archive, generator and citation validator. GraphRAG adds evidence reached through typed relationships. It is a bounded retrieval pipeline, with no autonomous tool loop.

| Component                        | Selected implementation                                      | Considered alternative and tradeoff                                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Embeddings                       | Local `qwen3-embedding:0.6b`, 1,024 dimensions, Q8_0         | `qwen3-embedding:4b` may improve retrieval but consumes more memory; an English-only model would poorly fit the Spanish champion source.                                                |
| Generation, extraction and judge | Local `qwen3.5:4b`, installed Q4_K_M weights                 | `qwen3.5:9b` may improve schema/semantic accuracy but requires more memory; the selected model fits this laptop and avoids API charges. The same-model judge is a known source of bias. |
| Vector storage                   | PostgreSQL 17 with pgvector                                  | Qdrant would provide a dedicated vector service; pgvector keeps page/version filters, transactions and evidence in the existing database.                                               |
| Graph storage                    | Relational nodes, aliases, edges and evidence; recursive SQL | Neo4j offers dedicated graph tooling; bounded two-hop traversal does not require another database here.                                                                                 |
| Model adapter                    | Native Ollama HTTP calls behind `IRagModel`                  | A framework/SDK is unnecessary for four small operations and would obscure the application flow.                                                                                        |

The validation laptop has 64 GiB RAM, a Ryzen 7 7435HS and an RTX 4060 Laptop GPU with 8 GiB VRAM. Ollama reported version 0.40.22 after an automatic update during preparation. The actual installed model digests are:

- Embedding: `ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d`.
- Generation: `d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04`.

These are observed local weights, not an assertion that a mutable download tag will always resolve to them. The generation tag's current registry listing differs from the already-installed model. Restart workers after changing weights; identity is read once per worker lifetime. Re-index with new models and record a fresh evaluation.

Requests have a 120-second timeout, an 8,192-token context setting, temperature 0, seed 42 and at most 2,200 generated tokens. Thinking is disabled. Document embeddings use unprefixed text; question embeddings use a retrieval instruction. Embedding requests disable silent truncation. Schema and vector dimension checks reject malformed responses. See the [Ollama embedding API](https://docs.ollama.com/api/embed), [embedding model](https://ollama.com/library/qwen3-embedding:0.6b), [generation model](https://ollama.com/library/qwen3.5:4b) and [pgvector documentation](https://github.com/pgvector/pgvector) for the underlying interfaces; local digests above identify this experiment.

### Chunks, current versions and hybrid search

The evaluated corpus is the same 300-document sample: 100 documents from each selected site. The larger Phase 1 archive remains available for inspection but is not automatically included in RAG. Synthetic pages are removed from the RAG index after their controlled check.

| Profile  | Target words | Sentence overlap | Current pages | Embedded chunks |
| -------- | -----------: | ---------------: | ------------: | --------------: |
| Compact  |          180 |               30 |           300 |           2,430 |
| Balanced |          360 |               60 |           300 |           1,986 |

Targets are soft boundaries. The chunker follows ordered headings, sentences and whole list items/table rows, rather than cutting characters or breaking a row's labels away from its values. An oversized unit remains intact. Each chunk stores a content hash, ordinal, heading path and a foreign key to its page version; URL, title and source are returned with retrieval results. Titles, headings and selector fields provide context. A Phase 1 parser correction separates adjacent field elements; the index also separates known Spanish roles in previously saved concatenated fields without rewriting source history.

Indexing replaces only one page/profile at a time. An enrolled page's new saved version creates an index job through a database trigger and outbox. Retrieval immediately joins the current nonremoved version, so outdated chunks stop answering before replacement finishes. Replacement removes old graph evidence and prunes unsupported facts, while evidence from other pages survives. Unchanged chunk/model hashes reuse vectors. Embeddings are keyed by model digest plus text hash; extraction also includes the prompt/schema/policy fingerprint. Rejected model extractions retain their response/reason in the cache, preventing repeated calls for identical invalid output.

A worker rewrites the question into at most three searches. Explicit website names may scope individual searches to whitelisted indexed source IDs; a user-selected source filter takes precedence. Each search combines PostgreSQL keyword ranking and cosine vector ranking using reciprocal rank fusion, with distance below 0.6 and at most 20 candidates per channel. Two leading candidates per search are preserved before final fusion, with a three-chunk-per-page cap. These are retrieval settings, not calibrated confidence probabilities.

Generation receives at most ten chunks and 16,000 characters of passage text. Each output claim needs a retrieved chunk ID and a literal supporting quote. Unknown IDs and absent quotes are discarded, and unsupported claims are removed. Short literal numeric quotes receive readable surrounding context. No remaining claim produces the fixed refusal, `I don't know based on the provided information.` This proves citation provenance and quote presence; it does not prove that every claim logically follows from its quote.

### Ontology, extraction and graph traversal

[graph/ontology.md](../graph/ontology.md) was committed before extraction code. Its seven node types are Champion, Ability, Item, Stat, Role, Region and Mechanic. Its seven relationships are HAS_ABILITY, HAS_ROLE, BUILDS_FROM, GRANTS_STAT, HAS_EFFECT, FROM_REGION and RELATED_TO, with fixed endpoint types and whitelisted properties. Scope and numeric item IDs keep item variants distinct; abilities require an owner. Case/diacritic/spacing normalization and reviewed bilingual role/stat labels resolve identities. Original observed mentions remain aliases; there is no fuzzy identity guessing.

Known selector roles/statistics are reused before model extraction. Remaining concrete champion/item chunks receive a structured JSON extraction prompt. General reference articles remain searchable but do not become arbitrary graph subjects. Historical patches, navigation and other administrative sections are excluded from current graph inference. Every response is validated for schema, endpoints, property values and literal node/edge spans. Invalid responses remain recorded failures; they are not accepted to increase graph coverage.

Every node and edge has source evidence via its chunk, page version, URL and supporting span. An edge can have multiple independent supporting pages. SQL `WITH RECURSIVE` traversal is cycle-safe, with a maximum depth of three in the explorer; answers use two outgoing hops and relevant ontology relation types. The explorer may follow relationships in either direction; answers avoid expanding from a shared Role/Stat back to unrelated entities. Fanout is bounded at 24 per visited node and 100 returned relationships. The UI reports truncation. Answer context reserves two leading hybrid passages per planned search, up to six, then adds graph evidence in traversal order and remaining hybrid results; only facts supported by the final context enter the returned answer subgraph.

The graph is intentionally smaller than the passage index. Its final snapshot and extraction rejection counts are recorded with the evaluation below. Twenty observed alias-pair checks are in [merge-audit.json](../eval/merge-audit.json). All twenty resolve equivalent case variants of seven statistic identities; numeric item values stay on separate edges. This is a narrow check, not proof of all champion or item identity decisions. The recorded checks were prepared through AI-assisted source review and confirmed by the project owner on December 12. They are not blind independent annotations.

### Scope relative to the Session 18 handbook

The cohort's _Session 18: GraphRAG Handbook_ describes a broader pipeline with node summaries, node-summary embeddings, community detection, community reports and global map/reduce search. This submission implements the assignment's entity-level GraphRAG track: fixed ontology, per-chunk validated extraction, conservative identity resolution, current evidence, PostgreSQL recursive traversal and cited answers combined with hybrid passage retrieval. It does not implement those summary/community stages or claim corpus-wide global search.

The assignment requires at least two hops; answers therefore use two outgoing hops instead of the handbook's one-hop local-search example. Starting entities are matched by observed names/aliases, not node-summary vectors. Both modes use the same selected chunk profile; the 180/360-word settings are evaluated alternatives, not token limits or different graph/vector corpora. Whole rows can exceed the target. Graph passages and hybrid rankings are combined with bounded selection rather than a model reranker.

The handbook's illustrative 1–10 relationship-strength field is also absent. Accepted relationships expose literal source evidence, without presenting validation as a probability of truth. Community reports and semantic node lookup would be extensions for broader questions; their indexing cost and retrieval quality would need a separate evaluation before being claimed as improvements.

### From a URL to a cited answer

```mermaid
sequenceDiagram
    participant C as Crawler worker
    participant DB as PostgreSQL
    participant Q as AI queue
    participant W as AI worker
    participant M as Ollama
    participant U as Browser
    participant A as Authenticated API
    C->>DB: Save changed source version
    W->>DB: Load enrolled-page outbox event
    W->>Q: Publish stable index delivery
    Q->>W: Index, embed and extraction deliveries
    W->>DB: Structure-aware chunks and cached model identities
    W->>M: Missing embeddings and validated extractions
    W->>DB: Vectors, graph facts and literal evidence
    U->>A: POST question
    A->>DB: Save owned job and outbox event
    A-->>U: 202 with job ID
    W->>DB: Load question outbox event
    W->>Q: Publish stable question delivery
    Q->>W: Interactive priority delivery
    W->>M: Rewrite, query embeddings
    W->>DB: Hybrid retrieval and optional two-hop graph
    W->>M: Bounded passages, facts and answer schema
    W->>DB: Store validated answer, citations and used subgraph
    U->>A: Poll job status
    A->>DB: Read authorized job result
    A-->>U: Cited answer and used subgraph
```

The API returns 202 without waiting for inference. Embeddings, extraction, question rewriting, generation and grading all execute on workers. Jobs reuse three attempts, backoff and a durable failed-job path. Invalid model output is permanent until the relevant input/configuration changes. Session locks prevent duplicate in-flight work; model calls never keep a database transaction open. A startup recovery pass republishes a committed unfinished job if its Redis delivery is missing and leaves a live processor alone.

This recovery was exercised when the host's port 6379 reached an unrelated Redis instance. The project's published Redis port is now 6380; Docker services still use `redis:6379`. The archive and vectors were preserved, and 1,481 missing AI deliveries were republished. The unrelated Redis service was not removed. Failure history is retained across retries.

The authenticated Ask view compares both modes and shows original URLs, quoted snippets, archived versions and retrieved passages. Graph shows entity search, one-to-three-hop neighborhoods and clickable relationship evidence. Viewer accounts can ask and inspect their own jobs; indexing, retries, usage and grading require admin access.

## Phase 2 evaluation

### Conversation and operations extensions (December 16)

The Ask view now saves account-owned conversations in PostgreSQL, with one active question per conversation. Up to six completed turns provide bounded reference context to question rewriting; prior assistant text is never accepted as source evidence. Follow-ups retrieve current passages again. An English/Spanish/automatic answer-language setting separates explanation language from the original citation quotes. The UI shows actual queued job stages and elapsed time; it displays answers after citation validation and does not expose model reasoning. Chat ownership, concurrent submissions and bounded history are covered by integration tests. Worker logs now expose task starts, outcomes, attempts and duration while preserving the four-worker deployment.

The Sources view exposes the same robots and address policy used by workers, including the original robots URL, response status when recorded, matching directive, shared-cache expiry, effective rate and separate source scope/enabled checks. Unknown network results do not grant an allowance. This inspection requests robots only; terms, licensing, page access and rendering remain separate checks. Riot's English champion directory is offered as an optional configuration example after a guarded HTTP probe found 173 champion links and readable Nasus content. It does not replace the original three-source evaluation.

These operational extensions and the changed rewrite/answer prompts were added after the measurements below. The tables remain the December 12 single-turn results at the recorded commit and fingerprints; they are not a new benchmark of conversational retrieval or the English-language setting.

A subsequent question-quality check found that Aatrox was saved but outside the 100-page champion index, while an item question was restricted to the champion-only source. The remaining 23 saved champion pages were indexed with the balanced profile. The UI now shows source restrictions and per-profile saved/indexed/search-ready counts, resets new chats to all sources, and defaults indexing to missing pages. Explicit re-indexing remains available. Keyword matches now apply to each chunk rather than a whole-page fallback. Ordinary questions exclude Patch History/Version History sections, while an explicit historical question can include them. These changes have 110 passing tests, including real PostgreSQL/Redis integration. A conservative citation check also rejects numerical claim tokens absent from their verified quotes, catching observed mismatched prices and patch numbers. This can reject valid calculations or differently formatted values. These checks do not establish new benchmark scores or prove logical entailment. The recorded development checks still show a refusal despite relevant historical evidence and a generic Boots question answered with other boot variants; generator reliability and exact-item disambiguation remain limitations.

The local balanced index was also expanded from 100 to all 620 saved Data Base item pages. Together with 123 champion pages and the original 100 Wiki pages, 843 pages are search-ready. Graph extraction for the additional item pages runs separately in the background. The delivered database remains the sanitized December 12 benchmark snapshot; the usage guide explains how to index missing saved pages after restoring it.

The final runs on December 12 use implementation commit `ccf1122`, the same 300 saved pages and the recorded local model weights. There are 30 questions: 10 single-fact, 6 multi-source, 8 multi-hop, 2 listing and 4 unanswerable. All expected answer quotes were checked against current indexed versions. The evaluator completed 60 balanced-mode answers and 30 compact-RAG answers without job errors. Raw outputs, query plans, citations, retrieved passages, subgraphs and fingerprints are in [balanced results](../eval/results-balanced.json) and [compact results](../eval/results-compact.json).

**Recall@5** means at least one expected source URL is in the first five passages supplied for generation. **Source coverage@5** is the fraction of all expected URLs present there. Matching a related page is not a hit for the specified URL. **Correctness** below is the local model judge's decision against the expected answer/evidence; the source audit demonstrates that this judge can be wrong. **Correct refusals** use the API's explicit `refused` flag on the four unanswerable questions.

### Balanced RAG versus GraphRAG

| Category     | Questions | RAG Recall@5 | Graph Recall@5 | RAG judged correct | Graph judged correct |
| ------------ | --------: | -----------: | -------------: | -----------------: | -------------------: |
| single-fact  |        10 |        80.0% |         100.0% |              90.0% |               100.0% |
| multi-source |         6 |       100.0% |         100.0% |              83.3% |                50.0% |
| multi-hop    |         8 |       100.0% |         100.0% |              37.5% |                62.5% |
| listing      |         2 |        50.0% |          50.0% |             100.0% |               100.0% |
| unanswerable |         4 |          n/a |            n/a |              75.0% |                75.0% |

GraphRAG improves judged multi-hop correctness from 3/8 to 5/8, while multi-source correctness falls from 5/6 to 3/6. Overall judged correctness is 22/30 for balanced RAG and 23/30 for GraphRAG. These are single development-set runs, not a statistically established advantage. The graph adds missing Nasus evidence for q18, correctly separating the brother's roles from Renekton's. It also helps the region comparison in q23 and the shared-stat question in q24.

Graph source coverage@5 is 100% for single facts, 83.3% for multi-source, 77.1% for multi-hop and 50% for listing; balanced RAG has 80%, 83.3%, 54.2% and 50% respectively. The high any-source recall on multi-hop questions masks missing later-hop pages, which is why coverage is also reported.

Balanced RAG and GraphRAG each explicitly refuse 2/4 unanswerable questions (50%); compact RAG refuses 1/4 (25%). The judge accepts 3/4 unanswerable responses in each condition. Some responses explain that information is missing but still emit cited claims, so they do not trigger the strict refusal flag. These are separate metrics, not an excuse to count every cautious-looking answer as a refusal.

### Two chunk settings

| Category     | Balanced judged correct | Compact judged correct | Balanced source coverage@5 | Compact source coverage@5 |
| ------------ | ----------------------: | ---------------------: | -------------------------: | ------------------------: |
| single-fact  |                   90.0% |                  80.0% |                      80.0% |                     80.0% |
| multi-source |                   83.3% |                  66.7% |                      83.3% |                     91.7% |
| multi-hop    |                   37.5% |                  12.5% |                      54.2% |                     54.2% |
| listing      |                  100.0% |                 100.0% |                      50.0% |                     50.0% |
| unanswerable |                   75.0% |                  75.0% |                        n/a |                       n/a |

Recall@5 is identical between the two RAG chunk settings in this run. Compact retrieves a larger fraction of multi-source expected URLs in its top five, but balanced has higher judged answer correctness for single facts, multi-source and multi-hop questions and uses fewer chunks. Balanced therefore remains the default. Compact is available for inspection rather than removed after losing this comparison.

### Source review and three failures

The [ten-answer audit](../eval/judge-audit.json) retains frozen balanced-RAG answers from commit `bc742e2`, before the graph-only correction. The prepared source checks were confirmed by the project owner. They agree with the judge on 8/10 answers. q08 is a false negative: Soporte and Mago are the two Morgana roles, despite the old selector string joining them. q14 is a false positive: the answer omits Anathema's +650 health and compares health with gold. The audit deliberately includes these cases and is not a random estimate of judge reliability. In the final run, q19 is another visible judge false positive: identifying Morgana without supplying her requested roles is incomplete even though the judge accepts it. Raw judged percentages above are retained rather than silently corrected.

1. **Historical text overrides a current selector (q13, GraphRAG).** Both requested items are retrieved, yet the answer focuses on a historical Long Sword price of 415 and omits the requested current-snapshot comparison. Its quotes exist, but that does not establish the requested claim. Historical sections remain searchable for legitimate history questions; current/patch intent needs stronger evidence selection and semantic checking.

2. **A missing relationship breaks the chain (q21/q22).** The accepted graph contains no Wukong-to-Maestro-Yi relationship. Retrieval names the friend but fails to reach his role/epithet page reliably; q21 incorrectly borrows Tank from Wukong. Four accepted RELATED_TO edges are sparse coverage for champion lore. Schema/span checks reject unsafe extractions, but cannot recover a fact the model failed to extract. More reviewed extraction examples and a controlled second retrieval from an evidenced identity are possible future improvements.

3. **A plausible general statement is not a sourced refusal (q29).** The model says no build guarantees a ranked win and cites general game pages. That may sound reasonable, but the supplied pages do not answer the requested guarantee. The correct behavior is the fixed unknown-answer refusal. Literal citation checking does not prove entailment or detect every answer that should have refused.

The first full comparison exposed an additional implementation defect: undirected answer traversal expanded shared statistics/roles to unrelated entities and displaced comparison passages. The committed fix uses outgoing answer paths, preserves two passages per planned subject, and retains traversal order. Graph multi-hop judged correctness rose from 3/8 in that development run to 5/8 in the final run. The general graph explorer remains bidirectional. No failed case was removed from the 30-question set.

The final graph has **290 nodes, 468 edges and 1,521 evidence records**. Six of seven allowed node/edge types are populated; no HAS_ABILITY facts were accepted in this sample. Balanced has 1,870 accepted-or-skipped extraction chunks out of 1,986; a completed empty extraction does not mean a page yielded facts. The durable queue retains 234 failed extraction jobs across 118 distinct chunk IDs, including historical/superseded attempts. These rejections remain visible. Twenty confirmed alias checks accepted 20/20 observed case-variant pairs across seven Stat identities; this does not audit all graph values or name ambiguities.

The questions were used during development, so there is no held-out test set. Each final condition has one pass, and the same generator grades its own outputs. Even with a fixed seed and temperature, reruns can differ. Parallel local inference makes the stored request times unsuitable for a controlled latency comparison. Some older Spanish passages retain encoding artifacts; reviewed role labels and source text are preserved rather than silently guessed or translated. This is a bounded reference-archive demonstration, not an up-to-date game-statistics service.

### Indexing cost and model accounting

The **hosted API cost is $0** for indexing and questions: every call uses the local Ollama server. Electricity, laptop cost and GPU energy are not measured. The following cumulative database accounting includes pilots, prompt/policy revisions, reindexing, controlled fixtures and final evaluation; it is not the cost of a clean single indexing pass. Completed jobs are not model-call counts because cached jobs perform no inference.

| Operation   | Recorded calls | Input tokens | Output tokens | Sum of request seconds |
| ----------- | -------------: | -----------: | ------------: | ---------------------: |
| answer      |            245 |      670,437 |        66,951 |                1,786.0 |
| embed       |          2,798 |      528,666 |             0 |                  348.6 |
| extract     |          1,329 |      878,569 |       172,263 |                7,242.6 |
| judge       |            235 |       95,521 |         8,919 |                  567.5 |
| query-embed |            248 |       10,621 |             0 |                   18.4 |
| rewrite     |            248 |      134,589 |        15,998 |                  485.3 |

The embedding/extraction rows are the indexing portion: 2,798 embedding requests and 1,329 extraction requests, with $0 external charges. Recorded durations include request waiting and loading and are not GPU compute time or total wall time. Failed/timed-out calls without a completed usage response are not fully represented. Exact model digests, current index counts, usage totals and validation checks are retained in [runtime.json](../eval/runtime.json).

### Change handling and repeatability

The end-to-end [reindexing evidence](../eval/reindexing.json) records the static fixture at revision 1 and then revision 2. The first cited answer uses saved version 1; after a new crawl the automatic index trigger replaces it and the answer cites version 2. The helper removes only this test page's synthetic RAG enrollment/chunks after success. Integration tests additionally check hidden outdated evidence, pruning, duplicate deliveries, shared embedding caching, invalid-output caching and recovery fencing.

The final suite passes 88 tests across 19 files with real PostgreSQL and Redis integration enabled, plus lint, strict type checking and image builds. The implementation and compatible database image passed CI for commit `d9a955b` ([run 20](https://github.com/YahyaNashar22/distributed-web-scraper/actions/runs/48988365170)). CI checks containers and local crawler fixtures; the recorded Ollama evaluations run on this laptop. Admin/viewer browser checks passed at desktop, 390-pixel and 320-pixel widths, including original citations, saved-version navigation and graph-edge evidence. No JavaScript errors were observed. Viewer requests to indexing, grading, usage and merge-audit endpoints returned 403. Browser validation and final CI are recorded in the delivery checks. The two maintained documents are this report and the operations guide; the ontology, prompts and evaluation JSON are required implementation/evidence files.

## Delivered artifacts and operation

The repository includes the complete operations guide, source profiles, measured Phase 1 evidence, ontology, prompts, the 30-question evaluation and comparison/audit outputs, this combined report and its rendered PDF. The local submission bundle also contains a PostgreSQL custom-format dump with the vector index, graph, evidence and archive. Local user accounts and account-bound idempotency records are removed from the handoff dump; a test restore checks that the data remain readable. The first restore check caught an older PostgreSQL 17.10 vector image against a volume containing newer column-version metadata. Compose and CI now pin a maintained PostgreSQL 17.12 vector image by digest. The local registry download was interrupted, so the existing 17.10 server remains running. A cached 17.12 client produced the portable handoff dump, which was restored into a fresh temporary database: 957 pages, 1,051 versions, 4,416 chunks, 2,798 cached vectors, 290 nodes, 468 edges, 1,521 evidence records and zero local users. Temporary databases were removed afterward. No source catalog metadata was manually edited. The pinned 17.12 deployment also passes CI. See the [PostgreSQL 17.12 release notes](https://www.postgresql.org/docs/17/release-17-12.html) for the column-versioning compatibility change. The separately packaged sample contains 100 documents per selected source, their fields, links, hashes, timestamps and retained versions, plus source notices. It omits legacy and synthetic sources.

```sh
node scripts/start.mjs --demo -d
node scripts/register-sources.mjs
node scripts/export.mjs --submission
node scripts/check-submission.mjs artifacts/submission/documents.json
```

Registration does not start crawls. A clean checkout has an empty archive: restore the supplied database into a new review database as described in the guide, collect configured sources through the dashboard, or inspect the delivered sample JSON. `node scripts/export.mjs` remains the full-archive export. For Docker-only operation, run the helper scripts through `docker compose exec -T api node ...` and copy generated files out of `/app/artifacts/` as explained in the [usage guide](user-guide.md).

The video was omitted per the user's updated requirement. Autoscaling, reranking and link/table-derived graph-edge bonuses are not implemented. Historical dead letters remain visible; they were not erased to make the dashboard appear successful. The selected-source validation crawls have zero failures.
