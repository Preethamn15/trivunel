import { readFileSync } from "node:fs";
import { policies } from "./policies.mjs";
import { contract } from "./contracts.mjs";
import { conventional } from "./fault-tests.mjs";

const source = name => readFileSync(new URL(name, import.meta.url), "utf8").split("\n")
  .filter(line => line.trim() && !line.trim().startsWith("//"));
const modules = ["policies.mjs", "fault-tests.mjs", "contracts.mjs", "oracle.mjs", "run.mjs", "maintenance.mjs"];
const lines = Object.fromEntries(modules.map(name => [name, source(name).length]));
const [before, after] = ["C2", "C8"].map(id => policies.find(p => p.id === id));

// Count insertions and deletions using a longest common subsequence of lines.
function delta(a, b) {
  const lengths = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      lengths[i][j] = a[i - 1] === b[j - 1] ? lengths[i - 1][j - 1] + 1
        : Math.max(lengths[i - 1][j], lengths[i][j - 1]);
    }
  }
  const common = lengths[a.length][b.length];
  return { before: a.length, after: b.length, inserted: b.length - common, deleted: a.length - common };
}
function compare(render) {
  return delta(render(before), render(after));
}
const schedules = method => p => conventional(p, method)
  .filter(x => x.world === "guaranteed").map(x => x.path);
const definition = p => source("policies.mjs").filter(line => line.includes('id: "' + p.id + '"'));
const json = p => contract(p).toString().split("\n");
const mock = source("fault-tests.mjs");
const added = list => list.filter(line => /rejection|REJECTED/.test(line));
const sharedMock = mock.filter(line => !line.includes("cases.push") && !line.includes("outcomes.push"));
const maintenance = {
  policyRow: compare(definition), representativeCases: compare(schedules("A")),
  systematicCases: compare(schedules("B")), renderedContract: compare(json),
  sharedMockLinesMentioningRejection: added(sharedMock),
  representativeSelectionLines: mock.filter(l => l.includes("cases.push")),
  systematicExpansionLines: mock.filter(l => l.includes("outcomes.push")),
  contractBuilderLines: source("contracts.mjs").filter(l => /rejection|REJECTED/.test(l)),
};
console.log(JSON.stringify({ lines, maintenance }, null, 2));
