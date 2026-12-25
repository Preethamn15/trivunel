// Independent path tables. No product, contract builder or mock imports.
export const expected = {
  P0: "LPA", P1: "", P2: "", P3: "", P4: "BN", P5: "BU LU", P6: "LUA", P7: "",
  C0: "LA LL", C1: "", C2: "LA LL", C3: "", C4: "LA LL",
  C5: "BB BL LB LL", C6: "BB BL LB LL LA", C7: "BB BL LB LL LA", C8: "LA LL",
};

function publication(id) {
  // Rows are indexed by A, BN, BU, LP, LU. A suffix means another write.
  const routes = {
    P0: "ARHRH", P1: "ARHCH", P2: "ARHHH", P3: "AHHCH",
    P4: "ACHCH", P5: "ARCCC", P6: "ARRCR", P7: "AHHHH",
  };
  return ["A", "BN", "BU", "LP", "LU"].map((prefix, i) => {
    const route = routes[id][i];
    const path = prefix + (route === "R" ? "A" : "");
    const count = Number(prefix.startsWith("L")) + Number(path.endsWith("A"));
    const terminal = route === "H" ? "review" : route === "C" ? "confirmed" : "published";
    const rules = [];
    if (count > 1) rules.push("AT_MOST_ONE_PUBLICATION");
    if (terminal === "confirmed" && prefix !== "LP") rules.push("CONFIRMED_REQUIRES_APPLIED");
    return { world: "absent", path, count, terminal, rules };
  });
}

function compensation(id) {
  const worlds = ["C2", "C3", "C6", "C8"].includes(id) ? ["guaranteed", "absent"]
    : ["C1", "C4", "C5"].includes(id) ? ["guaranteed"] : ["absent"];
  const paths = id === "C3" ? ["A", "B", "L"] : ["A", "BA", "BB", "BL", "LA", "LB", "LL"];
  if (id === "C8") paths.push("D", "BD", "LD");
  return worlds.flatMap(world => paths.map(path => {
    const effects = [...path].filter(x => x === "L" || x === "A").length;
    const count = world === "guaranteed" && id !== "C4" ? Math.min(1, effects) : effects;
    const exhausted = ["C5", "C6", "C7"].includes(id);
    const terminal = path.endsWith("A") || exhausted ? "compensated" : "review";
    const rules = [];
    if (count > 1) rules.push("ONE_CREDIT");
    if (terminal === "compensated" && (!path.endsWith("A") || count !== 1)) rules.push("COMPENSATION_CONFIRMED");
    return { world, path, count, terminal, rules };
  }));
}

export function oracle(id) {
  return id.startsWith("P") ? publication(id) : compensation(id);
}
