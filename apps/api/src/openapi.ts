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
  info: { title: "League of Legends distributed scraper", version: "1.0.0" },
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      cookieAuth: { type: "apiKey", in: "cookie", name: "session" },
    },
  },
  paths: {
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
