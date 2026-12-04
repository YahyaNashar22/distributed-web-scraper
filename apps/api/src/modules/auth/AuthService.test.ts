import { hash } from "argon2";
import request from "supertest";
import { Router } from "express";
import { beforeAll, expect, it } from "vitest";
import type { User } from "@scraper/application";
import { Application } from "../../core/Application.js";
import { AuthService } from "./AuthService.js";
import { createAuthRouter } from "./auth.routes.js";

let viewer: User;
let admin: User;
beforeAll(async () => {
  const passwordHash = await hash("a-long-test-password");
  viewer = {
    id: "viewer-id",
    email: "viewer@example.com",
    role: "viewer",
    passwordHash,
  };
  admin = {
    id: "admin-id",
    email: "admin@example.com",
    role: "admin",
    passwordHash,
  };
});

function app() {
  const users = {
    findByEmail: async (email: string) =>
      [viewer, admin].find((user) => user.email === email) ?? null,
    findById: async (id: string) =>
      [viewer, admin].find((user) => user.id === id) ?? null,
  };
  const auth = new AuthService(
    users,
    "test-secret-that-is-at-least-32-characters",
  );
  const protectedRouter = Router();
  protectedRouter.use(auth.require());
  protectedRouter.get("/documents", (_req, res) => res.json([]));
  protectedRouter.post("/crawls", auth.require("admin"), (_req, res) =>
    res.sendStatus(202),
  );
  return new Application({
    healthRouter: Router().get("/", (_req, res) => res.json({ status: "ok" })),
    authRouter: createAuthRouter(auth, false),
    protectedRouter,
  }).getInstance();
}

it("keeps health public and requires authentication for data", async () => {
  await request(app()).get("/health").expect(200);
  await request(app()).get("/documents").expect(401);
  await request(app())
    .get("/documents")
    .set("Authorization", "Bearer invalid")
    .expect(401);
});

it("allows viewer reads, rejects viewer writes, and accepts admin writes", async () => {
  const api = app();
  const viewerLogin = await request(api)
    .post("/auth/login")
    .send({ email: viewer.email, password: "a-long-test-password" })
    .expect(200);
  await request(api)
    .get("/documents")
    .set("Authorization", `Bearer ${viewerLogin.body.token}`)
    .expect(200);
  await request(api)
    .post("/crawls")
    .set("Authorization", `Bearer ${viewerLogin.body.token}`)
    .expect(403);
  const agent = request.agent(api);
  const login = await agent
    .post("/auth/login")
    .send({ email: admin.email, password: "a-long-test-password" })
    .expect(200);
  expect(login.headers["set-cookie"]?.[0]).toContain("HttpOnly");
  await agent.post("/crawls").expect(202);
  await agent.post("/auth/logout").expect(204);
  await agent.get("/documents").expect(401);
});

it("returns a generic failure for incorrect credentials and validates input", async () => {
  await request(app())
    .post("/auth/login")
    .send({ email: viewer.email, password: "wrong" })
    .expect(401, { error: "Invalid email or password" });
  await request(app()).post("/auth/login").send({ email: "bad" }).expect(400);
});
