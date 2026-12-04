# Selected League sources

Reviewed December 4, 2026. The submission uses the three profiles in [submission-sites.json](../config/submission-sites.json). All cover League of Legends champions, items or game mechanics. English and Mexican Spanish are preserved as published; no AI extraction or translation is used.

| Role                         | Source                                                                         | Verified behavior                                                                                                                                                             | Shared host rate    |
| ---------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| A: static HTML               | [League Wiki](https://wiki.leagueoflegends.com/en-us/Item)                     | Item/reference text is present in the HTTP response; name, stats, cost and license selectors checked against saved HTML                                                       | 0.5 requests/second |
| B: JavaScript                | [La Enciclopedia del Invocador](https://lol-encyclopedia.vercel.app/champions) | Raw index has zero champion links; guarded Chromium/Edge rendering discovers 172 champion links. Detail pages preserve Spanish names, subtitles, roles and narrative blocks   | 1 request/second    |
| C: pagination and 500+ pages | [League of Data Base](https://league-of-data-base.com/en/items)                | Catalogue has 858 entries, 72 catalogue pages and a real Next link; pages 1 and 2 differ. The crawler followed pagination and collected more than 500 distinct HTML documents | 1 request/second    |

The rates above are project settings, not limits published by the sites. Workers share one Redis limiter per hostname, including browser network resources. More worker containers do not multiply a host's rate. Any stricter robots Crawl-delay takes precedence. Exact crawl results and raw/rendered hashes are in [source-validation.json](benchmarks/source-validation.json).

## Robots and allowed scope

- Wiki: [robots.txt](https://wiki.leagueoflegends.com/robots.txt) permits the selected article paths for the descriptive project bot. Discovery excludes namespace pages such as File, Category and Special, as well as query links. Old out-of-scope records are retained in the full archive and excluded from the focused sample when they lack reviewed selector fields.
- Encyclopedia: `/robots.txt` returned 404, treated as no REP restrictions. Only `/champions` and individual `/champions/ID` navigation are in scope. `ddragon.leagueoflegends.com` is explicitly approved for the public data requests the page needs; its resources still pass address, robots and shared-rate checks. Images, fonts, stylesheets and unapproved third-party hosts are blocked.
- Data Base: [robots.txt](https://league-of-data-base.com/robots.txt) allows `/en/items` and its `?page=N` links. The profile excludes accounts, APIs, donations, builds, other languages and alternate patches. The English current-patch sitemap advertised 1,086 URLs; the 500-page evidence comes from actual crawl storage, not that advertised count alone.

Saving/registering a source does not fetch its page. The worker validates the destination, checks robots rules and acquires the shared rate slot before content requests. HTTP redirects are checked hop by hop. Browser redirects fail closed because Playwright routing does not reliably intercept every redirect hop; configure canonical browser/resource URLs. No CAPTCHA, login, paywall or bot block was bypassed.

The local contact is `LeagueArchiveBot/1.0 (+https://github.com/YahyaNashar22/distributed-web-scraper/issues)`. Keep that contact monitored or configure your own valid email/HTTPS contact.

## Terms, attribution and content rights

Wiki page footers identify text as [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The [publisher's licensing page](https://meta.weirdgloop.org/w/Meta:Copyrights) requires checking each wiki's actual license and retaining attribution. The sample keeps article titles, URLs and license notices, credits Wiki contributors and identifies cleaning/adaptation. Cleaned Wiki text adaptations retain CC BY-SA 3.0. Media have separate rights and are omitted.

The Encyclopedia's [published project documentation](https://github.com/AlexMdz5620/LoL-encyclopedia) identifies Riot Data Dragon as the game-data source. Its public pages expose no additional crawling terms; a missing robots file is not a content license. Only public champion content is collected. The site's code and artwork are not redistributed.

Data Base's [terms](https://league-of-data-base.com/en/legal/terms) and [legal notice](https://league-of-data-base.com/en/legal/notice) describe free public encyclopedia access and retain Riot's rights in game data. They do not prohibit the bounded public encyclopedia crawl. The site's CC BY-NC code license does not license its game content; this project does not copy that code or original site design/prose, accounts or builds.

Riot-derived samples are supplied for this noncommercial educational fan project under the conditions of Riot's [fan-content policy](https://www.riotgames.com/en/legal) and applicable terms. They are not offered under the repository's ISC license or a new Creative Commons grant. Riot Games does not endorse or sponsor League Archive. Any later commercial use or broader distribution needs its own rights review. Machine-readable source notices accompany the submission JSON.

## Reproduce the collection

After startup and reviewing the current policies/contact:

```sh
node scripts/register-sources.mjs
```

This registers missing profiles and never starts a crawl or overwrites existing records. Use the admin dashboard to run the selected sources. The validation runs used full mode, a 115-page budget for Wiki and the browser source, and a 620-page budget/depth 50 for the paginated source. A page budget counts catalogue URLs too; the submission exporter chooses 100 detail documents per source with fields and retained history.

```sh
node scripts/export.mjs --submission
node scripts/check-submission.mjs artifacts/submission/documents.json
```

The exporter omits catalogue seeds, legacy sources and documents without selector fields; a static seed article with reference content is retained. It writes a separate focused sample; an ordinary export still includes the entire archive.

## Earlier sources

MOBAFire was excluded after its guide index returned a 403 bot block; no bypass was attempted. Its distribution terms were also less suitable for a sample export. Earlier League of Items records and their dead letters remain in the local archive, but are not selected for this submission. Do not confuse historical failures with the new source-validation crawls.

For Phase 2, [Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon) remains useful for exact patch-pinned champion/item JSON. It complements these three HTML sources. Preserve source language, patch context and provenance before combining records or making cross-source claims.
