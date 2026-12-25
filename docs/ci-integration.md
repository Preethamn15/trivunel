# CI integration

Trivunel explores the modeled recovery policy within its authored bounds. Use the production CLI process exit as the gate decision. Reports describe the bounded analysis and can carry a replayable counterexample.

## Run the gate locally

Use Node.js 24.22.0, pinned in [`.node-version`](../.node-version). The CLI and gate script have no package dependencies. Validate a model, run the unsafe case, replay its witness, and then run the repaired policy.

```sh
ap_runs=$(mktemp -d)
node src/cli.ts validate fixtures/contracts/voucher.json
if node scripts/ci-gate.ts --contract fixtures/contracts/voucher.json --output "$ap_runs/unsafe"; then
  echo 'Unexpected pass for the unsafe fixture.' >&2
  exit 1
else
  test "$?" -eq 1 || exit 1
fi
node src/cli.ts replay fixtures/contracts/voucher.json "$ap_runs/unsafe/analysis.json"
node scripts/ci-gate.ts --contract fixtures/contracts/voucher-repaired.json \
  --output "$ap_runs/repaired" --require-completion
```

In the [unsafe voucher contract](../fixtures/contracts/voucher.json), a write can commit before its acknowledgment is lost. Retrying with a provider that lacks deduplication can apply the issuance twice. The [repaired contract](../fixtures/contracts/voucher-repaired.json) uses the same request key and declares provider deduplication. The matching key is effective under that declared guarantee. If the guarantee is unknown, the [unknown variant](../fixtures/contracts/voucher-unknown.json) exposes a conditional risk and blocks the gate.

Run the [dashboard](dashboard.md), choose **Import report**, and select the generated `analysis.json`. Compare the observation and world state at the timeout. A report can be replayed through the CLI against its original contract, including reports from blocked gates.

### Exit codes

| Code | Interpretation |
| ---: | --- |
| 0 | Gate passed within bounds. |
| 1 | An invariant or precondition failure was witnessed in every assumption world. |
| 2 | Invalid contract or invocation, including an unusable output directory. |
| 3 | A failure was witnessed in some assumption worlds. |
| 4 | Exploration or required analysis output was incomplete. |
| 5 | The CLI could not replay a supplied witness. This is a replay exit. |
| 6 | Unexpected execution failure. The wrapper also uses this for a timed-out or signaled CLI or an unexpected artifact-writing failure. |
| 7 | An explicit completion requirement was unsatisfied. |

The production CLI owns verdict precedence. Established violations take precedence over conditional risks, which take precedence over incomplete coverage. These outcomes take precedence over the optional completion check. `--require-completion` requires at least one violation-free success or compensation in each assumption world. Review and stopped paths do not count. The optional `--max-states` and `--max-transitions` can only narrow contract bounds.

### Output and artifacts

Pass a fresh output directory under an existing parent. The wrapper runs the CLI with a 30-second process limit and preserves ordinary CLI exits. A missing report after exit zero is an execution failure. The process exit remains authoritative even if analysis serialized a bounded pass before a later execution error.

- `analysis.json` contains canonical report v1 data and any embedded counterexample.
- `exit.json` records the wrapper exit, the CLI exit when available, and report presence.
- `diagnostics.txt` contains the CLI diagnostic or process error. A rejected contract can produce diagnostics without an analysis report. Selected local paths are removed from the wrapper diagnostics.

## Use the gate in another repository

Vendor a reviewed Trivunel revision under `tools/trivunel/`. Include `src/`, `scripts/ci-gate.ts`, `package.json`, `.node-version`, and `.github/actions/contract-gate/action.yml` at their original relative paths. No dashboard installation is required for gating. Put the application contract at `workflows/issue-voucher.json`. The two voucher fixtures above can serve as starting points.

Validate before opening a pull request.

```sh
node tools/trivunel/src/cli.ts validate workflows/issue-voucher.json
```

Save the following in the consumer repository as `.github/workflows/trivunel.yml`.

