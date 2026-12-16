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
  let conversationId;
  let chatOwner;
  let chatLoaded = false;
  let selection = 0;
  let coverage = [];
  let coverageRequest = 0;
  function showScope() {
    const form = $("#ask-form");
    const siteId = form.elements.siteId.value;
    const rows = coverage.filter((site) => !siteId || site.id === siteId);
    const total = (key) => rows.reduce((sum, site) => sum + site[key], 0);
    const scope = siteId
      ? `Only ${form.elements.siteId.selectedOptions[0].textContent}. Other websites are excluded.`
      : "Searching all indexed sources.";
    $("#chat-scope").textContent =
      `${scope} ${total("ready")} of ${total("saved")} saved pages ready for ${form.elements.profile.value} search. Crawled pages must be indexed before chat can use them.`;
    $("#search-all-sources").hidden = !siteId;
  }
  async function loadCoverage() {
    const current = ++coverageRequest;
    const profile = $("#ask-form").elements.profile.value;
    const rows = await api(`/rag/coverage?profile=${profile}`);
    if (current !== coverageRequest) return;
    coverage = rows;
    showScope();
  }
  const stages = {
    queued: "Waiting for a worker",
    preparing: "Preparing the models",
    rewriting: "Understanding your question and recent context",
    "embedding-query": "Preparing the search",
    retrieving: "Finding relevant source passages",
    traversing: "Following graph relationships",
    answering: "Writing an answer from the evidence",
    "checking-citations": "Checking citations",
  };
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
      if (state.status === "completed") return state.result;
      if (state.status === "failed")
        throw new Error(`The worker could not finish: ${state.error}`);
      onStatus(
        `${stages[state.stage] ?? "Processing your question"} · ${Math.floor((Date.now() - started) / 1000)}s`,
      );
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
  function renderAnswer(answer, root, siteId) {
    const card = el(
      "article",
      "",
      `panel answer-card${answer.refused ? " answer-refused" : ""}`,
    );
    card.append(
      el("p", answer.refused ? "NO VERIFIED ANSWER" : "ANSWER", "eyebrow"),
    );
    if (siteId) {
      const site = coverage.find((site) => site.id === siteId);
      card.append(
        el(
          "p",
          `Source filter: ${site?.name ?? "one website"}. Other sources were excluded.`,
          "muted",
        ),
      );
    }
    if (answer.refused)
      card.append(
        el(
          "p",
          "The indexed passages did not support an answer. Check the source filter and page coverage below; adding a website does not index it automatically.",
          "muted",
        ),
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
    if (answer.citations.length) {
      const sources = el("details", "", "answer-sources");
      sources.append(
        el("summary", `Sources (${answer.citations.length})`),
        citationList(answer.citations),
      );
      card.append(sources);
    }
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
      const graph = el("details", "", "panel answer-graph");
      graph.append(el("summary", "Relationships used"));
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
  function setBusy(busy) {
    $("#ask-form button[type=submit]").disabled = busy;
    $("#answer-status").classList.toggle("chat-busy", busy);
    $("#ask-form").setAttribute("aria-busy", String(busy));
  }
  function userMessage(question) {
    const bubble = el("article", "", "chat-question");
    bubble.append(el("strong", "You"), el("p", question));
    $("#answer-result").append(bubble);
    $("#chat-empty").hidden = true;
  }
  async function conversationList() {
    const list = await api("/conversations");
    const root = $("#conversation-list");
    root.replaceChildren();
    for (const conversation of list) {
      const button = el("button", "", "conversation-button");
      button.append(
        el("span", conversation.title),
        el(
          "small",
          new Date(conversation.updatedAt).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }),
        ),
      );
      button.type = "button";
      button.title = conversation.title;
      button.setAttribute(
        "aria-current",
        String(conversation.id === conversationId),
      );
      button.addEventListener("click", () =>
        openConversation(conversation.id).catch((error) =>
          notice(error.message),
        ),
      );
      root.append(button);
    }
    if (!list.length)
      root.append(el("p", "Your first chat will appear here.", "muted"));
    return list;
  }
  async function watch(job, target) {
    requestId = job.id;
    setBusy(true);
    $("#answer-status").textContent = "Waiting for a worker…";
    try {
      const answer = await waitForJob(job, (message) => {
        $("#answer-status").textContent = message;
      });
      if (answer && requestId === job.id) {
        renderAnswer(answer, target, job.siteId);
        $("#answer-status").textContent =
          "Answer saved. Ask a follow-up or open its sources.";
        await conversationList();
      }
    } catch (error) {
      if (requestId === job.id) {
        target.append(el("p", error.message, "chat-error"));
        $("#answer-status").textContent =
          "Your message is saved. Reopen this chat to check its status, or try another question.";
      }
    } finally {
      if (requestId === job.id) setBusy(false);
    }
  }
  async function openConversation(id) {
    const current = ++selection;
    requestId = undefined;
    const conversation = await api(`/conversations/${id}`);
    if (current !== selection) return;
    conversationId = id;
    $("#chat-title").textContent = conversation.title;
    $("#answer-result").replaceChildren();
    $("#answer-status").textContent = "";
    setBusy(false);
    let pending;
    for (const turn of conversation.turns) {
      userMessage(turn.question);
      const reply = el("div", "", "chat-reply");
      $("#answer-result").append(reply);
      if (turn.status === "completed")
        renderAnswer(turn.result, reply, turn.siteId);
      else if (turn.status === "failed")
        reply.append(el("p", turn.error, "chat-error"));
      else pending = { turn, reply };
    }
    const last = conversation.turns.at(-1);
    if (last) {
      const form = $("#ask-form");
      form.elements.mode.value = last.mode;
      form.elements.profile.value = last.profile;
      form.elements.siteId.value = last.siteId ?? "";
      form.elements.language.value = last.language ?? "en";
    }
    await loadCoverage();
    await conversationList();
    if (pending)
      void watch(
        {
          id: pending.turn.id,
          statusUrl: `/rag/jobs/${pending.turn.id}`,
          siteId: pending.turn.siteId,
        },
        pending.reply,
      );
  }
  $("#new-chat").addEventListener("click", () => {
    selection++;
    requestId = undefined;
    conversationId = undefined;
    $("#answer-result").replaceChildren();
    $("#answer-status").textContent = "";
    $("#chat-title").textContent = "Start a conversation";
    $("#chat-empty").hidden = false;
    setBusy(false);
    $("#question").value = "";
    $("#ask-form").elements.siteId.value = "";
    showScope();
    $("#question").focus();
    conversationList().catch((error) => notice(error.message));
  });
  $("#ask-form").elements.siteId.addEventListener("change", showScope);
  $("#ask-form").elements.profile.addEventListener("change", () =>
    loadCoverage().catch((error) => notice(error.message)),
  );
  $("#search-all-sources").addEventListener("click", () => {
    $("#ask-form").elements.siteId.value = "";
    showScope();
    $("#question").focus();
  });
  document.querySelectorAll("[data-question]").forEach((button) =>
    button.addEventListener("click", () => {
      $("#question").value = button.dataset.question;
      $("#question").focus();
    }),
  );
  $("#question").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!$("#ask-form button[type=submit]").disabled)
        $("#ask-form").requestSubmit();
    }
  });
  $("#ask-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    notice();
    const form = event.currentTarget,
      fields = Object.fromEntries(new FormData(form));
    if (!fields.siteId) delete fields.siteId;
    setBusy(true);
    try {
      const isNew = !conversationId;
      const job = await api("/ask", {
        ...fields,
        remember: true,
        ...(conversationId ? { conversationId } : {}),
      });
      conversationId = job.conversationId;
      if (isNew) $("#chat-title").textContent = fields.question.slice(0, 80);
      userMessage(fields.question);
      $("#question").value = "";
      const target = el("div", "", "chat-reply");
      $("#answer-result").append(target);
      await conversationList();
      await watch({ ...job, siteId: fields.siteId }, target);
    } catch (error) {
      notice(error.message);
      setBusy(false);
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
        missingOnly: form.elements.missingOnly.checked,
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
    if (getUser() && !$("#ask-view").hidden && !document.hidden) {
      status().catch((error) => notice(error.message));
      loadCoverage().catch((error) => notice(error.message));
    }
  }, 5000);
  return {
    async load() {
      if (chatOwner !== getUser()?.id) {
        requestId = undefined;
        conversationId = undefined;
        chatLoaded = false;
        chatOwner = getUser()?.id;
        $("#answer-result").replaceChildren();
        $("#answer-status").textContent = "";
        $("#chat-empty").hidden = false;
        setBusy(false);
      }
      if (!chatLoaded) {
        chatLoaded = true;
        try {
          const list = await conversationList();
          if (list.length) await openConversation(list[0].id);
        } catch (error) {
          chatLoaded = false;
          throw error;
        }
      }
      await status();
      await loadCoverage();
    },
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
      showScope();
    },
  };
}
