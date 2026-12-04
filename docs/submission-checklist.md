# Submission checklist

Prepared against all seven pages of the Phase 1 assignment on December 4, 2026. The video is omitted per the user's updated requirement. The implementation and three-source dataset checks pass; source content remains subject to its recorded rights and conditions.

## Delivered evidence

| Requirement                                | Verified result                                                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Three common-theme websites                | League Wiki, La Enciclopedia del Invocador, League of Data Base; [profiles and source notices](../config/submission-sites.json)                                        |
| Static, JavaScript and pagination behavior | Raw Wiki HTML; zero raw versus 172 rendered champion links on the browser source; Next-link pagination and 620 distinct successfully fetched HTML pages on Data Base   |
| At least 100 documents per source          | Focused JSON contains exactly 100 per selected source: 300 current documents, all with selector fields; no synthetic or legacy source records                          |
| Retained versions                          | 79 sampled Wiki documents have history; the Item reference article has versions 1, 2 and 3. Extraction changes are explicitly distinguished from remote source edits   |
| Structure and extra content type           | Ordered headings/paragraphs/lists; HTML tables and definition-list term/value tables; fields and links remain separate                                                 |
| Politeness and boundaries                  | Robots before content, shared Redis host rate, explicit resource hosts, Retry-After/backoff, guarded HTTP redirects and blocked browser redirects                      |
| Distributed reliability                    | Independent worker containers; idempotent writes, durable outbox, timeout/429/DLQ retry/crash/removal evidence in [faults.json](benchmarks/faults.json)                |
| Scaling measurement                        | Same 601 local pages with 1/2/4 worker containers; elapsed time and pages/minute table/chart, dated setup and limitations in the report                                |
| API, roles and UI                          | Required authenticated endpoints, admin/viewer controls, indexed search/snippets, source filter, raw view, fields, versions, mobile layout and Swagger checked in Edge |
| Quality and CI                             | 69 tests across 15 files, lint/typecheck/build passed; CI also starts containers and runs fixture and browser-policy smoke checks                                      |
| Startup and operation                      | One-command start; README and [complete operations guide](user-guide.md) cover frontend, logs, scaling, exports, backup and development                                |
| Report                                     | [Report source](phase-1-report.md) and rendered PDF with three diagrams, benchmark chart, source compliance and measured evidence                                      |
| Secrets                                    | `.env` and artifacts excluded from Git; public repository contains `.env.example`, not credentials. Bundle uses an explicit file list                                  |

See [source-validation.json](benchmarks/source-validation.json) for exact crawl IDs, dates, raw/rendered hashes, actual pagination URLs and export counts. The new live-source crawls completed 115/115 browser tasks and 620/620 pagination tasks with zero failures. Earlier dead letters and the earlier League of Items archive were retained and excluded from the focused sample.

## Reproduce and inspect

Start from the repository root with Node 26 and Docker:

```sh
node scripts/start.mjs --demo -d
node scripts/register-sources.mjs
```

Registration adds missing source profiles only. A fresh checkout has no collected data. Review current terms, rates and the crawler contact before starting real crawls in the admin dashboard. Use a browser-source budget of at least 101 to allow for its index page, and a depth sufficient for discovered links. The validation profiles/runs are documented in [site-selection.md](site-selection.md).

After collecting:

```sh
node scripts/export.mjs --submission
node scripts/check-submission.mjs artifacts/submission/documents.json
```

The focused exporter takes 100 current reference/detail documents per selected source, preserves every retained version and includes source notices. It skips legacy hosts, catalogue seeds, removed records and records without selector fields; a static seed article is retained when it contains reference content. It exits unsuccessfully if a source is short. Ordinary `node scripts/export.mjs` still exports the full archive. Set `EXPORT_FILE` for another output location.

The checker is offline and does not start a crawl. Its data checks do not establish semantic completeness, legal permission or JavaScript behavior by themselves; those were reviewed separately and recorded in the report/evidence. Keep the original source languages and patch context for Phase 2.

Open http://localhost:3000, log in with the local `.env` credentials, and inspect Dashboard, Search library and source filters. Search `Aatrox` for the Spanish source; open the Wiki Item article and switch among its three versions. The source names already in a user's database need not match fresh profile labels. `docker compose logs -f api worker` shows backend activity, and `docker compose ps` shows worker replicas.

## Handoff files

- Repository: https://github.com/YahyaNashar22/distributed-web-scraper
- Final passing [GitHub Actions workflow](https://github.com/YahyaNashar22/distributed-web-scraper/actions/workflows/ci.yml).
- `docs/phase-1-report.pdf` and its editable Markdown source.
- `artifacts/submission/submission-bundle.zip`: report PDF, 300-document JSON with history/notices, README/usage guide, source profiles and evidence, benchmark data/chart and fault evidence.
- Video omitted per the updated requirement. Autoscaling is an optional bonus and is not implemented.

Generated sample data and the bundle remain gitignored and are supplied separately for the academic handoff. Source content is not relicensed under the code's ISC license. Review the recorded source conditions before wider distribution or commercial reuse.
