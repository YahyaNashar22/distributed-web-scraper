import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CheerioPageParser } from "./CheerioPageParser.js";

it("cleans saved HTML while preserving ordered blocks, tables, fields and links", () => {
  const html = readFileSync(
    new URL("./fixtures/champion.html", import.meta.url),
    "utf8",
  );
  const document = new CheerioPageParser("main", { role: ".role" }).parse(
    html,
    "https://example.com/champions/aatrox",
  );
  expect(document.title).toBe("Aatrox");
  expect(document.blocks).toHaveLength(6);
  expect(document.blocks[4]).toEqual({
    type: "table",
    headers: ["Stat", "Value"],
    rows: [["Range", "175"]],
  });
  expect(document.extractedFields).toEqual({ role: "Fighter" });
  expect(document.links).toContainEqual({
    url: "https://example.com/items/cleaver",
    text: "Black Cleaver",
  });
  expect(JSON.stringify(document.blocks)).not.toMatch(
    /tracking|Buy now|Copyright/,
  );
});

it("rejects an empty cleaned document", () => {
  expect(() =>
    new CheerioPageParser().parse(
      "<title>Empty</title><script>bad()</script>",
      "https://example.com",
    ),
  ).toThrow();
});
