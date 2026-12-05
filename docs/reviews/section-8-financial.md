# Independent Shadow financial review

**Initial decision on the rejected baseline — CHANGES_REQUIRED.** Exact candidate 3105525e780bc4be169045e735a24dc7310ffa67. Scope covers the Section 8 public-input financial and shared-reader cases assigned to this review. A historical result only applies to the revision shown.

## Performed checks

Built the exact Git archive on Helsinki in private Compose project polysia-s8-financial-3105525 on loopback 19958. The app ran as 65534:65534 in Shadow with live disabled, Python 3.14.10, SDK 0.21.0, NautilusTrader 2.0.0rc10 and PostgreSQL 18.7. The host review shell had root privileges. The application and database volumes were isolated by project. The review used no signing credentials or owner data.

- A03/A04/A05. Replaying a sale with equivalent decimal spelling matched 2 shares once. Independent holdings fell from 10 to 8. Shared holdings fell from 8 to 6. Both independent and shared interrupted sales were suppressed on a subsequently resolved market or a bid moved from 0.49 to 0.01. The old review programs supply the exact native fill records in review.new.log, more.new.log and bid.new.log.
- A05/A16. SDK Resolution.parse_response produced incompatible payouts in the same poll, a later poll before credit and a later poll after credit. Both account modes stopped spending, retained booked cash and prevented repeated returns. Pre-credit restricted returns were zero. Post-credit restricted returns were 8.00 USD. The original source-spelling, terminal and payout cases were rerun from prior independent probes. The network was replaced by controlled inputs.
- A10/A14/A16. Edge refreshed the installed shared account and navigated from the actual run directory to the independent account and UTC report. Shared cash was 8, spendable 0. Independent post-credit period cash was 23.96, spendable 0, historic credit 8.00. Resume was disabled on both primary reports.
- A03/A05/A14/A17. Executed 42 PostgreSQL/native tests across test_joint_forward, test_shadow_sale, test_shadow_burst and test_shadow_cycle in 72.138 seconds. All passed, including pause between matching/post, unsubscribe in flight, obsolete generation, interrupted intent, rollback and restore-hold paths. Full host loss and cutover were assigned separately.

## Findings

1. **Critical — E15/F17/A03/A16.** A positive one-dollar payout followed by a newer affirmative SDK status of challenged with no payouts generated a spendable 8.00 credit. A 4.04 budget fell to zero, then the native IOC for a second asset bought 8.00 shares at 0.5000. Run 87ca161b-c6bd-450a-9ad4-14ff3530576c ended with cash 3.96. A simultaneous mixed lifecycle response released disputed capital in both models when resolved came last. Reversing the rows held shared spendability at zero. Retain the whole receipt, combine lifecycle and payout evidence per condition and outcome before release, and hold affected capital through reconciliation. Evidence in spend.new.log, sdk.log and reversed.new.log.
2. **High — F18/A14.** The 28-second-old sale from a healthy leader filled 3 shares in the control. Advancing the controlled clock 4 seconds while the unrelated sibling awaited 50 milliseconds changed the outcome to expiry. Compare more.new.log entries healthy_sibling_immediate and healthy_sibling_delayed. Keep dependent allocations and resolution evidence ordered. Allow a validated exclusive sale to commit while unrelated work is outstanding. A true wall-clock trial was due on the correction.
3. **Medium — F19/F20/A14/A16.** A first-poll timeout followed by explicit resumption disappeared after 35 complete polls. The report retained 32 recent receipts, zero visible issues, no durable reason, and an empty journal. Run 211e1e57-26d1-4ded-a43b-96389481dddc in history.new.log. Preserve bounded historical gap counts and attributable cause/interval with explicit unknown intervals.
4. **Medium — E15/A10/A16.** The UTC report rendered an empty settlement value where the API returned disputed. The row still showed 8.00 in prior cash returns. Run 977db107-532e-418a-a5c1-fd2f63fba79c in period-ui.log and period-ui-source.log. Add the missing settlement label and rendered regression.

## Evidence and limits

SHA256SUMS inventories source, executable probes and raw financial and browser receipts. The image ID was sha256:cfc2ba34502093b01133e2f3449a0e0a5a00d732379c1335a3bd65595ba8bd55. Only controlled Shadow effects were measured. The task did not include natural public sale observation, funded authority, owner usability or operator cutover.

## Independent correction trials on 8e24bda

