import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";

let revision = 1;
let delayMs = 80;
let failures = {};
let gone = [];
const counts = new Map();
const names = [
  "Aatrox",
  "Ahri",
  "Akali",
  "Ashe",
  "Garen",
  "Jinx",
  "Lux",
  "Teemo",
];
const wrap = (content) =>
  `<!doctype html><html><head><title>League test archive</title></head><body><nav>Navigation to remove</nav><main>${content}</main><footer>Footer to remove</footer></body></html>`;
function content(number) {
  return `<h1>${names[(number - 1) % names.length]} — fixture ${number}</h1><p>Synthetic League of Legends test data. Revision ${revision}. This is not real game information.</p><h2>Sample stats</h2><table><tr><th>Field</th><th>Value</th></tr><tr><td>Revision</td><td>${revision}</td></tr></table><p>Role: <span class="role">Fixture role</span></p>`;
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://fixture");
    if (url.pathname === "/health") {
      res.end("ok");
      return;
    }
    if (url.pathname === "/robots.txt") {
      res.setHeader("Content-Type", "text/plain");
      res.end("User-agent: *\nDisallow: /private/\n");
      return;
    }
    if (url.pathname === "/control" && req.method === "POST") {
      let text = "";
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 16000) throw new Error("Body too large");
      }
      const input = JSON.parse(text);
      revision = input.revision ?? revision;
      delayMs = input.delayMs ?? delayMs;
      failures = input.failures ?? {};
      gone = input.gone ?? [];
      counts.clear();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ revision, delayMs }));
      return;
    }
    const path = url.pathname + url.search;
    const attempts = (counts.get(path) ?? 0) + 1;
    counts.set(path, attempts);
    const failure = failures[path];
    if (failure && attempts <= (failure.times ?? Infinity)) {
      if (failure.delayMs) await setTimeout(failure.delayMs);
      res.statusCode = failure.status ?? 503;
      if (failure.retryAfter !== undefined)
        res.setHeader("Retry-After", String(failure.retryAfter));
      res.end("Intentional fixture failure");
      return;
    }
    if (gone.includes(path)) {
      res.statusCode = 404;
      res.end("Removed fixture");
      return;
    }
    await setTimeout(delayMs);
    if (url.pathname === "/render.js") {
      const number = Math.max(
        0,
        Math.min(100, Number(url.searchParams.get("id"))),
      );
      const markup = number
        ? content(number)
        : `<h1>Browser champion fixtures</h1><p>Synthetic browser-rendered test archive.</p>${Array.from({ length: 100 }, (_, i) => `<p><a href="/browser/${i + 1}">Champion ${i + 1}</a></p>`).join("")}`;
      res.setHeader("Content-Type", "text/javascript");
      res.end(
        `setTimeout(() => { document.querySelector('main').innerHTML=${JSON.stringify(markup)}; },100);`,
      );
      return;
    }
    let html;
    if (url.pathname === "/static/")
      html = wrap(
        `<h1>Static champion fixtures</h1><p>Synthetic test archive. Revision ${revision}.</p>${Array.from({ length: 100 }, (_, i) => `<p><a href="/static/${i + 1}">Champion ${i + 1}</a></p>`).join("")}`,
      );
    else if (/^\/static\/\d+$/.test(url.pathname))
      html = wrap(content(Number(url.pathname.split("/").pop())));
    else if (
      url.pathname === "/browser/" ||
      /^\/browser\/\d+$/.test(url.pathname)
    )
      html = wrap(
        `<script src="/render.js?id=${Number(url.pathname.split("/").pop()) || 0}"></script>`,
      );
    else if (url.pathname === "/catalog/")
      html = wrap(
        `<h1>Paginated League fixtures</h1><p>600 synthetic pages for benchmarking.</p>${Array.from({ length: 600 }, (_, i) => `<p><a href="/pages?page=${i + 1}">Page ${i + 1}</a></p>`).join("")}`,
      );
    else if (url.pathname === "/pages") {
      const page = Number(url.searchParams.get("page"));
      if (!Number.isInteger(page) || page < 1 || page > 600) {
        res.statusCode = 404;
        res.end("No page");
        return;
      }
      html = wrap(
        content(page) +
          (page < 600 ? `<a href="/pages?page=${page + 1}">Next page</a>` : ""),
      );
    } else {
      res.statusCode = 404;
      res.end("No fixture");
      return;
    }
    const etag = `"${createHash("sha256").update(html).digest("hex")}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (req.headers["if-none-match"] === etag) {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.end(html);
  } catch (error) {
    res.statusCode = 400;
    res.end(error.message);
  }
});
server.listen(8080, "0.0.0.0", () =>
  console.log("Local fixture server listening on 8080"),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close());
