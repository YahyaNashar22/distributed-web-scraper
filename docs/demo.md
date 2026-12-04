# Repeatable demo and submission recording

Start with `node scripts/start.mjs --demo -d`, log in at http://localhost:3000, and run:

```sh
docker compose exec -T api node scripts/seed-fixtures.mjs
docker compose exec -T api node scripts/smoke.mjs
docker compose up -d --no-deps --scale worker=4 worker
```

Fixtures are synthetic. Use the approved real sites for the three live-site crawls in the final recording.

## Controlled failures and versions

With host dependencies installed (`npm ci`), run:

```sh
node scripts/faults.mjs --crash
```

This targets only the local static fixture. It verifies a 429 with a two-second Retry-After, a timed-out request that succeeds on retry, a permanently failing URL that enters the DLQ, admin retry, a killed active worker, a content change, and a subsequent 404. At least two worker replicas must be running for the crash check. Without `--crash`, it runs the other scenarios without Docker control. Results are written to `artifacts/faults.json`.

Keep the dashboard and worker logs visible while recording. The killed worker's BullMQ lock expires before another worker can recover the task, so allow roughly a minute for that part. Restart policies may bring the killed container back too; the recovered task can run on any healthy replica. Check the retained version count after recovery to demonstrate idempotent writes.

The fixture controller listens only on the local demo port:

```text
POST http://localhost:8081/control
Content-Type: application/json

{
  "revision": 2,
  "delayMs": 80,
  "failures": { "/static/": { "status": 429, "times": 1, "retryAfter": 2 } },
  "gone": []
}
```

`delayMs` on a failure can exceed the HTTP timeout to reproduce a network timeout. Omitting `times` makes a configured URL fail persistently. Setting `failures` to `{}` and `gone` to `[]` restores normal responses. The controller resets its request counters whenever it receives a configuration update.

## Scaling benchmark

Wait for all other crawls to finish, then run:

```sh
node scripts/benchmark.mjs
```

This changes the real Compose worker service to 1, 2 and 4 replicas, and fully crawls the same 601 fixture pages each time. The collection's rate is 100 requests/second; the fixture has an 80 ms response delay. Worker concurrency remains the same between runs. The measured interval includes crawl creation, outbox delivery, fetching and persistence. Repeated full crawls fetch all pages but create no extra versions for unchanged content.

Save `artifacts/benchmark.csv` and `artifacts/benchmark.json`. Chart worker count against pages/minute; include elapsed time, machine resources, concurrency and rate limit in the report. Speedup will eventually be limited by the shared per-domain rate, fixture server, database transactions, CPU or browser overhead. Do not run the scaling benchmark against a public site at this test rate.

Set `ENV_FILE` when using a different settings file, and `COMPOSE_PROJECT_NAME` when using a different project name, so the benchmark and crash driver control the same stack as the API. `API_URL` can override the API address.

The driver first warms an incomplete collection outside the measured interval, so all timed runs re-fetch existing pages and perform the same version-write work.

## Export

```sh
node scripts/export.mjs
```

The JSON export includes the current document and every retained version. Check that each of the three real sites contributes at least 100 documents and that a page has multiple versions. Keep synthetic fixture exports separate from real-site submission data.

For the delivered three-source sample, use `node scripts/export.mjs --submission`, then `node scripts/check-submission.mjs artifacts/submission/documents.json`. It selects 100 reference/detail documents per configured source with attribution and version history. Registration is available through `node scripts/register-sources.mjs`; see [the source review](site-selection.md). The user waived the video, so the recording sequence below is optional reference material.

## Suggested recording order (at most ten minutes)

1. Show one-command startup, dependency health, and login as admin/viewer.
2. Start the three approved real-site crawls and show structured documents, fields and tables.
3. Show the 1/2/4-worker benchmark results and separate worker containers.
4. Demonstrate the killed worker, timeout, 429, and permanent-failure/DLQ retry cases.
5. Show an incremental unchanged crawl, a changed fixture version and retained old content after removal.
6. Show live dashboard progress, indexed keyword search with source filtering, and document history.

Use the report's diagrams to explain the outbox and recovery briefly. Export the final report to PDF and add the narrated video link after recording; these are separate submission artifacts.
