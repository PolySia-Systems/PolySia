# Public observations in a Shadow report

An independent Astra reviewer accepted the bounded A15/A16 report on candidate `6713939d3de9f9a9df4d1f0d7176a691fb8d686d` in a dedicated Helsinki installation. The tested image was `sha256:edf3dbe9695a8921513c6ad3d7b8c5cff2351396dc9cce02312c092a5fac75f9`. The [implementation](https://github.com/PolySia-Systems/PolySia/pull/35) includes the producer, reporting logic and browser regressions.

| Question | Observed result |
| --- | --- |
| What did an existing public run actually see? | Across five UTC dates the API and CLI agreed with stored receipts. The active day contained 69 completed public polls, 189 distinct observed events, four incomplete pages and six explicit gap declarations. Missing historical duplicate counts and unobserved deferrals remained unknown. Fourteen report reads preserved configuration, state, observations and journal. |
| Which day receives a late-completing poll? | A real producer received the batch at 23:59:59.900 UTC and resumed at 00:00:03.000. Its recorded receipt belonged to the earlier day. The later day had zero polls. Overlap, timeout and deferral exercised the same producer boundary. |
| Can an operator inspect and recover a report? | On a phone-width and desktop Edge viewport, the reviewer selected UTC dates by keyboard, compared the download with the displayed response and retained the previous report on a 503. Report inspection used GET. The coordinator separately ran both period browser tests on a clean installation of the same candidate. |
| What remains open? | Explicit gap declarations count recorded events. A separate conflict can mark a gap without producing a declaration. Replays use their recorded clock. The then-existing directory exposed only the latest 50 runs, so reaching a still older report from the directory requires its own continuation and installed journey. |

The report uses the existing Shadow detail page. The directory migration has its own acceptance case. A replacement detail renderer must preserve the evidence, download and recovery cases above before the existing one is removed. Funded and private-account behavior remain outside this evidence.
