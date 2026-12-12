import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CheerioPageParser } from "./CheerioPageParser.js";
it("keeps adjacent selector values readable instead of joining role names", () => {
  const parsed = new CheerioPageParser("main", { role: ".roles" }).parse(
    '<title>Darius</title><main><h1>Darius</h1><div class="roles"><span>Peleador</span><span>Tanque</span></div><p>A champion.</p></main>',
    "https://example.com/darius",
  );
  expect(parsed.extractedFields.role).toBe("Peleador Tanque");
});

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

it("preserves definition-list statistics as term/value tables without duplicate blocks", () => {
  const html = readFileSync(
    new URL("./fixtures/definitions.html", import.meta.url),
    "utf8",
  );
  const document = new CheerioPageParser("main").parse(
    html,
    "https://example.com/items/boots",
  );
  expect(document.blocks).toHaveLength(4);
  expect(document.blocks[2]).toEqual({
    type: "table",
    headers: ["Term", "Value"],
    rows: [
      ["Move speed", "+25"],
      ["Cost", "300"],
    ],
  });
  expect(document.blocks[3]).toEqual({
    type: "table",
    headers: ["Term", "Value"],
    rows: [["Available modes", "Summoner's Rift; ARAM"]],
  });
});
