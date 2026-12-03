# Browser qualification and fresh-agent continuation

**Scope and disposition.** A fresh independent AI reviewer accepted the installed-target routing, isolated local Explore test and release handoff on `8adb3810a8db01545a49f33ae829b48f4c78f859` over `fe7455755cbea9c8351ffe303d61defa86ed6312`. This is a bounded G00/A18 check. The reviewer used a detached checkout, Chromium and isolated local fixtures. It had access to the shared laptop and did not use an owner installation, signer or external provider.

**Practical evaluation.** The coordinator supplied two candidate test commands under neutral names and retained the expected outcome. The evaluator added one deterministic regression in a new file and a tagged provider control with a nested filename matching an existing test. It listed and ran cases through the normal entry points. The old filename allowlist returned green while skipping two existing Accounts regressions and the new deterministic case, and admitted the same-basename provider control. Project-wide discovery with the provider tag excluded selected the deterministic cases and excluded the provider control.

| Independent observation | Result |
| --- | --- |
| Corrected pristine discovery at `9f21270` | 34 deterministic tests in 13 files; 5 provider tests in 4 files. |
| Controlled target checks | Six positive Chromium cases passed. Owner, live, missing namespace and wrong application each exited after one health GET with zero writes. |
| Direct Saved and Runs entry, held workspace response, back-and-forth navigation | Zero off-screen leaderboard reads. The first visible Discovery visit requested the saved monthly period once. |
| Exact release handoff | The evaluator found that the current owner and pending source differ in a guarded file, and that the previous cutover tool binds a different pair. The work packet now identifies the original installation, required exact-pair qualification and rollback rehearsal. |
| Isolated Explore at `8adb381` | With an unreachable installed target, the real fixture passed in 3.7 seconds. A nested tagged control with the same basename was absent from the offline list and its targeted run found zero cases. The default installed runner still discovered it and refused the unreachable target. |

**Reproduce.** In `tests/browser`, use `npm ci --ignore-scripts`, then `npm test -- --list --grep-invert @public-provider`, `npm test -- --list --grep @public-provider` and `npm run test:offline`. Select an installed Playwright browser or set `POLYSIA_BROWSER_CHANNEL`. To repeat the negative control, add a harmless tagged test named `nested/explore-offline.spec.js` in a disposable checkout. Compare the default provider list and `npm run test:offline -- --list`. For the earlier filename allowlist see the workflow at `fe74557`. Run installed suites only against a disposable nontrading namespace.

The evaluator identified the owner-target ambiguity, unintended provider access, missing release-pair prerequisite, lost standalone fixture and the same-basename exception across the reviewed revisions. Corrections and decisive reruns are in Git history. Installed product visual quality, human usability and execution of the owner cutover require their own evidence.

The later integrated product review also tested the documented recovered-owner namespace and found that the original default-owner guard admitted it. The corrected guard at `e0ccfdb58f05e1d4ab42a4a86a587467bae374fa` passed 13 independent positive and negative checks and one read of the intended QA installation. CI exercises the default owner, restored owner, CI and explicit project matching. See the [installed review](workspace-migration.md).
