import { describe, it, expect } from "vitest";

import { normalizeUrl } from "./normalizeUrl.js";

describe("normalizeUrl", () => {
  it("removes fragments", () => {
    expect(normalizeUrl("https://example.com/a#section")).toBe(
      "https://example.com/a",
    );
  });
  it("removes relative links", () => {
    expect(normalizeUrl("/champions", "https://example.com")).toBe(
      "https://example.com/champions",
    );
  });
  it("preserves pagination", () => {
    expect(normalizeUrl("https://example.com/?page=2")).toBe(
      "https://example.com/?page=2",
    );
  });
  it("rejects unsupported protocols", () => {
    expect(() => normalizeUrl("file:///etc/passwd")).toThrow();
  });
  it("rejects embedded credentials", () => {
    expect(() => normalizeUrl("https://user:password@example.com")).toThrow();
  });
});
