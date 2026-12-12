export function createRagUI({ api, el, link, table, notice, getUser }) {
  const edgeLabel = (edge) =>
    ({
      HAS_ABILITY: "has ability",
      HAS_ROLE: "has role",
      BUILDS_FROM: "builds from",
      GRANTS_STAT: "grants",
      HAS_EFFECT: "has effect",
      FROM_REGION: "comes from",
      RELATED_TO: edge.properties.relationship || "is related to",
    })[edge.type] ?? edge.type;
  const entityLabel = (node) =>
    node.type === "Item"
      ? `${node.name} (${node.key.split(":")[1].replace(/^id /, "item #")})`
      : node.name;
  const $ = (selector) => document.querySelector(selector);
  let requestId;
  let statusBusy = false;
  const sourceLink = (text, url) => {
    const node = link(text, url);
    node.target = "_blank";
    node.rel = "noopener noreferrer";
    return node;
  };
  async function waitForJob(job, onStatus) {
    const started = Date.now();
    while (Date.now() - started < 300000) {
      if (requestId !== job.id) return null;
      const state = await api(job.statusUrl);
      onStatus(
        state.status === "processing"
          ? "Reading your sources…"
          : "Waiting for a worker…",
      );
      if (state.status === "completed") return state.result;
      if (state.status === "failed")
        throw new Error(`The worker could not finish: ${state.error}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(
      "This job is still queued. Try again after indexing finishes, or check the worker logs.",
    );
  }
  function citationList(citations) {
    const list = el("ol", "", "citation-list");
    for (const citation of citations) {
      const item = el("li");
      item.id = `citation-${citation.number}`;
      item.append(
        sourceLink(`[${citation.number}] ${citation.title}`, citation.url),
        el("small", `Saved version ${citation.version}`),
        el("blockquote", citation.snippet),
        link(
          "Read saved version",
          `#document/${citation.pageId}/${citation.version}`,
        ),
      );
      list.append(item);
    }
    return list;
  }
  function renderAnswer(answer) {
    const root = $("#answer-result");
    const card = el(
      "article",
      "",
      `panel answer-card${answer.refused ? " answer-refused" : ""}`,
    );
    card.append(
      el("p", answer.refused ? "NO VERIFIED ANSWER" : "ANSWER", "eyebrow"),
    );
    for (const paragraph of answer.answer.split(/\n\n/)) {
      const node = el("p");
      for (const part of paragraph.split(/(\[\d+\])/)) {
        const number = Number(part.match(/^\[(\d+)\]$/)?.[1]);
        const citation = answer.citations.find(
          (citation) => citation.number === number,
        );
        if (number && citation) {
          const reference = sourceLink(part, citation.url);
          reference.setAttribute(
            "aria-label",
            `Source ${number}: ${citation.title}`,
          );
          node.append(reference);
        } else node.append(document.createTextNode(part));
      }
      card.append(node);
    }
    if (answer.citations.length)
      card.append(el("h2", "Sources"), citationList(answer.citations));
    const passages = el("details");
    passages.append(
      el("summary", `Retrieved passages (${answer.retrieved.length})`),
    );
    for (const chunk of answer.retrieved) {
      const detail = el("details", "", "passage");
      detail.append(
        el(
          "summary",
          `${chunk.title} · ${chunk.headingPath.join(" / ") || "Overview"}`,
        ),
        el("p", chunk.text),
        sourceLink("Original page", chunk.sourceUrl),
        el(
          "small",
          `Version ${chunk.version} · fusion score ${chunk.score.toFixed(4)}`,
        ),
      );
      passages.append(detail);
    }
    card.append(passages);
    root.replaceChildren(card);
    if (answer.subgraph.edges.length) {
      const graph = el("div", "", "panel");
      graph.append(el("h2", "Relationships used"));
      drawGraph(graph, answer.subgraph);
      root.append(graph);
    }
  }
  function drawGraph(root, graph) {
    const nodes = graph.nodes.slice(0, 20);
    if (!nodes.length) {
      root.append(
        el("p", "No supported relationships were found for this entity."),
      );
      return;
    }
    const ids = new Set(nodes.map((node) => node.id));
    const edges = graph.edges
      .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
      .slice(0, 30);
    const names = new Map(graph.nodes.map((node) => [node.id, node.name]));
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 900 600");
    svg.setAttribute("class", "knowledge-graph");
    svg.setAttribute("role", "img");
    svg.setAttribute(
      "aria-label",
      "Entity neighborhood. Relationships and sources are listed below.",
    );
    const positions = new Map(
      nodes.map((node, i) => [
        node.id,
        {
          x: 450 + 310 * Math.cos((2 * Math.PI * i) / nodes.length),
          y: 300 + 225 * Math.sin((2 * Math.PI * i) / nodes.length),
        },
      ]),
    );
    const evidence = el(
      "div",
      "Select a relationship to read its supporting text.",
      "graph-evidence",
    );
    const showEvidence = (edge) => {
      evidence.replaceChildren(
        el(
          "h3",
          `${names.get(edge.source)} · ${edgeLabel(edge)} · ${names.get(edge.target)}`,
        ),
      );
      for (const item of edge.evidence)
        evidence.append(
          sourceLink(`Source · version ${item.version}`, item.sourceUrl),
          el("blockquote", item.span),
        );
    };
    for (const edge of edges) {
      const from = positions.get(edge.source),
        to = positions.get(edge.target);
      const line = document.createElementNS(ns, "line");
      for (const [attribute, value] of Object.entries({
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
      }))
        line.setAttribute(attribute, String(value));
      line.setAttribute("tabindex", "0");
      line.setAttribute("role", "button");
      line.setAttribute(
        "aria-label",
        `${names.get(edge.source)} ${edgeLabel(edge)} ${names.get(edge.target)}`,
      );
      line.addEventListener("click", () => showEvidence(edge));
      line.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) {
          event.preventDefault();
          showEvidence(edge);
        }
      });
      svg.append(line);
    }
    for (const node of nodes) {
      const pos = positions.get(node.id);
      const circle = document.createElementNS(ns, "circle");
      for (const [attribute, value] of Object.entries({
        cx: pos.x,
        cy: pos.y,
        r: node.type === "Champion" ? 24 : 18,
      }))
        circle.setAttribute(attribute, String(value));
      circle.dataset.type = node.type;
      const label = document.createElementNS(ns, "text");
      label.setAttribute("x", String(pos.x));
      label.setAttribute("y", String(pos.y + 43));
      label.setAttribute("text-anchor", "middle");
      label.textContent =
        node.name.length > 27 ? `${node.name.slice(0, 24)}…` : node.name;
      const title = document.createElementNS(ns, "title");
      title.textContent = `${node.name} (${node.type})`;
      circle.append(title);
      svg.append(circle, label);
    }
    root.append(
      svg,
      el(
        "p",
        `${graph.nodes.length} entities · ${graph.edges.length} relationships${graph.truncated ? " · bounded result" : ""}. Diagram shows up to 20 entities and 30 relationships.`,
        "muted",
      ),
    );
    const list = el("div", "", "relationship-list");
    for (const edge of graph.edges) {
      const node = el(
        "button",
        `${graph.nodes.find((node) => node.id === edge.source)?.name ?? "Entity"} — ${edgeLabel(edge)} — ${graph.nodes.find((node) => node.id === edge.target)?.name ?? "Entity"}`,
      );
      node.type = "button";
      node.addEventListener("click", () => showEvidence(edge));
      list.append(node);
    }
    root.append(list, evidence);
  }
  async function status() {
    if (getUser()?.role !== "admin" || statusBusy) return;
    statusBusy = true;
    try {
      const data = await api("/rag/status");
      const root = $("#rag-status");
      root.replaceChildren(
        table(
          ["Chunks", "Pages", "Embedded", "Graph extracted"],
          data.indexes.map((index) => [
            index.profile,
            index.pages,
            `${index.embedded}/${index.chunks}`,
            `${index.extracted}/${index.chunks}`,
          ]),
          "No pages indexed yet.",
        ),
      );
      root.append(
        table(
          ["Work", "State", "Jobs"],
          data.jobs.map((job) => [job.kind, job.status, job.count]),
        ),
      );
      root.append(
        el(
          "p",
          `${data.graph.nodes} entities · ${data.graph.edges} relationships. Hosted API cost: $0 (local Ollama; electricity and hardware excluded).`,
        ),
      );
      if (data.usage.length)
        root.append(
          table(
            ["Operation", "Calls", "Input tokens", "Output tokens"],
            data.usage.map((usage) => [
              usage.operation,
              usage.calls,
              usage.inputTokens,
              usage.outputTokens,
            ]),
          ),
        );
      for (const failed of data.failures) {
        const item = el("div", "", "failure-row");
        const retry = el("button", "Retry");
        retry.type = "button";
        retry.addEventListener("click", async () => {
          retry.disabled = true;
          try {
            await api(`/rag/jobs/${failed.id}/retry`, {});
            await status();
          } catch (error) {
            notice(error.message);
            retry.disabled = false;
          }
        });
        item.append(el("p", `${failed.payload.kind}: ${failed.error}`), retry);
        root.append(item);
      }
    } finally {
      statusBusy = false;
    }
  }
  $("#ask-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    notice();
    const form = event.currentTarget,
      submit = form.querySelector("button[type=submit]"),
      fields = Object.fromEntries(new FormData(form));
    if (!fields.siteId) delete fields.siteId;
    submit.disabled = true;
    $("#answer-result").replaceChildren();
    const setStatus = (message) => {
      $("#answer-status").textContent = message;
    };
    try {
      const job = await api("/ask", fields);
      requestId = job.id;
      const answer = await waitForJob(job, setStatus);
      if (answer) {
        renderAnswer(answer);
        setStatus("Finished. Citations refer to the saved source versions.");
      }
    } catch (error) {
      setStatus("");
      notice(error.message);
    } finally {
      submit.disabled = false;
    }
  });
  $("#index-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      fields = Object.fromEntries(new FormData(form));
    try {
      const result = await api("/rag/index", {
        profile: fields.profile,
        limit: Number(fields.limit),
        graph: form.elements.graph.checked,
        ...(fields.siteId ? { siteId: fields.siteId } : {}),
      });
      notice(
        `${result.scheduled} pages queued for indexing. Workers will update the counts below.`,
        "success",
      );
      await status();
    } catch (error) {
      notice(error.message);
    }
  });
  $("#graph-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    notice();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const site = fields.siteId
      ? `&siteId=${encodeURIComponent(fields.siteId)}`
      : "";
    try {
      const matches = await api(
        `/graph/nodes?q=${encodeURIComponent(fields.q)}${site}`,
      );
      $("#graph-matches").replaceChildren();
      $("#graph-result").replaceChildren();
      if (!matches.length) {
        $("#graph-matches").append(
          el(
            "p",
            "No indexed entity matches. Try its original name, or check that extraction has finished.",
          ),
        );
        return;
      }
      for (const match of matches) {
        const button = el("button", `${entityLabel(match)} · ${match.type}`);
        button.type = "button";
        button.addEventListener("click", async () => {
          try {
            const graph = await api(
              `/graph/nodes/${match.id}/neighbors?depth=${fields.depth}${site}`,
            );
            const root = el("div", "", "panel");
            root.append(el("h2", match.name));
            drawGraph(root, graph);
            $("#graph-result").replaceChildren(root);
          } catch (error) {
            notice(error.message);
          }
        });
        $("#graph-matches").append(button);
      }
      $("#graph-matches button").click();
    } catch (error) {
      notice(error.message);
    }
  });
  setInterval(() => {
    if (getUser() && !$("#ask-view").hidden && !document.hidden)
      status().catch((error) => notice(error.message));
  }, 5000);
  return {
    load: status,
    setSources(sites) {
      for (const selector of ["#ask-form", "#index-form", "#graph-form"]) {
        const select = $(`${selector} select[name=siteId]`);
        const previous = select.value;
        select.replaceChildren(el("option", "All sources"));
        select.firstChild.value = "";
        for (const site of sites.filter(
          (site) => selector !== "#index-form" || site.enabled,
        )) {
          const option = el("option", site.name);
          option.value = site.id;
          select.append(option);
        }
        select.value = previous;
      }
    },
  };
}
