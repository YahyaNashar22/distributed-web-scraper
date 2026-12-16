import { expect, it } from "vitest";
import {
  reciprocalRankFusion,
  groundAnswer,
  REFUSAL,
  fuseQueries,
} from "./retrieval.js";
import { validateExtraction, entityKey } from "./ontology.js";
import type { StoredChunk } from "./types.js";

const chunk = (id: string): StoredChunk => ({
  id,
  pageId: "page",
  versionId: "version",
  version: 2,
  sourceUrl: "https://example.com/item",
  siteId: "site",
  profile: "balanced",
  title: "Long Sword",
  text: "Long Sword costs 350 gold.",
  headingPath: [],
  contentHash: id,
  extractedFields: {},
});
it("fuses ranks rather than incompatible raw scores", () => {
  const result = reciprocalRankFusion(
    [chunk("a"), chunk("b")],
    [
      { ...chunk("b"), distance: 0.2 },
      { ...chunk("c"), distance: 0.1 },
    ],
  );
  expect(result.map((x) => x.id)).toEqual(["b", "a", "c"]);
  expect(result[0]!.score).toBeCloseTo(1 / 62 + 1 / 61);
});
it("removes unobserved chunk citations and unsupported quotes, refusing an uncited answer", () => {
  const graph = { nodes: [], edges: [], truncated: false };
  const retrieved = [{ ...chunk("a"), score: 1 }];
  const result = groundAnswer(
    {
      claims: [
        {
          text: "It costs 350 gold.",
          citations: [
            { chunkId: "a", quote: "costs 350 gold" },
            { chunkId: "invented", quote: "costs 350 gold" },
          ],
        },
      ],
    },
    retrieved,
    graph,
  );
  expect(result.citations).toHaveLength(1);
  expect(result.citations[0]!.version).toBe(2);
  expect(
    groundAnswer(
      {
        claims: [
          {
            text: "It costs 1 gold.",
            citations: [{ chunkId: "a", quote: "costs 1 gold" }],
          },
        ],
      },
      retrieved,
      graph,
    ).answer,
  ).toBe(REFUSAL);
});
it.each([
  ["It costs 300 gold.", "Recipe: Boots + 600 = 900."],
  [
    "The combine cost increased from 600 to 1300.",
    "Combine cost increased 700 from 600.",
  ],
  [
    "In V14.15, slow resistance became 25%.",
    "V14.1: Slow resist increased to 40% from 25%.",
  ],
  ["It grants -10 damage.", "It grants +10 damage."],
])(
  "drops a claim with numerical values absent from its real quote: %s",
  (text, quote) => {
    const result = groundAnswer(
      { claims: [{ text, citations: [{ chunkId: "a", quote }] }] },
      [{ ...chunk("a"), text: quote, score: 1 }],
      { nodes: [], edges: [], truncated: false },
    );
    expect(result.answer).toBe(REFUSAL);
    expect(result.citations).toEqual([]);
  },
);
it("keeps quoted amounts, percentages and combined evidence without orphaning citations", () => {
  const text = "It costs 1000 gold and grants +4% movement speed.";
  const result = groundAnswer(
    {
      claims: [
        {
          text: "It costs 1,000 gold and grants 4% movement speed.",
          citations: [
            { chunkId: "a", quote: "costs 1000 gold" },
            { chunkId: "a", quote: "grants +4% movement speed" },
          ],
        },
      ],
    },
    [{ ...chunk("a"), text, score: 1 }],
    { nodes: [], edges: [], truncated: false },
  );
  expect(result.refused).toBe(false);
  expect(result.citations).toHaveLength(2);
});
it("rejects unknown relations, incompatible endpoints and invented evidence", () => {
  const nodes = [
    {
      type: "Champion",
      name: "Renekton",
      scope: "",
      span: "Renekton is from Shurima.",
    },
    {
      type: "Region",
      name: "Shurima",
      scope: "",
      span: "Renekton is from Shurima.",
    },
  ];
  const edge = {
    type: "FROM_REGION",
    source: 0,
    target: 1,
    properties: {},
    span: "Renekton is from Shurima.",
  };
  expect(
    validateExtraction({ nodes, edges: [edge] }, edge.span).edges,
  ).toHaveLength(1);
  expect(() =>
    validateExtraction(
      { nodes, edges: [{ ...edge, type: "INVENTED" }] },
      edge.span,
    ),
  ).toThrow();
  expect(() =>
    validateExtraction(
      { nodes, edges: [{ ...edge, type: "GRANTS_STAT" }] },
      edge.span,
    ),
  ).toThrow("endpoints");
  expect(() =>
    validateExtraction(
      { nodes, edges: [{ ...edge, span: "He lives in Demacia." }] },
      edge.span,
    ),
  ).toThrow("span");
});
it("resolves reviewed bilingual roles and keeps item variants distinct", () => {
  const node = {
    type: "Role" as const,
    name: "Tanque",
    scope: "",
    span: "Tanque",
  };
  expect(entityKey(node)).toBe(entityKey({ ...node, name: "Tank" }));
  expect(
    entityKey({ ...node, type: "Item", name: "Sword", scope: "id 1001" }),
  ).not.toBe(
    entityKey({ ...node, type: "Item", name: "Sword", scope: "id 221001" }),
  );
});
it("does not accept a negative statistic when the quoted source says positive", () => {
  const nodes = [
    {
      type: "Item",
      name: "Sword",
      scope: "",
      span: "Sword grants +10 damage.",
    },
    {
      type: "Stat",
      name: "damage",
      scope: "",
      span: "Sword grants +10 damage.",
    },
  ];
  expect(() =>
    validateExtraction(
      {
        nodes,
        edges: [
          {
            type: "GRANTS_STAT",
            source: 0,
            target: 1,
            properties: { value: "-10" },
            span: "Sword grants +10 damage.",
          },
        ],
      },
      "Sword grants +10 damage.",
    ),
  ).toThrow("Unsupported edge property");
});
it("accepts a short numeric quote and expands it into readable source context", () => {
  const result = groundAnswer(
    {
      claims: [
        {
          text: "It costs 350 gold.",
          citations: [{ chunkId: "a", quote: "350" }],
        },
      ],
    },
    [{ ...chunk("a"), score: 1 }],
    { nodes: [], edges: [], truncated: false },
  );
  expect(result.refused).toBe(false);
  expect(result.citations[0]!.snippet).toBe("Long Sword costs 350 gold.");
});

it("keeps comparison subjects represented rather than filling the result with one page", () => {
  const first = Array.from({ length: 8 }, (_, i) => ({
    ...chunk(`a${i}`),
    score: 1,
    pageId: "a",
  }));
  const second = { ...chunk("b"), score: 1, pageId: "b" };
  const result = fuseQueries([first, [second]]);
  expect(result.filter((item) => item.pageId === "a")).toHaveLength(3);
  expect(result.some((item) => item.pageId === "b")).toBe(true);
});
