import { expect, it, vi } from "vitest";
import { UrlPolicy } from "./UrlPolicy.js";

const { lookupMock } = vi.hoisted(() => ({ lookupMock: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));

it.each([
  "8.8.8.8",
  "172.67.172.72",
  "104.21.88.38",
  "[2606:4700:4700::1111]",
  "[::ffff:8.8.8.8]",
  "[::ffff:808:808]",
])("allows the public address %s", async (hostname) => {
  const url = new URL(`https://${hostname}/`);
  await expect(
    new UrlPolicy().assertAllowed(url.href, url.hostname),
  ).resolves.toBeUndefined();
});

it.each([
  "10.0.0.1",
  "172.16.0.1",
  "192.168.0.1",
  "169.254.169.254",
  "[fc00::1]",
  "[fe80::1]",
  "[::ffff:127.0.0.1]",
  "[::ffff:a00:1]",
])("still rejects the nonpublic address %s", async (hostname) => {
  const url = new URL(`https://${hostname}/`);
  await expect(
    new UrlPolicy().assertAllowed(url.href, url.hostname),
  ).rejects.toThrow("Private and reserved addresses");
});

it("allows public DNS answers and rejects a mixed public/private answer", async () => {
  const policy = new UrlPolicy();
  const hostname = "public.example";
  lookupMock.mockResolvedValue([
    { address: "172.67.172.72", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ]);
  await expect(
    policy.assertAllowed(`https://${hostname}/`, hostname),
  ).resolves.toBeUndefined();
  lookupMock.mockResolvedValue([
    { address: "172.67.172.72", family: 4 },
    { address: "127.0.0.1", family: 4 },
  ]);
  await expect(
    policy.assertAllowed(`https://${hostname}/`, hostname),
  ).rejects.toThrow("Private and reserved addresses");
});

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
