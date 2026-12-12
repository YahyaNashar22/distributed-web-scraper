import { z } from "zod";
import { InvalidModelOutput } from "../errors/InvalidModelOutput.js";

export const nodeTypes = [
  "Champion",
  "Ability",
  "Item",
  "Stat",
  "Role",
  "Region",
  "Mechanic",
] as const;
export const endpoints = {
  HAS_ABILITY: [["Champion", "Ability"]],
  HAS_ROLE: [["Champion", "Role"]],
  BUILDS_FROM: [["Item", "Item"]],
  GRANTS_STAT: [["Item", "Stat"]],
  HAS_EFFECT: [
    ["Item", "Mechanic"],
    ["Ability", "Mechanic"],
  ],
  FROM_REGION: [["Champion", "Region"]],
  RELATED_TO: [["Champion", "Champion"]],
} as const;
const nodeSchema = z
  .object({
    type: z.enum(nodeTypes),
    name: z.string().trim().min(1).max(120),
    scope: z.string().max(120),
    span: z.string().min(1).max(1500),
  })
  .strict();
const edgeSchema = z
  .object({
    type: z.enum(
      Object.keys(endpoints) as [
        keyof typeof endpoints,
        ...(keyof typeof endpoints)[],
      ],
    ),
    source: z.number().int().nonnegative(),
    target: z.number().int().nonnegative(),
    properties: z
      .object({
        slot: z.string().optional(),
        quantity: z.string().optional(),
        value: z.string().optional(),
        relationship: z.string().optional(),
      })
      .strict(),
    span: z.string().min(1).max(1500),
  })
  .strict();
export const graphExtractionSchema = z
  .object({
    nodes: z.array(nodeSchema).max(24),
    edges: z.array(edgeSchema).max(32),
  })
  .strict();
export type GraphExtraction = z.infer<typeof graphExtractionSchema>;
export const extractionJsonSchema = z.toJSONSchema(
  graphExtractionSchema,
) as Record<string, unknown>;

export const normalizeName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
const vocabulary: Record<string, string> = {
  peleador: "fighter",
  luchador: "fighter",
  tanque: "tank",
  mago: "mage",
  asesino: "assassin",
  tirador: "marksman",
  soporte: "support",
  apoyo: "support",
  vida: "health",
  salud: "health",
  "dano de ataque": "attack damage",
  "poder de habilidad": "ability power",
  armadura: "armor",
  "resistencia magica": "magic resistance",
  "velocidad de ataque": "attack speed",
  "velocidad de movimiento": "movement speed",
  "aceleracion de habilidad": "ability haste",
};
export function entityKey(node: GraphExtraction["nodes"][number]): string {
  const name = normalizeName(node.name);
  const normalized = ["Role", "Stat"].includes(node.type)
    ? (vocabulary[name] ?? name)
    : name;
  const scope = ["Item", "Ability"].includes(node.type)
    ? normalizeName(node.scope || "unknown")
    : "";
  return `${node.type.toLowerCase()}:${scope ? `${scope}:` : ""}${normalized}`;
}
const whitespace = (text: string) => text.replace(/\s+/g, " ").trim();
export function validateExtraction(
  value: unknown,
  text: string,
): GraphExtraction {
  const parsed = graphExtractionSchema.safeParse(value);
  if (!parsed.success)
    throw new InvalidModelOutput(
      `Invalid graph JSON: ${parsed.error.message.slice(0, 1200)}`,
    );
  const result = parsed.data;
  const normalizedText = whitespace(text);
  for (const node of result.nodes) {
    if (
      !normalizeName(node.name) ||
      !normalizedText.includes(whitespace(node.span)) ||
      !normalizeName(node.span).includes(normalizeName(node.name))
    )
      throw new InvalidModelOutput(`Unsupported node mention: ${node.name}`);
    if (
      node.type === "Ability" &&
      (!normalizeName(node.scope) ||
        !normalizeName(text).includes(normalizeName(node.scope)))
    )
      throw new InvalidModelOutput(
        "An ability requires an explicitly mentioned owner",
      );
  }
  for (const edge of result.edges) {
    const from = result.nodes[edge.source],
      to = result.nodes[edge.target];
    if (
      !from ||
      !to ||
      !endpoints[edge.type].some(([a, b]) => a === from.type && b === to.type)
    )
      throw new InvalidModelOutput(`Invalid endpoints for ${edge.type}`);
    if (!normalizedText.includes(whitespace(edge.span)))
      throw new InvalidModelOutput(`Unsupported ${edge.type} span`);
    const allowed: readonly string[] = {
      HAS_ABILITY: ["slot"],
      HAS_ROLE: [],
      BUILDS_FROM: ["quantity"],
      GRANTS_STAT: ["value"],
      HAS_EFFECT: [],
      FROM_REGION: [],
      RELATED_TO: ["relationship"],
    }[edge.type];
    if (Object.keys(edge.properties).some((key) => !allowed.includes(key)))
      throw new InvalidModelOutput(`Invalid properties for ${edge.type}`);
    for (const value of Object.values(edge.properties))
      if (value && !whitespace(edge.span).includes(whitespace(value)))
        throw new InvalidModelOutput(`Unsupported edge property: ${value}`);
  }
  return result;
}
