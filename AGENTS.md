# AgentPreflight feasibility prototype

AgentPreflight is the internal working title for a local tool that explores how a modeled workflow handles ambiguous external effects. This phase validates a synthetic warehouse compensation workflow against the existing voucher checker. Full product development remains paused.

- Keep the checker small and dependency-free. Use plain, finite state, explicit tool guarantees, immutable transitions, and stable outcome ordering. Separate external effects from the workflow's observations. Evaluate invariants on every reached state, and report completion reachability separately.
- Check results against the independent oracles in `docs/feasibility-experiment.md` and `docs/warehouse-experiment.md`. Exercise both timeout variants, resource cutoffs, and export/replay rejection paths. Run `node --test`, strict TypeScript checking, and the documented CLI demos before recording a verified milestone. Describe results in terms of the exact model and bounds.
- Treat missing guarantees as unknown. Validate input before exploration or replay, and keep traces free of secrets and personal information. The prototype uses synthetic, in-memory effects. Keep it offline and avoid paid APIs, live MCP, real transactions, infrastructure, and public repository operations.
- Keep scope to the local checker, fixtures, tests, and evidence. Ask before expanding to product development or making major architectural or deployment decisions. Use meaningful local Git milestones.
- Record actual objectives, observable model and effort, capabilities, decisions, commands, results, artifacts, and limitations in `docs/codex-evidence.md`. Mark unobservable settings for manual confirmation. Record only real outcomes and commit references.
