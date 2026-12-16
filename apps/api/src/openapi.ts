const uuid = { type: "string", format: "uuid" };
const json = (schema: object) => ({ "application/json": { schema } });
const body = (schema: object) => ({ required: true, content: json(schema) });
const response = {
  "200": { description: "Success" },
  "400": { description: "Invalid input" },
  "401": { description: "Authentication required" },
  "403": { description: "Admin required" },
  "404": { description: "Not found" },
};
const pathId = [{ name: "id", in: "path", required: true, schema: uuid }];
const pagination = [
  {
    name: "limit",
    in: "query",
    schema: { type: "integer", default: 20, minimum: 1, maximum: 100 },
  },
  { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
];
const siteFilter = { name: "siteId", in: "query", schema: uuid };

export const openapi = {
  openapi: "3.0.3",
  info: {
    title: "League Archive: crawling, RAG and GraphRAG",
    version: "2.0.0",
  },
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      cookieAuth: { type: "apiKey", in: "cookie", name: "session" },
    },
  },
  paths: {
    "/sites/review": {
      post: {
        summary:
          "Admin: inspect a URL's address and robots rules without fetching page content",
        requestBody: body({
          type: "object",
          required: ["url"],
          properties: {
            url: { type: "string", format: "uri" },
            requestsPerSecond: { type: "number", default: 0.5 },
          },
        }),
        responses: response,
      },
    },
    "/sites/{id}/review": {
      post: {
        summary: "Admin: inspect robots rules and scope for a saved source",
        parameters: pathId,
        requestBody: body({
          type: "object",
          properties: { url: { type: "string", format: "uri" } },
        }),
        responses: response,
      },
    },
    "/conversations": {
      get: {
        summary: "List the signed-in user's saved chats",
        responses: response,
      },
    },
    "/conversations/{id}": {
      get: {
        summary: "Read an owned chat, including pending or completed turns",
        parameters: pathId,
        responses: response,
      },
    },
    "/ask": {
      post: {
        summary: "Queue a cited answer; model work runs on workers",
        requestBody: body({
          type: "object",
          required: ["question"],
          properties: {
            question: { type: "string", minLength: 2, maxLength: 600 },
            mode: { type: "string", enum: ["rag", "graph"], default: "rag" },
            profile: {
              type: "string",
              enum: ["compact", "balanced"],
              default: "balanced",
            },
            siteId: uuid,
            conversationId: uuid,
            remember: {
              type: "boolean",
              default: false,
              description: "Save this turn in an owned conversation",
            },
            language: { type: "string", enum: ["en", "es", "auto"] },
          },
        }),
        responses: {
          ...response,
          "202": {
            description:
              "Queued job with statusUrl; poll until completed or failed",
          },
        },
      },
    },
    "/search/hybrid": {
      get: {
        summary: "Queue hybrid keyword/vector retrieval",
        parameters: [
          {
            name: "q",
            in: "query",
            required: true,
            schema: { type: "string", maxLength: 600 },
          },
          siteFilter,
          {
            name: "profile",
            in: "query",
            schema: { type: "string", enum: ["compact", "balanced"] },
          },
        ],
        responses: {
          ...response,
          "202": { description: "Queued retrieval job; poll its statusUrl" },
        },
      },
    },
    "/rag/jobs/{id}": {
      get: {
        summary: "Own job status/result; admins can inspect all jobs",
        parameters: pathId,
        responses: response,
      },
    },
    "/rag/jobs/{id}/retry": {
      post: {
        summary: "Admin: retry a failed AI job through the outbox",
        parameters: pathId,
        responses: {
          ...response,
          "202": { description: "Retry queued" },
          "409": { description: "Job is not failed" },
        },
      },
    },
    "/rag/coverage": {
      get: {
        summary: "Saved, indexed and search-ready page counts per source",
        parameters: [
          {
            name: "profile",
            in: "query",
            schema: {
              type: "string",
              enum: ["compact", "balanced"],
              default: "balanced",
            },
          },
        ],
        responses: response,
      },
    },
    "/rag/status": {
      get: {
        summary: "Admin: indexing, graph, model tokens, cost and failed jobs",
        responses: response,
      },
    },
    "/rag/index": {
      post: {
        summary: "Admin: queue saved pages for indexing",
        requestBody: body({
          type: "object",
          properties: {
            siteId: uuid,
            pageIds: { type: "array", maxItems: 2000, items: uuid },
            limit: { type: "integer", minimum: 1, maximum: 2000, default: 50 },
            profile: {
              type: "string",
              enum: ["compact", "balanced"],
              default: "balanced",
            },
            graph: { type: "boolean", default: true },
            missingOnly: { type: "boolean", default: false },
          },
        }),
        responses: {
          ...response,
          "202": { description: "Number of page-index jobs scheduled" },
        },
      },
    },
    "/rag/grade": {
      post: {
        summary: "Admin: queue an evaluation judgment against checked evidence",
        requestBody: body({
          type: "object",
          required: [
            "question",
            "expectedAnswer",
            "expectedUnanswerable",
            "evidence",
            "answer",
            "refused",
          ],
          properties: {
            question: { type: "string", maxLength: 600 },
            expectedAnswer: { type: "string", maxLength: 3000 },
            expectedUnanswerable: { type: "boolean" },
            evidence: {
              type: "array",
              maxItems: 12,
              items: {
                type: "object",
                required: ["url", "quote"],
                properties: {
                  url: { type: "string", format: "uri" },
                  quote: { type: "string", maxLength: 1500 },
                },
              },
            },
            answer: { type: "string", maxLength: 10000 },
            refused: { type: "boolean" },
          },
        }),
        responses: {
          ...response,
          "202": { description: "Queued judgment; poll its statusUrl" },
        },
      },
    },
    "/graph/nodes": {
      get: {
        summary: "Search current, supported graph entities",
        parameters: [
          { name: "q", in: "query", schema: { type: "string" } },
          siteFilter,
        ],
        responses: response,
      },
    },
    "/graph/nodes/{id}/neighbors": {
      get: {
        summary:
          "Evidence-backed neighborhood with bounded recursive traversal",
        parameters: [
          ...pathId,
          {
            name: "depth",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 3, default: 2 },
          },
          siteFilter,
        ],
        responses: response,
      },
    },
    "/graph/merges": {
      get: {
        summary: "Admin: observed alias merges with source evidence for review",
        responses: response,
      },
    },
    "/health": {
      get: {
        summary: "Dependency health, queue counts and active workers",
        security: [],
        responses: {
          "200": { description: "Healthy" },
          "503": { description: "Unavailable" },
        },
      },
    },
    "/auth/login": {
      post: {
        summary: "Login; returns a JWT and sets an HttpOnly session cookie",
        security: [],
        requestBody: body({
          type: "object",
          required: ["email", "password"],
          properties: {
            email: { type: "string", format: "email" },
            password: { type: "string" },
          },
        }),
        responses: response,
      },
    },
    "/auth/me": { get: { summary: "Current user", responses: response } },
    "/auth/logout": {
      post: {
        summary: "Clear the browser session (tokens expire after one hour)",
        responses: { "204": { description: "Logged out" } },
      },
    },
    "/sites": {
      get: { summary: "Configured sources", responses: response },
      post: {
        summary: "Admin: add a site after reviewing its terms",
        requestBody: body({
          type: "object",
          required: ["name", "seedUrl", "fetchStrategy", "termsReviewed"],
          properties: {
            name: { type: "string" },
            seedUrl: { type: "string", format: "uri" },
            fetchStrategy: { type: "string", enum: ["http", "browser"] },
            requestsPerSecond: { type: "number", default: 1 },
            contentSelector: { type: "string" },
            fieldSelectors: {
              type: "object",
              additionalProperties: { type: "string" },
            },
            linkPattern: { type: "string", nullable: true },
            readySelector: { type: "string", default: "h1" },
            resourceHosts: {
              type: "array",
              items: { type: "string" },
              description:
                "Explicitly approved script/API hosts for browser rendering",
            },
            termsReviewed: { type: "boolean", enum: [true] },
          },
        }),
        responses: {
          ...response,
          "201": { description: "Created" },
          "409": { description: "Hostname already exists" },
        },
      },
    },
    "/crawls": {
      get: {
        summary: "Recent crawls and progress",
        parameters: pagination,
        responses: response,
      },
      post: {
        summary: "Admin: start a full or incremental crawl",
        requestBody: body({
          type: "object",
          required: ["siteId"],
          properties: {
            siteId: uuid,
            mode: {
              type: "string",
              enum: ["full", "incremental"],
              default: "full",
            },
            maxPages: {
              type: "integer",
              minimum: 1,
              maximum: 10000,
              default: 100,
            },
            maxDepth: { type: "integer", minimum: 0, maximum: 50, default: 5 },
          },
        }),
        responses: {
          ...response,
          "202": { description: "Durably accepted" },
          "409": { description: "Site already has an active crawl" },
        },
      },
    },
    "/crawls/{id}": {
      get: {
        summary: "Crawl progress and latest errors",
        parameters: pathId,
        responses: response,
      },
    },
    "/documents": {
      get: {
        summary: "Latest documents; IDs identify pages",
        parameters: [...pagination, siteFilter],
        responses: response,
      },
    },
    "/documents/{id}": {
      get: {
        summary: "Structured document with fields and links",
        parameters: [
          ...pathId,
          {
            name: "version",
            in: "query",
            schema: { type: "integer", minimum: 1 },
          },
        ],
        responses: response,
      },
    },
    "/documents/{id}/versions": {
      get: {
        summary: "Retained version history",
        parameters: pathId,
        responses: response,
      },
    },
    "/pages/{id}/raw": {
      get: {
        summary: "Latest raw fetch, status, headers and timing",
        parameters: pathId,
        responses: response,
      },
    },
    "/search": {
      get: {
        summary: "PostgreSQL full-text search; snippets use ⟦ and ⟧ markers",
        parameters: [
          ...pagination,
          siteFilter,
          {
            name: "q",
            in: "query",
            required: true,
            schema: { type: "string", maxLength: 200 },
          },
        ],
        responses: response,
      },
    },
    "/dlq": {
      get: {
        summary: "Admin: open dead letters",
        parameters: pagination,
        responses: response,
      },
    },
    "/dlq/{id}/retry": {
      post: {
        summary: "Admin: retry a dead letter through the outbox",
        parameters: pathId,
        responses: {
          ...response,
          "202": { description: "Retry accepted" },
          "409": { description: "A newer crawl is active" },
        },
      },
    },
  },
};
