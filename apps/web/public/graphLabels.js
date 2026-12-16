// Display translations only. Stored names, identities and quoted evidence stay intact.
const normalize = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

const names = {
  Champion: {
    bardo: "Bard",
    "maestro yi": "Master Yi",
    "nunu y willump": "Nunu & Willump",
    "el coloso": "the Colossus",
    "el gran golem de vapor": "the Great Steam Golem",
    "el guardian trotamundos": "the Wandering Caretaker",
    "la guardiana del martillo": "the Keeper of the Hammer",
    "la invocadora de mareas": "the Tidecaller",
    "la momia triste": "the Sad Mummy",
  },
  Role: {
    peleador: "Fighter",
    luchador: "Fighter",
    tanque: "Tank",
    mago: "Mage",
    asesino: "Assassin",
    tirador: "Marksman",
    soporte: "Support",
    apoyo: "Support",
    "arquera de hielo": "Frost Archer",
    "forjas y artesanias": "Forging and crafting",
    "guerrera ascetica": "Ascetic warrior",
    lider: "Leader",
    "vanguardia valerosa": "Valiant vanguard",
  },
  Stat: {
    vida: "Health",
    salud: "Health",
    "dano de ataque": "Attack damage",
    "poder de habilidad": "Ability power",
    armadura: "Armor",
    "resistencia magica": "Magic resistance",
    "velocidad de ataque": "Attack speed",
    "velocidad de movimiento": "Movement speed",
    "aceleracion de habilidad": "Ability haste",
  },
  Region: {
    aguasturbias: "Bilgewater",
    jonia: "Ionia",
    jonian: "Ionian",
    freljord: "Freljord",
    freljordiano: "Freljordian",
    piltover: "Piltover",
    runaterra: "Runeterra",
    vacio: "Void",
    "islas de la sombra": "Shadow Isles",
    "islas de la llama azul": "Blue Flame Isles",
    "imperio noxiano": "Noxian empire",
    "el arbol padre": "the Father Tree",
    "hielo puro": "True Ice",
    "la dama luminosa": "the Lady of Luminosity",
    "la iluminada": "the Enlightened One",
    "muelles del matadero de aguasturbias": "Bilgewater slaughter docks",
    "mundo de los despiertos": "waking world",
    "nueve colas": "Nine Tails",
    "reino de los espiritus": "spirit realm",
    "reino espiritual": "spirit realm",
    sumidero: "Sump",
    "tierra lejana": "distant land",
  },
};

const relationships = {
  hermano: "brother",
  hermana: "sister",
  "hermano gemelo": "twin brother",
  "hermana gemela": "twin sister",
  padre: "father",
  madre: "mother",
  hijo: "son",
  hija: "daughter",
  aliado: "ally",
  aliada: "ally",
  enemigo: "enemy",
  enemiga: "enemy",
  persigue: "pursues",
};

const translatedName = (node) =>
  names[node.type]?.[normalize(node.name)] ?? node.name;

export function entityLabel(node) {
  const name = translatedName(node);
  if (node.type !== "Item") return name;
  const scope = node.key.split(":")[1].replace(/^id /, "item #");
  return `${name} (${scope})`;
}

export function graphSearchTerms(query) {
  const translated = Object.values(names).flatMap((vocabulary) =>
    Object.entries(vocabulary)
      .filter(([, english]) => normalize(english) === normalize(query))
      .map(([original]) => original),
  );
  return [...new Set([query, ...translated])];
}

export const edgeLabel = (edge) =>
  ({
    HAS_ABILITY: "has ability",
    HAS_ROLE: "has role",
    BUILDS_FROM: "builds from",
    GRANTS_STAT: "grants stat",
    HAS_EFFECT: "has effect",
    FROM_REGION: "comes from",
    RELATED_TO:
      relationships[normalize(edge.properties.relationship ?? "")] ??
      edge.properties.relationship ??
      "is related to",
  })[edge.type] ?? edge.type;
