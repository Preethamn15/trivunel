# Final judge experience

The baseline screenshots come from the independent browser walkthrough at the previous release-preparation head. The final screenshots and recording come from a fresh Chromium session running the production dashboard on loopback. The analyses use the synthetic voucher contract and the browser worker.

[Watch the recorded demo](voucher-judge-demo.webm) · [Read measured interactions, timings, and layout checks](walkthrough.json)

| Screen | Before | After |
| --- | --- | --- |
| Homepage | [Before](before/desktop-home-first-viewport.png) | [After](after/desktop-home.png) |
| Acknowledged branch | [Before](before/desktop-home-acknowledged.png) | [After](after/1440-acknowledged-branch.png) |
| Failure hierarchy | [Before](before/desktop-violation.png) | [After](after/1440-report.png) |
| Mobile Playground | [Before](before/mobile-playground.png) | [After](after/390-playground.png) |
| Mobile graph overview | [Before](before/mobile-workflow.png) | [After](after/390-graph-fit.png) |
| Mobile Documentation | [Before](before/mobile-documentation.png) | [After](after/390-documentation.png) |
| Live comparison | [Before](before/desktop-comparison.png) | [After](after/desktop-demo-comparison.png) |

[Live violation](after/desktop-demo-failure.png) · [Duplicate issuance in the recorded witness](after/desktop-demo-witness.png) · [Provider guarantee edit](after/desktop-demo-guarantee.png) · [Mobile comparison](after/390-demo-comparison.png)

The paced recording includes deliberate reading pauses. The separate timed run records uninterrupted interaction and waits for the real analysis and witness. The reading pauses belong to the recording script. All captures use synthetic application data. The PNGs contain no text or EXIF chunks.
