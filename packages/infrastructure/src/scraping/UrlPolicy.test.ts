import { expect, it } from "vitest";
import { UrlPolicy } from "./UrlPolicy.js";

it("rejects private addresses, credentials and cross-domain URLs", async () => {
  const policy = new UrlPolicy();
  await expect(
    policy.assertAllowed("http://127.0.0.1/", "127.0.0.1"),
  ).rejects.toThrow();
  await expect(
    policy.assertAllowed("http://[::1]/", "[::1]"),
  ).rejects.toThrow();
  await expect(
    policy.assertAllowed("https://user:pass@example.com", "example.com"),
  ).rejects.toThrow();
  await expect(
    policy.assertAllowed("https://other.example/", "example.com"),
  ).rejects.toThrow();
  await expect(
    new UrlPolicy(["fixture"]).assertAllowed("http://fixture:8080/", "fixture"),
  ).resolves.toBeUndefined();
});
