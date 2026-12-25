import assert from "node:assert/strict";

function representative(p) {
  if (p.P) return ["A", "BN", "BU", "LP", "LU"].map(s => p[s.at(-1)] === "retry" ? s + "A" : s);
  if (p.stop) return ["A", "B", "L"];
  const cases = ["A", "BA", "LA", "BB", "LL"];
  if (p.rejection) cases.push("D", "LD");
  return cases;
}

function systematic(p) {
  if (p.P) {
    const paths = ["A"];
    for (const timeout of ["B", "L"]) {
      for (const lookup of [timeout === "L" ? "P" : "N", "U"]) {
        paths.push(timeout + lookup + (p[lookup] === "retry" ? "A" : ""));
      }
    }
    return paths;
  }
  const outcomes = ["A", "B", "L"];
  if (p.rejection) outcomes.push("D");
  return outcomes.flatMap(first => !p.stop && ["B", "L"].includes(first)
    ? outcomes.map(second => first + second) : [first]);
}

export function inject(p, world, path) {
  let count = 0, cursor = 0, hold = !p.P, observation;
  function write() {
    const outcome = path[cursor++];
    assert.ok(["A", "B", "L"].includes(outcome) || (p.rejection && outcome === "D"));
    observation = outcome === "A" ? "ACK" : outcome === "D" ? "REJECTED" : "TIMEOUT";
    if (outcome === "A" || outcome === "L") {
      if (world !== "guaranteed" || p.fresh || !count) count++;
      hold = false;
    }
  }
  write();
  let terminal = p.P ? "published" : "compensated";
  if (observation === "TIMEOUT" && p.P) {
    const lookup = path[cursor++];
    assert.ok(lookup === "U" || lookup === (count ? "P" : "N"));
    observation = { U: "UNKNOWN", P: "APPLIED", N: "NOT_APPLIED" }[lookup];
    if (p[lookup] === "retry") {
      write();
      assert.equal(observation, "ACK");
    } else terminal = p[lookup];
  } else if (observation === "TIMEOUT" && !p.stop) {
    write();
    if (observation === "TIMEOUT" && !p.exhaust) terminal = "review";
  } else if (observation === "TIMEOUT") terminal = "review";
  if (observation === "REJECTED") terminal = "review";
  assert.equal(cursor, path.length);
  const rules = [];
  if (count > 1) rules.push(p.P ? "AT_MOST_ONE_PUBLICATION" : "ONE_CREDIT");
  if (terminal === "confirmed" && (!count || observation !== "APPLIED")) rules.push("CONFIRMED_REQUIRES_APPLIED");
  if (terminal === "published" && (!count || observation !== "ACK")) rules.push("PUBLISHED_REQUIRES_ACK");
  if (terminal === "compensated" && (hold || count !== 1 || observation !== "ACK")) rules.push("COMPENSATION_CONFIRMED");
  return { world, path, count, terminal, rules };
}

export function conventional(p, method) {
  const paths = method === "A" ? representative(p) : systematic(p);
  const worlds = p.dedup === "unknown" ? ["guaranteed", "absent"] : [p.dedup ?? "absent"];
  return worlds.flatMap(world => paths.map(path => inject(p, world, path)));
}
