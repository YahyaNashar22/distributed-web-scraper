import type { GraphExtraction } from "./ontology.js";
import type { StoredChunk } from "./types.js";

// Already-extracted selector fields are facts, not another task for the model.
export function selectorFacts(chunk: StoredChunk): GraphExtraction {
  const result: GraphExtraction = { nodes: [], edges: [] };
  const name = String(chunk.extractedFields.name ?? "").trim();
  const role = String(chunk.extractedFields.role ?? "").trim();
  const stats = String(chunk.extractedFields.stats ?? "").trim();
  if (name && stats && chunk.text.includes("Selector fields:")) {
    const span = chunk.text
      .split("\n")
      .find((line) => line.startsWith("Selector fields:"))!;
    result.nodes.push({ type: "Item", name, scope: "", span });
    for (const part of stats.split(/(?=[+-]\d)/)) {
      const match = part.trim().match(/^([+-]\d+(?:\.\d+)?%?)\s+(.+)$/);
      if (!match) continue;
      const index = result.nodes.length;
      result.nodes.push({ type: "Stat", name: match[2]!, scope: "", span });
      result.edges.push({
        type: "GRANTS_STAT",
        source: 0,
        target: index,
        properties: { value: match[1]! },
        span,
      });
    }
    return result;
  }
  if (
    name &&
    /\/items\//.test(chunk.sourceUrl) &&
    chunk.headingPath.includes("Statistics") &&
    chunk.extractedFields.statistics
  ) {
    result.nodes.push({
      type: "Item",
      name,
      scope: "",
      span: `Title: ${chunk.title}`,
    });
    for (const match of chunk.text.matchAll(/^Term: (.+?) \| Value: (.+)$/gm)) {
      const index = result.nodes.length;
      result.nodes.push({
        type: "Stat",
        name: match[1]!,
        scope: "",
        span: match[0],
      });
      result.edges.push({
        type: "GRANTS_STAT",
        source: 0,
        target: index,
        properties: { value: match[2]! },
        span: match[0],
      });
    }
    return result;
  }
  if (
    !name ||
    !role ||
    !/\/champions\//.test(chunk.sourceUrl) ||
    !chunk.text.includes("Selector fields:")
  )
    return result;
  const span = chunk.text
    .split("\n")
    .find((line) => line.startsWith("Selector fields:"))!;
  result.nodes.push({ type: "Champion", name, scope: "", span });
  for (const match of role.matchAll(
    /Peleador|Luchador|Tanque|Mago|Asesino|Tirador|Soporte|Apoyo|Fighter|Tank|Mage|Assassin|Marksman|Support/gi,
  )) {
    const index = result.nodes.length;
    result.nodes.push({ type: "Role", name: match[0], scope: "", span });
    result.edges.push({
      type: "HAS_ROLE",
      source: 0,
      target: index,
      properties: {},
      span,
    });
  }
  return result;
}

export function mergeExtractions(
  a: GraphExtraction,
  b: GraphExtraction,
): GraphExtraction {
  return {
    nodes: [...a.nodes, ...b.nodes],
    edges: [
      ...a.edges,
      ...b.edges.map((edge) => ({
        ...edge,
        source: edge.source + a.nodes.length,
        target: edge.target + a.nodes.length,
      })),
    ],
  };
}
