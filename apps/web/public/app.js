import { createRagUI } from "./rag.js";
const $ = (selector) => document.querySelector(selector);
let user;
let sites = [];
let offset = 0;
const pageSize = 20;

function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = String(text ?? "");
  if (className) node.className = className;
  return node;
}
function notice(message = "", kind = "error") {
  $("#notice").textContent = message;
  $("#notice").hidden = !message;
  $("#notice").dataset.kind = kind;
}
function link(text, href) {
  const node = el("a", text);
  node.href = href;
  return node;
}
function date(value) {
  return new Date(value).toLocaleString();
}
function badge(text, status = "") {
  return el("span", text, `badge${status ? ` status-${status}` : ""}`);
}
function emptyState(title, message, action, href) {
  const node = el("div", "", "empty-state");
  node.append(el("strong", title), el("p", message));
  if (action) node.append(link(action, href));
  return node;
}
function errorNote(message) {
  const text = String(message ?? "");
  if (!text.startsWith("Document rejected")) return el("p", text);
  const node = el("div");
  node.append(
    el(
      "p",
      text.includes('"blocks"')
        ? "No readable content blocks were extracted. Check the content container and whether this page needs browser rendering. File and image pages may need to be excluded."
        : "The extracted page did not match the document schema. Check its title, content, and extraction settings.",
    ),
  );
  const details = el("details");
  details.append(el("summary", "Technical details"), el("pre", text));
  node.append(details);
  return node;
}
function sourceLibraryLink(siteId, text = "Browse documents") {
  const node = link(text, "#search");
  node.className = "text-link";
  node.addEventListener("click", () => {
    $("#search-form select[name=siteId]").value = siteId;
    $("#search-form input[name=q]").value = "";
    offset = 0;
    if (location.hash === "#search")
      search().catch((error) => notice(error.message));
  });
  return node;
}
function updateCrawlHint() {
  const site = sites.find(
    (site) => site.id === $("#crawl-form select[name=siteId]").value,
  );
  $("#crawl-source-hint").textContent = site
    ? `${site.hostname} · ${site.fetchStrategy === "browser" ? "Browser rendering" : "HTTP fetching"} · ${site.requestsPerSecond} requests/second shared across workers`
    : "Add an approved source before starting your first crawl.";
  $("#crawl-mode-hint").textContent =
    $("#crawl-form select[name=mode]").value === "incremental"
      ? "Incremental crawl revisits known pages and discovers links. Only changed content creates a new version."
      : "Full crawl fetches pages again. Unchanged content keeps its existing version.";
}
async function api(path, body) {
  const response = await fetch(
    path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && user) showLogin();
    throw new Error(data.error ?? "Request failed");
  }
  return data;
}
function showLogin() {
  user = undefined;
  document.title = "Log in · League Archive";
  $("#workspace").hidden = true;
  $("#login-view").hidden = false;
  $("#identity").textContent = "";
  $("#logout").hidden = true;
}
async function showWorkspace(current) {
  user = current;
  $("#login-view").hidden = true;
  $("#workspace").hidden = false;
  $("#identity").replaceChildren(
    el("span", user.email, "identity-email"),
    badge(user.role, user.role === "admin" ? "running" : "enabled"),
  );
  $("#viewer-hint").hidden = user.role !== "viewer";
  $("#logout").hidden = false;
  document.querySelectorAll("[data-admin]").forEach((node) => {
    node.hidden = user.role !== "admin";
  });
  await loadSites();
  await route();
}
function table(headers, rows, empty = "Nothing here yet.") {
  if (!rows.length) return el("p", empty, "muted");
  const table = el("table");
  const head = el("thead");
  const tr = el("tr");
  headers.forEach((text) => tr.append(el("th", text)));
  head.append(tr);
  table.append(head);
  const body = el("tbody");
  rows.forEach((cells) => {
    const row = el("tr");
    cells.forEach((cell) => {
      const td = el("td");
      td.append(
        cell instanceof Node
          ? cell
          : document.createTextNode(String(cell ?? "")),
      );
      row.append(td);
    });
    body.append(row);
  });
  table.append(body);
  const wrapper = el("div", "", "table-scroll");
  wrapper.append(table);
  return wrapper;
}
function button(text, action) {
  const node = el("button", text);
  node.type = "button";
  node.addEventListener("click", async () => {
    node.disabled = true;
    try {
      await action();
    } catch (error) {
      notice(error.message);
    } finally {
      node.disabled = false;
    }
  });
  return node;
}
function renderSourceReview(root, result) {
  root.replaceChildren();
  const title =
    result.decision === "allowed"
      ? "Robots allows this URL"
      : result.decision === "blocked"
        ? "This URL is blocked"
        : "Could not verify robots rules";
  root.append(
    badge(
      title,
      result.decision === "allowed"
        ? "enabled"
        : result.decision === "blocked"
          ? "failed"
          : "pending",
    ),
    el("p", result.reason),
  );
  if (result.enabled === false)
    root.append(
      el("p", "This source is disabled. Its crawl jobs cannot run.", "callout"),
    );
  if (result.inScope === false)
    root.append(
      el(
        "p",
        "This URL is outside the source's configured crawl scope.",
        "callout",
      ),
    );
  const original = link("Open robots.txt", result.robotsUrl);
  original.target = "_blank";
  original.rel = "noopener noreferrer";
  root.append(original, el("p", `Checked URL: ${result.url}`, "muted"));
  if (result.userAgent) {
    const response =
      result.httpStatus === null
        ? "not recorded for this cached copy"
        : String(result.httpStatus);
    root.append(
      el("p", `Crawler: ${result.userAgent}`),
      el(
        "p",
        `Robots HTTP response: ${response}. Effective rate: ${result.effectiveRequestsPerSecond} requests/second.`,
      ),
    );
    if ([404, 410].includes(result.httpStatus))
      root.append(
        el(
          "p",
          "No robots file was found. The crawler treats this as no REP restrictions; terms and licensing still need review.",
        ),
      );
    if ([401, 403].includes(result.httpStatus))
      root.append(
        el(
          "p",
          "Robots access was denied. The crawler applies a deny-all policy.",
        ),
      );
    if (result.matchingRule)
      root.append(
        el(
          "p",
          `Matching rule, line ${result.matchedLine}: ${result.matchingRule}`,
        ),
      );
    if (result.cacheExpiresAt)
      root.append(
        el(
          "p",
          `Shared rules cache expires ${date(result.cacheExpiresAt)}. Workers use this same policy.`,
          "muted",
        ),
      );
    const rules = el("details");
    rules.append(
      el("summary", "Rules used for this decision"),
      el("pre", result.rules || "No robots directives."),
    );
    root.append(rules);
  }
  root.append(
    el(
      "p",
      "Before crawling: review the publisher's terms, content license and your permitted use; set a conservative rate and narrow URL scope. This check fetches robots.txt, not page content, and does not verify browser rendering or grant permission.",
      "muted",
    ),
  );
}
async function loadSites() {
  sites = await api("/sites");
  for (const selector of [
    "#crawl-form select[name=siteId]",
    "#search-form select[name=siteId]",
  ]) {
    const select = $(selector);
    const previous = select.value;
    select.replaceChildren();
    if (selector.startsWith("#search")) {
      const option = el("option", "All sources");
      option.value = "";
      select.append(option);
    }
    sites
      .filter((site) => selector.startsWith("#search") || site.enabled)
      .forEach((site) => {
        const option = el("option", site.name);
        option.value = site.id;
        select.append(option);
      });
    if ([...select.options].some((option) => option.value === previous))
      select.value = previous;
  }
  const hasSource = sites.some((site) => site.enabled);
  $("#crawl-form button[type=submit]").disabled = !hasSource;
  $("#getting-started").hidden = hasSource;
  $("#source-count").textContent =
    `${sites.length} ${sites.length === 1 ? "source" : "sources"}`;
  ragUI.setSources(sites);
  updateCrawlHint();
  $("#source-list").replaceChildren(
    ...sites.map((site) => {
      const card = el("article", "", "source");
      const url = link(site.seedUrl, site.seedUrl);
      url.className = "source-url";
      const facts = el("div", "", "source-meta");
      for (const [label, value] of [
        [
          "Fetching",
          site.fetchStrategy === "browser"
            ? "JavaScript browser"
            : "Static HTML / HTTP",
        ],
        ["Shared rate", `${site.requestsPerSecond} requests/second`],
      ]) {
        const fact = el("div");
        fact.append(el("strong", value), el("span", label));
        facts.append(fact);
      }
      const actions = el("div", "", "source-actions");
      actions.append(sourceLibraryLink(site.id));
      const robots = link(
        "Open robots.txt",
        new URL("/robots.txt", site.seedUrl).href,
      );
      robots.target = "_blank";
      robots.rel = "noopener noreferrer";
      actions.append(robots);
      if (user.role === "admin" && site.enabled)
        actions.append(
          button("Use for crawl", () => {
            $("#crawl-form select[name=siteId]").value = site.id;
            updateCrawlHint();
            location.hash = "dashboard";
          }),
        );
      card.append(
        badge(
          site.enabled ? "Enabled" : "Disabled",
          site.enabled ? "enabled" : "disabled",
        ),
        el("h2", site.name),
        url,
        facts,
        actions,
      );
      if (user.role === "admin") {
        const review = el("details", "", "source-review");
        review.append(el("summary", "Review crawling rules"));
        const label = el("label", "URL to check");
        const input = el("input");
        input.type = "url";
        input.value = site.seedUrl;
        input.required = true;
        label.append(input);
        const result = el("div", "", "source-review-result");
        result.setAttribute("aria-live", "polite");
        review.append(
          label,
          button("Check robots and scope", async () => {
            if (!input.reportValidity()) return;
            result.textContent = "Checking the address and robots rules…";
            renderSourceReview(
              result,
              await api(`/sites/${site.id}/review`, { url: input.value }),
            );
          }),
          result,
        );
        card.append(review);
      }
      return card;
    }),
  );
  if (!sites.length)
    $("#source-list").append(
      emptyState(
        "No sources yet",
        user.role === "admin"
          ? "Add an approved website below, or register the local demo sources from your terminal."
          : "An admin needs to add a source before documents can be collected.",
        "Read the getting-started guide",
        "#help",
      ),
    );
}
$("#review-new-source").addEventListener("click", async () => {
  const form = $("#source-form");
  if (!form.elements.seedUrl.reportValidity()) return;
  const result = $("#new-source-review");
  result.textContent = "Checking the address and robots rules…";
  const button = $("#review-new-source");
  button.disabled = true;
  try {
    renderSourceReview(
      result,
      await api("/sites/review", {
        url: form.elements.seedUrl.value,
        requestsPerSecond: Number(form.elements.requestsPerSecond.value),
      }),
    );
  } catch (error) {
    result.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$("#english-source-example").addEventListener("click", () => {
  const form = $("#source-form");
  const values = {
    name: "Official English champions",
    seedUrl: "https://www.leagueoflegends.com/en-us/champions/",
    fetchStrategy: "http",
    requestsPerSecond: "0.5",
    contentSelector: "main",
    readySelector: "h1",
    linkPattern: "^/en-us/champions/(?:[a-z0-9-]+/)?$",
    fieldSelectors: '{"name":"h1"}',
    resourceHosts: "",
  };
  for (const [key, value] of Object.entries(values))
    form.elements[key].value = value;
  form.elements.termsReviewed.checked = false;
  $("#new-source-review").replaceChildren();
  form.scrollIntoView({ block: "start" });
  notice(
    "English champion settings filled in. Check robots and review the publisher's terms and license before adding it.",
    "success",
  );
});
async function dashboard() {
  const [health, crawls, failed] = await Promise.all([
    api("/health"),
    api("/crawls?limit=20"),
    user.role === "admin" ? api("/dlq?limit=100") : [],
  ]);
  $("#metrics").replaceChildren(
    ...[
      [
        health.activeWorkers,
        "Active workers",
        "Worker processes connected to the queue.",
      ],
      [
        (health.queue.wait ?? 0) + (health.queue.delayed ?? 0),
        "Waiting / delayed",
        "Queued now or waiting for a retry.",
      ],
      [
        health.queue.active ?? 0,
        "Active jobs",
        "URLs currently assigned to workers.",
      ],
      [
        health.queue.failed ?? 0,
        "Queue failures",
        "Retained failed deliveries, including older jobs.",
      ],
    ].map(([value, label, description]) => {
      const node = el("div", "", "metric");
      node.append(
        el("span", label, "metric-label"),
        el("strong", value),
        el("p", description),
      );
      return node;
    }),
  );
  const cards = crawls.map((crawl) => {
    const card = el("article", "", "crawl-card");
    const head = el("div", "", "crawl-head");
    const title = el("div");
    title.append(
      el("h3", crawl.site),
      el(
        "span",
        `${crawl.mode === "full" ? "Full crawl" : "Incremental crawl"} · ${date(crawl.createdAt)} · limit ${crawl.maxPages} / depth ${crawl.maxDepth}`,
        "crawl-meta",
      ),
    );
    head.append(title, badge(crawl.status, crawl.status));
    const finished = crawl.completed + crawl.failed + crawl.skipped;
    const progress = el("progress");
    progress.max = Math.max(1, crawl.total);
    progress.value = finished;
    progress.setAttribute("aria-label", `Finished URLs for ${crawl.site}`);
    const meter = el("div", "", "crawl-progress");
    meter.append(
      progress,
      el("span", `${finished} / ${crawl.total} URLs finished`),
    );
    const bottom = el("div", "", "crawl-bottom");
    const counts = el("div", "", "crawl-breakdown");
    for (const [value, label] of [
      [crawl.completed, "successful"],
      [crawl.processing, "processing"],
      [crawl.skipped, "skipped"],
      [crawl.failed, "failed"],
    ])
      counts.append(el("span", `${value} ${label}`));
    const actions = el("div", "", "actions");
    actions.append(
      sourceLibraryLink(crawl.siteId, "View documents"),
      button("View details", async () => {
        const detail = await api(`/crawls/${crawl.id}`);
        $("#crawl-error-context").textContent =
          `${detail.site} · ${detail.status} · ${detail.completed} successful, ${detail.skipped} skipped, ${detail.failed} failed. Notes can include transient errors; check each task’s current status.`;
        $("#errors").replaceChildren(
          table(
            ["URL", "Status", "Attempts", "Error"],
            detail.errors.map((error) => [
              error.url,
              badge(error.status, error.status),
              error.attempts,
              errorNote(error.error),
            ]),
            "No errors or skipped URL notes recorded for this crawl.",
          ),
        );
        $("#crawl-details").hidden = false;
        $("#crawl-details").open = true;
        $("#crawl-details summary").focus();
      }),
    );
    bottom.append(counts, actions);
    card.append(head, meter, bottom);
    return card;
  });
  $("#crawls").replaceChildren(
    ...(cards.length
      ? cards
      : [
          emptyState(
            "Ready for your first crawl",
            "Choose a source above and start a small full crawl. Your progress will appear here.",
            "How crawling works",
            "#help",
          ),
        ]),
  );
  $("#health-status").textContent = "API online";
  $("#health-status").className = "badge status-healthy";
  $("#dlq-count").textContent = failed[0]?.total ?? 0;
  if (user.role === "admin")
    $("#dead-letters").replaceChildren(
      table(
        ["URL", "Attempts", "Last error", "Action"],
        failed.map((job) => [
          job.url,
          job.attempts,
          errorNote(job.error),
          button("Retry", async () => {
            await api(`/dlq/${job.id}/retry`, {});
            await dashboard();
            notice(
              "Job queued again. Follow its crawl above to see the outcome.",
              "success",
            );
          }),
        ]),
        "All clear. No unresolved failed jobs to retry.",
      ),
    );
  $("#refresh-status").textContent =
    `Updated ${new Date().toLocaleTimeString()} · every 5 seconds`;
}
function snippet(text) {
  const paragraph = el("p", "", "snippet");
  for (const part of text.split(/(⟦.*?⟧)/g))
    paragraph.append(
      part.startsWith("⟦")
        ? el("mark", part.slice(1, -1))
        : document.createTextNode(part),
    );
  return paragraph;
}
async function search() {
  const form = new FormData($("#search-form"));
  const q = String(form.get("q") ?? "").trim();
  const params = new URLSearchParams({
    limit: String(pageSize),
    offset: String(offset),
  });
  if (form.get("siteId")) params.set("siteId", form.get("siteId"));
  if (q) params.set("q", q);
  const results = await api(`${q ? "/search" : "/documents"}?${params}`);
  $("#results").replaceChildren(
    ...results.map((document) => {
      const card = el("article", "", "result");
      const heading = el("h2");
      heading.append(link(document.title, `#document/${document.id}`));
      card.append(
        badge(document.site, "running"),
        heading,
        el(
          "p",
          `Version ${document.version} · collected ${date(document.crawledAt)}${document.removedAt ? " · Removed at source" : ""}`,
          "muted",
        ),
      );
      if (document.snippet) card.append(snippet(document.snippet));
      const source = link(document.url, document.url);
      source.className = "source-url";
      card.append(source);
      return card;
    }),
  );
  if (!results.length)
    $("#results").append(
      emptyState(
        q ? "No matching documents" : "Nothing collected here yet",
        q
          ? "Try fewer keywords or choose another source. Search only covers pages already in your archive."
          : "Start a crawl, then return here to browse the pages it collected.",
        "Check crawl progress",
        "#dashboard",
      ),
    );
  $("#result-count").textContent = results.length
    ? `${results[0].total} ${results[0].total === 1 ? "document" : "documents"} · showing ${offset + 1}–${offset + results.length}${q ? ` · matching “${q}”` : " · browsing the archive"}`
    : "0 documents";
  $("#previous").disabled = offset === 0;
  $("#next").disabled =
    results.length < pageSize ||
    offset + results.length >= (results[0]?.total ?? 0);
  $("#page-number").textContent = `Page ${Math.floor(offset / pageSize) + 1}`;
}
async function showDocument(id, version) {
  const [document, versions] = await Promise.all([
    api(`/documents/${id}${version ? `?version=${version}` : ""}`),
    api(`/documents/${id}/versions`),
  ]);
  const root = $("#document");
  root.replaceChildren(
    el("p", "FROM THE ARCHIVE", "eyebrow"),
    el("h1", document.title),
  );
  const meta = el("div", "", "document-meta");
  meta.append(
    link(document.url, document.url),
    badge(document.site, "running"),
  );
  const select = el("select");
  select.setAttribute("aria-label", "Document version");
  versions.forEach((version) => {
    const option = el(
      "option",
      `Version ${version.version} · ${date(version.crawledAt)}`,
    );
    option.value = version.version;
    option.selected = version.version === document.version;
    select.append(option);
  });
  select.addEventListener("change", () =>
    showDocument(id, select.value).catch((error) => notice(error.message)),
  );
  meta.append(select);
  root.append(meta);
  const facts = el("div", "", "document-facts");
  facts.append(
    badge(`Viewing version ${document.version}`),
    badge(`${document.blocks.length} content blocks`),
    badge(
      `${versions.length} saved ${versions.length === 1 ? "version" : "versions"}`,
    ),
  );
  root.append(facts);
  if (document.removedAt)
    root.append(
      el(
        "p",
        `Removed at source on ${date(document.removedAt)}. This retained version remains available.`,
        "callout",
      ),
    );
  if (Object.keys(document.extractedFields).length) {
    root.append(el("h2", "Extracted fields"));
    root.append(
      table(
        ["Field", "Value"],
        Object.entries(document.extractedFields).map(([key, value]) => [
          key,
          typeof value === "string" ? value : JSON.stringify(value),
        ]),
      ),
    );
  }
  const blocks = el("article", "", "document-blocks");
  document.blocks.forEach((block) => {
    if (block.type === "heading")
      blocks.append(el(`h${Math.min(block.level + 1, 6)}`, block.text));
    else if (block.type === "paragraph") blocks.append(el("p", block.text));
    else if (block.type === "list") {
      const list = el(block.ordered ? "ol" : "ul");
      block.items.forEach((item) => list.append(el("li", item)));
      blocks.append(list);
    } else if (block.type === "table")
      blocks.append(table(block.headers, block.rows));
  });
  root.append(blocks);
  const links = el("details");
  links.append(
    el("summary", `Links found on this page (${document.links.length})`),
  );
  links.append(
    el(
      "p",
      "These links were captured from the source page. They may lead outside your collected archive.",
      "muted",
    ),
  );
  const list = el("ul");
  document.links.forEach((item) => {
    const li = el("li");
    li.append(link(item.text || item.url, item.url));
    list.append(li);
  });
  links.append(list);
  root.append(links);
  const raw = el("details");
  raw.append(el("summary", "Raw HTML and fetch details"));
  raw.append(
    el(
      "p",
      "This is the latest captured response for this page, including HTML, headers, status, and timing. It does not change when you select an older cleaned version above.",
      "muted",
    ),
  );
  raw.addEventListener("toggle", async () => {
    if (!raw.open || raw.querySelector("pre")) return;
    try {
      raw.append(
        el("pre", JSON.stringify(await api(`/pages/${id}/raw`), null, 2)),
      );
    } catch (error) {
      notice(error.message);
    }
  });
  root.append(raw);
}
async function route() {
  if (!user) return;
  notice();
  const [view, id, version] = location.hash.slice(1).split("/");
  const selected = [
    "search",
    "sources",
    "document",
    "help",
    "ask",
    "graph",
  ].includes(view)
    ? view
    : "dashboard";
  document.querySelectorAll("#workspace > section").forEach((section) => {
    section.hidden = section.id !== `${selected}-view`;
  });
  document.querySelectorAll(".main-nav a").forEach((a) => {
    if (a.hash === `#${selected}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.title = `${{ dashboard: "Crawl dashboard", search: "Search library", sources: "Sources", document: "Document", help: "How to use", ask: "Ask the archive", graph: "Knowledge graph" }[selected]} · League Archive`;
  if (selected === "ask") await ragUI.load();
  else if (selected === "dashboard") await dashboard();
  else if (selected === "search") await search();
  else if (selected === "sources") await loadSites();
  else if (selected === "document" && id)
    await showDocument(encodeURIComponent(id), version);
}
function handleForm(selector, action) {
  $(selector).addEventListener("submit", async (event) => {
    event.preventDefault();
    notice();
    const submit = event.currentTarget.querySelector("button[type=submit]");
    const originalText = submit.textContent;
    submit.disabled = true;
    submit.textContent = submit.dataset.busy ?? originalText;
    try {
      await action(new FormData(event.currentTarget));
    } catch (error) {
      notice(error.message);
    } finally {
      submit.disabled = false;
      submit.textContent = originalText;
    }
  });
}
handleForm("#login-form", async (form) => {
  const session = await api("/auth/login", Object.fromEntries(form));
  $("#login-form").reset();
  await showWorkspace(session.user);
});
handleForm("#crawl-form", async (form) => {
  await api("/crawls", {
    ...Object.fromEntries(form),
    maxPages: Number(form.get("maxPages")),
    maxDepth: Number(form.get("maxDepth")),
  });
  await dashboard();
  notice(
    "Crawl started. Progress updates here every 5 seconds; use View documents to browse the results.",
    "success",
  );
});
handleForm("#search-form", async () => {
  offset = 0;
  await search();
});
handleForm("#source-form", async (form) => {
  const hostname = new URL(String(form.get("seedUrl"))).hostname;
  const existing = sites.find((site) => site.hostname === hostname);
  if (existing)
    throw new Error(
      `This hostname already has a source named “${existing.name}”. Choose it from the list above.`,
    );
  let fieldSelectors;
  try {
    fieldSelectors = JSON.parse(form.get("fieldSelectors"));
  } catch {
    throw new Error(
      'Field selectors must be valid JSON. Example: {"role":".role"}',
    );
  }
  if (
    !fieldSelectors ||
    Array.isArray(fieldSelectors) ||
    typeof fieldSelectors !== "object" ||
    Object.values(fieldSelectors).some((value) => typeof value !== "string")
  )
    throw new Error(
      'Field selectors must map field names to CSS selector strings. Example: {"role":".role"}',
    );
  await api("/sites", {
    ...Object.fromEntries(form),
    requestsPerSecond: Number(form.get("requestsPerSecond")),
    fieldSelectors,
    resourceHosts: String(form.get("resourceHosts") ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
    linkPattern: form.get("linkPattern") || null,
    termsReviewed: form.get("termsReviewed") === "on",
  });
  $("#source-form").reset();
  await loadSites();
  notice(
    "Source added. Choose Use for crawl to start collecting its pages.",
    "success",
  );
});
$("#crawl-form select[name=siteId]").addEventListener(
  "change",
  updateCrawlHint,
);
$("#crawl-form select[name=mode]").addEventListener("change", updateCrawlHint);
$("#previous").addEventListener("click", () => {
  offset = Math.max(0, offset - pageSize);
  search().catch((error) => notice(error.message));
});
$("#next").addEventListener("click", () => {
  offset += pageSize;
  search().catch((error) => notice(error.message));
});
$("#logout").addEventListener("click", async () => {
  try {
    await api("/auth/logout", {});
    showLogin();
  } catch (error) {
    notice(error.message);
  }
});
window.addEventListener("hashchange", () =>
  route().catch((error) => notice(error.message)),
);
let refreshing = false;
setInterval(async () => {
  if (!user || $("#dashboard-view").hidden || refreshing || document.hidden)
    return;
  refreshing = true;
  try {
    await dashboard();
  } catch (error) {
    $("#health-status").textContent = "Refresh failed";
    $("#health-status").className = "badge status-offline";
    notice(error.message);
  } finally {
    refreshing = false;
  }
}, 5000);
const ragUI = createRagUI({
  api,
  el,
  link,
  table,
  notice,
  getUser: () => user,
});
try {
  await showWorkspace(await api("/auth/me"));
} catch {
  showLogin();
}
