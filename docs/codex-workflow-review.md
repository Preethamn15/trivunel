# Review a workflow with Codex and Trivunel

From a checkout containing this skill, start Codex at the repository root with Node.js 24 or later available. The local CLI needs no package install. Use a fresh session if the skill is missing. The [Codex skill guide](https://learn.chatgpt.com/docs/build-skills) explains repository discovery.

Try this request in Codex.

```text
$trivunel-workflow-review
Review fixtures/contracts/artifact-publication-unsafe.json.
Compare the repaired fixture. Explain what happens after APPLIED,
NOT_APPLIED and UNKNOWN. Which provider assumptions stay fixed?
```

Both policies lack write deduplication and rely on an authoritative lookup. The unsafe policy can publish again after confirmation. The repaired policy confirms the earlier write, retries only after definitive non-application and sends uncertainty to review. See the [independent path analysis](artifact-publication-oracle.md).

For a new workflow, supply synthetic facts, observable outcomes, possible effects, retry limits, provider evidence, invariants and bounds. Ask for a proposed contract at a fresh path. Review the translation against [v1 semantics](contract-v1.md) before relying on the result. The skill does not infer arbitrary source-code behavior or execute the modeled operations.

Check the gate separately from execution success. A violation, conditional risk or incomplete search blocks release. A bounded pass depends on the contract and its assumptions. A manual review route can prevent a duplicate while leaving the original operation unresolved. Completion means at least one valid completion per world when required. Parallel writes and late commits are outside v1.

The CLI is sufficient. For a configured local MCP host, see [adapter setup](mcp.md). Its default gate leaves completion informational. To require completion, use the CLI with `--gate --require-completion`.

