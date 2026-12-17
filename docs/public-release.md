# Trivunel publication plan

The owner approved Trivunel for the competition entry. AgentPreflight was the original working name. The intended public repository name is `trivunel`, the CLI command is `trivunel`, and the local stdio server identifies itself as `trivunel-mcp`. The preferred host alias is `trivunel.vercel.app`, subject to confirmation in the owner’s hosting account.

## Approval and release checklist

- [x] Verify the local release and preserve the original development commits and evidence.
- [ ] Confirm the rights holder, approved attribution and license scope. Approve the [Apache 2.0 proposal](license-proposal/README.md) before adding root license files or SPDX metadata.
- [ ] Approve the separate-copy strategy and provide the exact public Git author and committer display name and email. Supply the noreply address shown in GitHub **Settings → Emails**. Provide the intended GitHub login or organization and confirm permission to publish there. The address should be copied from GitHub settings because account formats can differ. [GitHub commit email settings](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
- [ ] Confirm the competition’s licensing and history rules, evidence-sharing scope, submission deadline, and required submission artifacts. Confirm which screenshots, session references and rubric material can be shared. [Organizer page](https://www.geeksforgeeks.org/build-with-codex)
- [ ] After separate-copy approval, review its commit mapping, identity, evidence and verification results. Obtain explicit authorization before creating the public repository, pushing or enabling deployment.
- [ ] Verify hosted GitHub Actions, Ubuntu Chromium, checked-in local action, default branch and artifact upload. Set required checks only after the hosted jobs pass.
- [ ] Verify the deployed HTTPS URL, production CSP, trusted browser context, offline analysis after load, and portable exports. Confirm the desired Vercel alias and eligibility under the selected plan.
- [ ] Verify the installation guide and browser compatibility. Current evidence covers desktop Chromium and emulated mobile layout. Physical mobile, Safari and Firefox remain unverified. Select a named local MCP host and verify the installed stdio integration under owner approval.
- [ ] Publish only the approved source and reproducible static build. Record the approved public commit, release checksums, reviewer instructions, known limitations and competition Evidence Pack.

## Separate publication copy

1. Freeze the approved release tip on local `main`. Record the original full hashes, parent graph, author and committer dates with offsets, messages and tree IDs in a private audit manifest.
2. After authorization, use a temporary standalone repository imported from the approved branch only. Use an isolated metadata rewrite on that copy to replace the owner’s private author and committer identities with the exact approved values. Preserve commit messages, parent order, timestamps and tree IDs. Keep workspace refs and unrelated history out of the copy.
3. Preserve the old-to-new full hash mapping from the rewrite tool. Audit every mapped parent, message, date, and tree against the original. If an approved content redaction is needed, record the exact files and why each affected tree differs, then re-run the audit. Keep the mapping privately and make an evidence cross-reference available if the owner and competition rules allow it.
4. Audit every reachable public object and ref for private identity data, paths and secrets. Check commit messages, images, tags, remote settings and generated artifacts. Reproduce the release from the sanitized tip with locked dependencies, the full test and parity suites, and the static build. Compare portable artifact hashes and confirm that the original repository still has its original commits and history.
5. Provide the sanitized candidate and audit to the owner for final approval. Publish only the approved branch and intentional release tags. Retain the original repository and evidence as the primary development record.

## Static hosting

| Host | Fit for the demo |
| --- | --- |
| **Vercel Hobby** | Preferred for an eligible personal, non-commercial demo. Set the project root to the checkout root, run `npm --prefix dashboard ci --ignore-scripts --no-audit --no-fund` and `npm --prefix dashboard run build`, and serve `dashboard/dist`. Use the documented Node 24.x setting and verify the actual build version. Confirm whether the preferred alias can be claimed. Vercel supports custom response headers. [Hobby terms](https://vercel.com/legal/terms#4-hobby-plan) · [Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) · [Project configuration](https://vercel.com/docs/project-configuration/vercel-json#headers) |
| **Cloudflare Pages Free** | Alternative for the same static output. Custom response headers for static assets can be delivered through its `_headers` mechanism. Review limits before selecting it. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) · [Response headers](https://developers.cloudflare.com/pages/configuration/headers/) |
| **GitHub Pages** | Alternative for a static project site from the approved repository. Verify subdirectory paths, HTTPS and the served meta CSP on the actual hosted site. Review its use and traffic limits. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) |

Before connecting a Vercel Hobby project, review the owner’s preference for its model-training setting. Vercel’s current terms document model training for Hobby accounts and an account-setting opt-out. [Vercel Terms of Service](https://vercel.com/legal/terms)

Retain the production CSP from the build. If adding an HTTP policy, make it compatible with the bundled blob Worker and local SVG while keeping `connect-src 'none'`. Check the served policy and browser console alongside a full analyze–export–replay journey. A public static page serves the browser analyzer. The CLI and MCP adapter run locally. The checker models authored, bounded workflow behavior and leaves provider conformance and unmodeled effects outside the verdict.

## Reproduce and share evidence

Use the installation commands in the [README](../README.md). Verify from a clean `git archive` with the pinned runtime and lockfiles. Record build hashes, canonical CLI and browser report hashes, witness replay, and local versus hosted gate outcomes. Include the original oracles, contract and report formats, CI logs, approved captures, and [Codex evidence](codex-evidence.md). Preserve historical references to AgentPreflight, prior commits, model settings requiring owner confirmation, and the distinction between tested cases and unsupported behavior.
