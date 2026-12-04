# Phase 2 extension notes

Keep the current boundaries: application models/use cases/ports, infrastructure adapters, and thin app bootstraps/routes. Add a new port only when application behavior needs to depend on a replaceable external operation.

Use `pages.id` as a stable source identity and `(page_id, version)` as an immutable content identity. Blocks preserve heading order, list order and table cells; links retain the source version. Selector fields are stored separately from text. Keep these when adding chunking or retrieval rather than reconstructing structure from flattened text.

For embeddings or another derived index, add a version-created outbox event in the same transaction that inserts a document version. Consumers should use the document-version ID as their idempotency key. A repeat delivery must not create duplicate chunks or vectors. Do not call an embedding service inside a PostgreSQL transaction.

Keep search and any future retrieval restricted to current, non-removed pages by default. Historical versions remain available for explicit comparison and citation. Store the version used for each retrieved answer so a later crawl does not silently change its evidence.

Live sites are configuration, not subclasses. Add content containers, field selectors, browser readiness selectors and explicitly approved resource hosts per source. A substantially different extraction rule can implement `IPageParser` without changing worker lifecycle or queue delivery.

The delivered sources include English Wiki/item data and Mexican Spanish champion references. Preserve source language and game-patch context; Phase 1 does not translate content or cross-language queries. Use champion IDs, source URLs and provenance when linking entities. Definition lists are retained as term/value tables. Wiki history includes extraction-profile changes, so do not label every new version as a remote game-content change. Source content licenses and Riot's fan-content conditions are separate from the repository code license.

Current deliberate limits: one active crawl per source; crawl budgets count discovered tasks including skips/failures; incremental revisit selection is bounded; raw responses retain the latest attempt per task; browser re-crawls use hashes rather than conditional HTTP validation; user provisioning is local setup rather than account management. The existing idempotency-key table is reserved for a future API request-idempotency feature; worker write idempotency already uses task locks and database uniqueness.