The subsequent reviewer built revision `8e24bda05e0f707353153d5af585ae822611e2e3` on Helsinki, image `sha256:37d3569a29a375e5786a23693cafb81f545834496850abec5055c06142c720cb`. The QA service and separate PostgreSQL database were isolated from the owner installation. The coordinator checked the raw receipts and the completed native/database suite. The following results address the four baseline findings.

| Finding | Observed result |
| --- | --- |
| Disputed payout and later spending | Conflicting or newly challenged results in either row order held both models at zero spendable cash. A contested prior 8.00 USD return remained visible. A second purchase could not spend it. Malformed payout pairs went through the official SDK decoder using a controlled HTTP transport. Neither account credited the malformed response. A consistent terminal result on opposite outcomes returned 4.00 USD to each four-share winning position across two separate cases. |
| Slow sibling | A real six-second wait held one wallet reader open. The healthy sale was 26.608 seconds old upon receipt. While the sibling was still waiting, three shares had sold and one share remained. The final cash was 3.475300 USD. The earlier synthetic-clock case still expired after policy time advanced by four seconds in 50 milliseconds. |
| History after receipt rotation | After the recorded timeout and explicit resumption, 35 polls exceeded the 32-entry recent window. The report retained the affected wallet, count of one, first and last times, and timeout reason. |
| Settlement label | Installed Edge showed the disputed outcome, prior 8.00 USD cash return and zero spendable, with both shared member resume actions disabled. The later shared UTC period projection has its own acceptance cases. |

In the same isolated image, all 48 tests in `test_joint_forward`, `test_shadow_sale`, `test_shadow_burst` and `test_shadow_cycle` passed in 136.433 seconds. The record includes unsuccessful trials. Two cold native starts exceeded the 30-second ceiling while other qualification jobs ran on the two-vCPU host. The successful sibling trial had already completed its native entry. This establishes that workload only. The trials used controlled provider responses and simulated financial state.

The private evidence bundle includes the Git archive, executable probes, SDK wire receipts, wall-clock and browser outputs, and the complete regression log. The SHA-256 of its 38-file manifest is `9e151c51a4a539f6ae4dccce67ea16e306e653acbb778217d9c39aa0ae5943f5`. Later shared reporting, protected integration and the owner cutover require their own evidence.

## Integrated public reads and period reports

Independent reviewers accepted the F17 public read sharing and G22 period reporting packets on `3f5191b095afbe08935c98f7ccf31abdf4cc5d25`, image `sha256:29c698b6955415ca4d7788a65a7888238871ff7d589697837d154dc8a71f05d0`. The two independent installations used separate Helsinki databases, synthetic Shadow accounts and no trading credentials.

- Two ordinary SDK clients in separate polling loops made one concurrent activity, market and book request per compatible query. The earlier implementation made two of each. Each subsequent round read fresh data. A cancelled producer and waiter left a third loop able to finish. A malformed response failed both overlapping calls and the next request recovered. Different environments and query cutoffs kept separate requests.
- With the same fresh ask-only book, v1 retained 10.00 USD and v3 bought four shares at 0.5000, retaining 7.98 USD. Both deduplicated the redelivery. Two wallet-specific resolution reads returning opposite payouts held the 8 USD receivable at zero spendability. A deficient control that combined the resolution reads credited the disputed 8 USD and bought eight additional shares. All 55 scoped tests passed in 174.608 seconds. Private F17 evidence archive SHA-256 `74ea99dce5dcad36abf4f385ba492ab3ebb39ecf9c9e8a387bf54af007451678`.
- On the installed English Edge client at widths of 390 and 1366 pixels, 0.01 shares redeemed at 0.000001 USD produced an exact 0.00000001 USD return in the view and download. A second replay returned 4.25 USD split 4.00/0.25. Its opening and closing cash were 3.853750 and 8.103750 USD. Compared with CLI and API, both replay and forward downloads matched the financial records.
- An omitted closing member blocked the first download. Seven inconsistent refreshes per viewport and an HTTP 503 kept the prior verified result and download available. A genuinely unknown future period reported incomplete evidence. Keyboard checks and four automated accessibility scans passed on these screens. The reviewer observed a split column heading at 390 px. The subsequent heading adjustment kept the whole word together without horizontal scrolling at 320 and 390 px. Private G22 evidence manifest SHA-256 `f3760b3bff6a6900c277d10532d7e9a686ea71a346db7b94da1a69945b82047f`.

These trials cover controlled reads and simulated financial effects. The public forward report had no activity in its selected window. Owner feedback, capacity at saturation and release installation are tracked in project state.

