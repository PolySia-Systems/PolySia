# Independent Shadow financial review

**Decision: CHANGES_REQUIRED.** Exact candidate 3105525e780bc4be169045e735a24dc7310ffa67. Scope covers the Section 8 public-input financial and shared-reader cases assigned to this review. A historical result only applies to the revision shown.

## Performed checks

Built the exact Git archive on Helsinki in private Compose project polysia-s8-financial-3105525 on loopback 19958. The app ran as 65534:65534 in Shadow with live disabled, Python 3.14.10, SDK 0.21.0, NautilusTrader 2.0.0rc10 and PostgreSQL 18.7. The host review shell had root privileges. The application and database volumes were isolated by project. The review used no signing credentials or owner data.

- A03/A04/A05. Replaying a sale with equivalent decimal spelling matched 2 shares once. Independent holdings fell from 10 to 8. Shared holdings fell from 8 to 6. Both independent and shared interrupted sales were suppressed on a subsequently resolved market or a bid moved from 0.49 to 0.01. The old review programs supply the exact native fill records in review.new.log, more.new.log and bid.new.log.
- A05/A16. SDK Resolution.parse_response produced incompatible payouts in the same poll, a later poll before credit and a later poll after credit. Both account modes stopped spending, retained booked cash and prevented repeated returns. Pre-credit restricted returns were zero. Post-credit restricted returns were 8.00 USD. The original source-spelling, terminal and payout cases were rerun from prior independent probes. The network was replaced by controlled inputs.
- A10/A14/A16. Edge refreshed the installed shared account and navigated from the actual run directory to the independent account and UTC report. Shared cash was 8, spendable 0. Independent post-credit period cash was 23.96, spendable 0, historic credit 8.00. Resume was disabled on both primary reports.
- A03/A05/A14/A17. Executed 42 PostgreSQL/native tests across test_joint_forward, test_shadow_sale, test_shadow_burst and test_shadow_cycle in 72.138 seconds. All passed, including pause between matching/post, unsubscribe in flight, obsolete generation, interrupted intent, rollback and restore-hold paths. Full host loss and cutover were assigned separately.

## Findings

1. **Critical — E15/F17/A03/A16.** A positive one-dollar payout followed by a newer affirmative SDK status of challenged with no payouts generated a spendable 8.00 credit. A 4.04 budget fell to zero, then the native IOC for a second asset bought 8.00 shares at 0.5000. Run 87ca161b-c6bd-450a-9ad4-14ff3530576c ended with cash 3.96. A simultaneous mixed lifecycle response released disputed capital in both models when resolved came last. Reversing the rows held shared spendability at zero. Retain the whole receipt, combine lifecycle and payout evidence per condition and outcome before release, and hold affected capital through reconciliation. Evidence in spend.new.log, sdk.log and reversed.new.log.
2. **High — F18/A14.** The 28-second-old sale from a healthy leader filled 3 shares in the control. Advancing the controlled clock 4 seconds while the unrelated sibling awaited 50 milliseconds changed the outcome to expiry. Compare more.new.log entries healthy_sibling_immediate and healthy_sibling_delayed. Keep dependent allocations and resolution evidence ordered. Allow a validated exclusive sale to commit while unrelated work is outstanding. A true wall-clock trial was due on the correction.
3. **Medium — F19/F20/A14/A16.** A first-poll timeout followed by explicit resumption disappeared after 35 complete polls. The report retained 32 recent receipts, zero visible issues, no durable reason, and an empty journal. Run 211e1e57-26d1-4ded-a43b-96389481dddc in history.new.log. Preserve bounded historical gap counts and attributable cause/interval with explicit unknown history for legacy archives.
4. **Medium — E15/A10/A16.** The UTC report rendered an empty settlement value where the API returned disputed. The row still showed 8.00 in prior cash returns. Run 977db107-532e-418a-a5c1-fd2f63fba79c in period-ui.log and period-ui-source.log. Add the missing settlement label and rendered regression.

## Evidence and limits

SHA256SUMS inventories source, executable probes and raw financial and browser receipts. The image ID was sha256:cfc2ba34502093b01133e2f3449a0e0a5a00d732379c1335a3bd65595ba8bd55. Only controlled Shadow effects were measured. The task did not include natural public sale observation, funded authority, owner usability or operator cutover.
