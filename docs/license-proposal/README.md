# Apache 2.0 license proposal

Apache 2.0 is recommended for project-owned code and documentation, subject to the rights holder’s approval of the scope and attribution. It offers permissive distribution and an express patent grant. The enclosed LICENSE is the unmodified upstream text. This directory records a proposal. The project currently has no adopted release license or package license declaration. The draft NOTICE omits a copyright holder pending confirmation. [Apache Software Foundation license text](https://www.apache.org/licenses/LICENSE-2.0.txt)

| Shipped or reviewed material | Observed license and treatment |
| --- | --- |
| CLI and checker source | The CLI has no production package dependencies. Project-owned source and docs are eligible for the proposal once the owner confirms the rights and scope. |
| Static dashboard | React, React DOM, Scheduler and the Vite preload helper are MIT. The build ships their attribution and full MIT terms in THIRD-PARTY-NOTICES.txt. Keep this file in the published static output. |
| Local MCP adapter | Installed runtime packages are the MCP server and core, OpenTelemetry API, and Zod. The lockfile lists Apache 2.0 for the first three and MIT for Zod. The installed MCP server, core and dev client LICENSE files also describe the upstream MIT-to-Apache transition and CC BY 4.0 terms for documentation contributions. Preserve these full upstream files if shipping dependencies or their documentation. |
| Build and test dependencies | The lockfiles list MIT, Apache 2.0, BSD 3-Clause, ISC and MPL 2.0. The latter applies to axe-core and Lightning CSS packages used in tests or build tooling. Shipping those packages or covered code under a separate distribution plan requires checking the applicable MPL terms and providing source access when required. |
| Vendored components and assets | The tracked distribution material includes upstream browser notices. Fixtures use synthetic data, screenshots capture the project UI, and the new SVG was drawn for this release. The inventory found no copied fonts, stock imagery, or vendored dependency tree. |

No incompatibility was identified for a source release with its lockfiles, the static dashboard with notices, and a separately installed MCP adapter. Verify redistribution obligations for any later bundle containing dependencies, browser binaries or tools. [Mozilla MPL 2.0 distribution FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)

The public contest landing page does not specify a project license. Confirm the license and permitted scope for code, documentation, assets and evidence against the official submission materials before adoption. After authorization, place the approved LICENSE and NOTICE at the repository root and add the SPDX package metadata. [Build with Codex organizer page](https://www.geeksforgeeks.org/build-with-codex)