```yaml
name: Workflow reliability
'on':
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  voucher:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6.5.0
        with:
          node-version-file: tools/trivunel/.node-version
          package-manager-cache: false
      - uses: ./tools/trivunel/.github/actions/contract-gate
        with:
          contract: workflows/issue-voucher.json
          require-completion: 'true'
          output-directory: ${{ runner.temp }}/trivunel-gate
      - name: Preserve gate evidence
        if: ${{ always() && !cancelled() }}
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: voucher-gate
          path: ${{ runner.temp }}/trivunel-gate/
          if-no-files-found: ignore
          retention-days: 7
```

With the unsafe contract, the gate step returns exit `1` and the later artifact step can still upload its witness. Replacing it with the repaired contract clears the bounded gate with completion required. After verifying the workflow on a hosted run, configure the gate check as required in the target branch protection rules.

## Trivunel's own workflows

| Workflow | Purpose |
| --- | --- |
| [Verification](../.github/workflows/verification.yml) | Core tests, strict type checking, MCP protocol checks, contract validation, reference and declarative fixture analyses, canonical report comparison, witness replay, and gate process assertions. A separate job builds the locked dashboard and runs its Chromium suite. |
| [Workflow reliability gate](../.github/workflows/reliability-gate.yml) | Runs the [composite action](../.github/actions/contract-gate/action.yml) with completion required against an explicit allowlist of the three repaired policies. Every matrix job decides its own gate outcome. |

The verification script expects the deliberately unsafe and conditional fixtures to return specific nonzero exits. Their results do not stand in for release contracts. The release jobs use the actual gate exit as their step result and publish available diagnostics independently.

Expected fixture results and gate scenarios can be reproduced with `node scripts/verify-ci.ts NEW_OUTPUT_DIRECTORY`. The output includes validated CLI reports, standalone witnesses, validation JSON and separate tables of observed results. Test summary artifacts record actual totals without local paths or stack traces. Build artifacts contain only the successfully produced static dashboard. Upload steps run after failures where appropriate, and canceled runs skip artifact collection. Artifact retention is seven days.

## Security and verification boundary

- Both workflows use ordinary `pull_request`, read-only repository permissions, and checkout with credential persistence disabled. The jobs use no configured secrets, service containers, or privileged setup steps. Write access and required checks are enforced by the repository's branch rules once configured. [GitHub Actions secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- Inputs are passed as environment values to the composite action and forwarded as quoted arguments. The wrapper spawns Node with an argument array. The CLI's contract, search, witness and report bounds still apply. Jobs and the CLI subprocess have time limits.
- The external action references were checked against version tags in the official repositories and pinned to full commit SHAs. The npm lockfile controls dependencies, package lifecycle scripts are disabled in CI, and Playwright supplies its matching headless browser. [Checkout release](https://github.com/actions/checkout/releases/tag/v7.0.1) · [Setup Node release](https://github.com/actions/setup-node/releases/tag/v6.5.0) · [Upload Artifact release](https://github.com/actions/upload-artifact/releases/tag/v7.0.2)
- Workflow code and committed contracts are reviewable inputs. Jobs running contributor code can produce untrusted artifacts, and an artifact upload is not attestation. Keep real secrets and personal data out of modeled identifiers and inputs. Use artifacts for investigation, and replay or regenerate reports against the reviewed contract when provenance matters.

Local execution verifies the commands and their behavior. Static lint verifies workflow and action configuration. On 25 December 2026, both hosted GitHub Actions workflows passed on [44d3605](https://github.com/Preethamn15/trivunel/commit/44d36057108582f12a282e7076fba807112803fa). [Verification](https://github.com/Preethamn15/trivunel/actions/runs/51750381168) passed the core and dashboard jobs, including Linux Chromium. The [Workflow reliability gate](https://github.com/Preethamn15/trivunel/actions/runs/51750381052) passed the voucher, warehouse and artifact-publication jobs with completion required. These runs establish the outcomes for that revision. Required branch protection remains a separate repository setting.