## Capacity limits at 5cc922e

An independent reviewer tested the immutable Helsinki candidate in an isolated Shadow application and PostgreSQL database. The required repository check passed 124 Python and 47 Chromium tests. Financial acceptance failed on the following observations.

| Journey | Observed result |
| --- | --- |
| Single sale redelivery | With ordinary capacity available, a future-dated sale and its redelivery left 10 shares and 15.960000 USD. With ordinary capacity exhausted, redelivery of the same identity filled all 10 shares and left 19.821000 USD. |
| Single terminal evidence | Twenty future terminal receipts made no financial change but increased total raw observation text to 4,416,929 bytes while ordinary usage stayed at 2,005,515 bytes. A separate receipt with the held asset and a different condition and outcome incorrectly extinguished 10 shares and credited 10 USD. |
| Shared sale redelivery | An initially unpriceable sale and its redelivery with a bid left four shares and zero cash in the ordinary-capacity control. The same sequence at saturation filled four shares at 0.4900, crediting 1.940400 USD. |
| Shared posting interruption | Two eligible receipts in one poll and an interrupted posting exhausted the reserved attempts. After expiry and a fresh eight-share bid, four shares were still held with no proceeds. |

The independent reviewer owns the recheck of all four cases, valid reductions, and legitimate terminal payouts and challenges on the corrected integrated revision.

### Rechecks through ba6e7c1

On `5712bbd`, two simultaneous readers reported bids of 0.10 and 0.49 for the same held asset and timestamp. One reader redelivered an earlier sale identity. The system sold the other allocation's four shares at 0.49 and credited 1.940400 USD. On the integrated `ba6e7c1` image the conflicting evidence blocked both actions. All nine independent comparisons passed, including distinct later sales after interruption, a future-clock burst, and a 4.00 USD terminal settlement after the shared 64 KiB sale allowance was fully used. Four repository single-capacity tests also passed.

A separate comparison changed the reported source time on redelivery of the same sale. With ordinary observation capacity the conflicting sale retained 10 shares and 15.960000 USD. At saturation the same delivery sold all 10 shares and left 19.821000 USD. In a separate shared account it sold four shares and credited 1.940400 USD. This blocked F19/I26 for both account modes. The independent recheck below exercised the changed delivery, an unrelated fresh sale and one legitimate terminal return. The private evidence manifest for `ba6e7c1` has SHA-256 `e9e9d25dce7efd3b2e107381154ab5a3362c0685f4ee779826a01afa180d636a`.

## Capacity and identity on 2e0ae5a

Independent acceptance covers F19/I26 on candidate `2e0ae5a` and image `sha256:0ca66d18c314a7eb6e0c664aa0b4030ea4966e73dedb41eece40d448b42aa021`. The verified source manifest digest was `b7a75286e468df20d9fbe24ea049b2657287dc24f18d3e51d229b53205e9a8cb`.

In the single run, ten shares reduced to eight, one 8.00 USD return posted and closing cash was 24.732200 USD. In the shared account, four shares reduced to two, one 2.00 USD return posted and closing cash was 2.970200 USD. Both rejected changed-time redelivery of the same transaction and a changed-ID canonical alias, with no pending work. These are isolated Shadow fixture results for this revision.

## Clean installation and current product recovery

On clean schema-3 fixture `88be378`, an independent reviewer exercised the normal staged-update controller and the Operations button in Edge. The update kept the deliberately saved row, timestamp and database volume identical. The app and worker both reached the qualified image. Both account modes then refused two aliases of a future-dated sale, allowed an unrelated two-share sale and posted the remaining capital return exactly once. Closing cash was 24.732200 USD for the single run and 2.970200 USD for the shared account. The original fixture manifest digest was `20d5444c3ab533d71b16488e7faa2ead70af8bdc28622a416f76d731b2244f03`. The reviewed PR head `c77cc80` changed four Markdown files relative to that fixture.

Helsinki retains the 14 decisive payloads under `/opt/polysia-evidence-f19-independent/runbook-1-88be378`. All 14 passed `sha256sum -c SHA256SUMS` in that directory. The retained manifest has SHA-256 `24da1d8f43c9fc4fdcdfb5fa0614e31486f0e9caf25ab6bfbe0e3c319461d658`.

The protected merge built and started on a separate empty PostgreSQL database before the test installation was reconstructed. A native regression on the exact artifact rejected future redelivery and mismatched terminal evidence, and accepted valid settlement. See the [installation and recovery evidence](../project-state.md#2-current-task).
