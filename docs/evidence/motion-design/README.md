# Trivunel motion design

The walkthrough uses the real voucher example and browser analysis. The mobile screenshots use emulated Chromium at 390 CSS pixels. Desktop screenshots use 1,440 CSS pixels.

[Watch branch selection and witness playback](preview-and-playback.webm) · [Acknowledged branch](home-ack.png) · [Final graph step](workflow-final.png) · [Frame timing sample](timings.json) · [Layout and computed palette](layout-and-palette.json)

| View | Desktop before | Desktop after | Mobile before | Mobile after |
| --- | --- | --- | --- | --- |
| Home | [Before](before/1440-home.png) | [After](after/1440-home.png) | [Before](before/390-home.png) | [After](after/390-home.png) |
| Playground | [Before](before/1440-playground.png) | [After](after/1440-playground.png) | [Before](before/390-playground.png) | [After](after/390-playground.png) |
| Unsafe result | [Before](before/1440-unsafe.png) | [After](after/1440-unsafe.png) | [Before](before/390-unsafe.png) | [After](after/390-unsafe.png) |
| Bounded pass | [Before](before/1440-bounded-pass.png) | [After](after/1440-bounded-pass.png) | [Before](before/390-bounded-pass.png) | [After](after/390-bounded-pass.png) |
| Conditional risk | [Before](before/1440-conditional.png) | [After](after/1440-conditional.png) | [Before](before/390-conditional.png) | [After](after/390-conditional.png) |
| Workflow | [Before](before/1440-workflow.png) | [After](after/1440-workflow.png) | [Before](before/390-workflow.png) | [After](after/390-workflow.png) |
| Counterexample | [Before](before/1440-counterexample.png) | [After](after/1440-counterexample.png) | [Before](before/390-counterexample.png) | [After](after/390-counterexample.png) |
| Comparison | [Before](before/1440-comparison.png) | [After](after/1440-comparison.png) | [Before](before/390-comparison.png) | [After](after/390-comparison.png) |
| Integrations | [Before](before/1440-integrations.png) | [After](after/1440-integrations.png) | [Before](before/390-integrations.png) | [After](after/390-integrations.png) |
| Documentation | [Before](before/1440-documentation.png) | [After](after/1440-documentation.png) | [Before](before/390-documentation.png) | [After](after/390-documentation.png) |
| Import | [Before](before/1440-import.png) | [After](after/1440-import.png) | [Before](before/390-import.png) | [After](after/390-import.png) |

Each build was checked at 1,440, 1,280, 1,024, 768, 390 and 360 px with zero documented page-width overflows or clipped controls. The graph and editor retain contained scrolling. The captures contain synthetic data. PNG validation found no text or EXIF chunks.
