# Trivunel in 75 seconds

[Download the MP4](https://github.com/Preethamn15/trivunel/releases/download/demo-8c873f0/Trivunel-75s.mp4) · [Optional captions](https://github.com/Preethamn15/trivunel/releases/download/demo-8c873f0/Trivunel-75s.srt) · [Open the live dashboard](https://trivunel.vercel.app/)

A timeout tells the agent that it missed a reply. The provider may already have committed the write. The video shows how to test a retry policy before it runs against a real service.

## Try the examples

1. **0:00–0:23 · Duplicate voucher.** Select **Run voucher demo** and **Open counterexample**. At step 2 the controller sees TIMEOUT and one voucher has been issued. Select **Next transition**. The retry returns ACK and the count rises to two. The gate blocks the policy.
2. **0:23–0:35 · Declared guarantee.** Select **Pin unsafe baseline and continue**, set **Declared provider deduplication** to **Guaranteed** and select **Analyze revised model**. The same key now gives a bounded pass in six states. Confirm the guarantee separately with the provider.
3. **0:35–0:45 · Unknown guarantee.** Select **Open full Playground**, set deduplication to **Unknown** and select **Analyze**. The gate blocks on conditional risk. One of the two assumption worlds permits duplicates.
4. **0:45–1:05 · Change the policy.** Select **Return to editor**, choose **Artifact publication**, select **Load example** and confirm replacement. Analyze and inspect the counterexample. After the lookup reports APPLIED, the unsafe policy publishes again. Return to the editor and paste the [repaired contract](../fixtures/contracts/artifact-publication-repaired.json). Analyze again, then select **Workflow** and **Reconcile**. APPLIED confirms publication, NOT_APPLIED permits a retry and UNKNOWN goes to review.
5. **1:05–1:15 · Developer workflow.** See the [Codex skill](codex-workflow-review.md), [local MCP adapter](mcp.md) and [CI gate](ci-integration.md). The closing footage shows integration guidance.

The [unsafe](../fixtures/contracts/artifact-publication-unsafe.json) and [repaired](../fixtures/contracts/artifact-publication-repaired.json) publication contracts retain the same provider capabilities, original invariants and bounds. Deduplication is absent and the lookup is authoritative. The repaired contract adds an APPLIED invariant for the new confirmation terminal. The search allows three transitions, 64 states and one fault per pool. A definitive negative lookup assumes no late commit.

Recorded at [8c873f0](https://github.com/Preethamn15/trivunel/commit/8c873f0d3ab108c92af84f160d8e3f33b912d108) with synthetic examples, local speech synthesis and embedded captions. The results apply only to the modeled behavior. The video shows neither provider conformance nor a new CI run.
