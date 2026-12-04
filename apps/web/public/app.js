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
function notice(message = "") {
  $("#notice").textContent = message;
  $("#notice").hidden = !message;
}
function link(text, href) {
  const node = el("a", text);
  node.href = href;
  return node;
}
function date(value) {
  return new Date(value).toLocaleString();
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
  $("#workspace").hidden = true;
  $("#login-view").hidden = false;
  $("#identity").textContent = "";
  $("#logout").hidden = true;
}
async function showWorkspace(current) {
  user = current;
  $("#login-view").hidden = true;
  $("#workspace").hidden = false;
  $("#identity").textContent = `${user.email} · ${user.role}`;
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
  return table;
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
  $("#source-list").replaceChildren(
    ...sites.map((site) => {
      const card = el("article", "", "source");
      card.append(
        el("h2", site.name),
        link(site.seedUrl, site.seedUrl),
        el(
          "p",
          `${site.fetchStrategy === "browser" ? "Browser" : "HTTP"} · ${site.requestsPerSecond} requests/second · ${site.enabled ? "Enabled" : "Disabled"}`,
          "muted",
        ),
      );
      return card;
    }),
  );
  if (!sites.length)
    $("#source-list").append(
      el(
        "p",
        "No sources configured. An admin can add a source below.",
        "muted",
      ),
    );
}
async function dashboard() {
  const [health, crawls, failed] = await Promise.all([
    api("/health"),
    api("/crawls?limit=20"),
    user.role === "admin" ? api("/dlq?limit=100") : [],
  ]);
  $("#metrics").replaceChildren(
    ...[
      [health.activeWorkers, "Active workers"],
      [
        (health.queue.wait ?? 0) + (health.queue.delayed ?? 0),
        "Waiting / delayed",
      ],
      [health.queue.active ?? 0, "Active jobs"],
      [health.queue.failed ?? 0, "Queue failures"],
    ].map(([value, label]) => {
      const node = el("div", "", "metric");
      node.append(el("strong", value), el("span", label));
      return node;
    }),
  );
  $("#crawls").replaceChildren(
    table(
      [
        "Source",
        "Status",
        "Processed / discovered",
        "Errors",
        "Started",
        "Details",
      ],
      crawls.map((crawl) => [
        crawl.site,
        crawl.status,
        `${crawl.completed + crawl.failed + crawl.skipped} / ${crawl.total}`,
        crawl.failed,
        date(crawl.created_at),
        button("View", async () => {
          const detail = await api(`/crawls/${crawl.id}`);
          $("#errors").replaceChildren(
            table(
              ["URL", "Status", "Attempts", "Error"],
              detail.errors.map((error) => [
                error.url,
                error.status,
                error.attempts,
                error.error,
              ]),
              "No errors recorded.",
            ),
          );
          $("#crawl-details").hidden = false;
          $("#crawl-details").open = true;
        }),
      ]),
    ),
  );
  if (user.role === "admin")
    $("#dead-letters").replaceChildren(
      table(
        ["URL", "Attempts", "Last error", "Action"],
        failed.map((job) => [
          job.url,
          job.attempts,
          job.error,
          button("Retry", async () => {
            await api(`/dlq/${job.id}/retry`, {});
            await dashboard();
          }),
        ]),
        "No failed jobs.",
      ),
    );
  $("#refresh-status").textContent =
    `Updated ${new Date().toLocaleTimeString()} · every 5 seconds`;
}
function snippet(text) {
  const paragraph = el("p");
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
        heading,
        el(
          "p",
          `${document.site} · version ${document.version} · ${date(document.crawledAt)}${document.removedAt ? " · Removed at source" : ""}`,
          "muted",
        ),
      );
      if (document.snippet) card.append(snippet(document.snippet));
      card.append(link(document.url, document.url));
      return card;
    }),
  );
  if (!results.length)
    $("#results").append(el("p", "No documents found.", "muted"));
  $("#result-count").textContent = results.length
    ? `${results[0].total} documents`
    : "No results";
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
  root.replaceChildren(el("h1", document.title));
  const meta = el("div", "", "document-meta");
  meta.append(
    link(document.url, document.url),
    el("span", document.site, "muted"),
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
  if (document.removedAt)
    root.append(
      el(
        "p",
        `Removed at source on ${date(document.removedAt)}. This retained version remains available.`,
      ),
    );
  if (Object.keys(document.extractedFields).length)
    root.append(
      table(
        ["Field", "Value"],
        Object.entries(document.extractedFields).map(([key, value]) => [
          key,
          typeof value === "string" ? value : JSON.stringify(value),
        ]),
      ),
    );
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
  links.append(el("summary", `Links (${document.links.length})`));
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
  const [view, id] = location.hash.slice(1).split("/");
  const selected = ["search", "sources", "document"].includes(view)
    ? view
    : "dashboard";
  document.querySelectorAll("#workspace > section").forEach((section) => {
    section.hidden = section.id !== `${selected}-view`;
  });
  document.querySelectorAll("nav a").forEach((a) => {
    if (a.hash === `#${selected}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (selected === "dashboard") await dashboard();
  else if (selected === "search") await search();
  else if (selected === "sources") await loadSites();
  else if (id) await showDocument(encodeURIComponent(id));
}
function handleForm(selector, action) {
  $(selector).addEventListener("submit", async (event) => {
    event.preventDefault();
    notice();
    const submit = event.currentTarget.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      await action(new FormData(event.currentTarget));
    } catch (error) {
      notice(error.message);
    } finally {
      submit.disabled = false;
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
});
handleForm("#search-form", async () => {
  offset = 0;
  await search();
});
handleForm("#source-form", async (form) => {
  await api("/sites", {
    ...Object.fromEntries(form),
    requestsPerSecond: Number(form.get("requestsPerSecond")),
    fieldSelectors: JSON.parse(form.get("fieldSelectors")),
    resourceHosts: String(form.get("resourceHosts") ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
    linkPattern: form.get("linkPattern") || null,
    termsReviewed: form.get("termsReviewed") === "on",
  });
  $("#source-form").reset();
  await loadSites();
  notice("Source added.");
});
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
    notice(error.message);
  } finally {
    refreshing = false;
  }
}, 5000);
try {
  await showWorkspace(await api("/auth/me"));
} catch {
  showLogin();
}
