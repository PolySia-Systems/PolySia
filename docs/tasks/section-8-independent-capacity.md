# Independent Shadow exit capacity

The Section 8 F18–20 qualification covers a single newly activated policy-3 run. A13, A14 and A15 are due for this scope. A17 includes the private restore trial. The tested implementation is `d7fdbefe515e6778fa19996ca1a8fbc2e25839a5` on `codex/obligation-capacity`, from `3f5191b095afbe08935c98f7ccf31abdf4cc5d25`. The coordinator owns independent review and integration.

## Operating envelope

New independent later-sale runs have one pending native match and up to 64 approved purchases. Each holding separately permits four approved sales per ten-minute window measured from activation using receipt time. An absent bid, stale quote or duplicate does not consume an approval. A durable approval spends a slot even if its native match returns no fill. After exhaustion, a newly observed eligible sale in a later window can request the remaining shares. Each match still requires the source identity, 30-second freshness, zero adverse price deviation, market minimum, exact balance and existing financial controls.

Ordinary capture accepts 512 unique receipts per ten-minute window and a cumulative 2 MiB of compact UTF-8 JSON receipt bodies. These are explicit operating choices for this trial. They bound the amount of ordinary evidence an individual run can add independently of compression. Exceeding ordinary capacity on an ordinary delivery permanently closes new entries in that run. Open positions, settlement and due capital returns continue. The run counts omitted deliveries and retains the latest reason. Held-position sale approvals preserve the actual source receipt and journal. Rejected overflow sales retain recent identity fences per holding to prevent a later book from repricing the same source trade. At 64 distinct still-actionable omissions for a holding, further omissions conservatively fence through their maximum source timestamp. The next distinct, strictly later, eligible sale can still act.

The two-sided legacy policies and existing v3 run snapshots keep their original 512-observation and 64-intent behavior. An old v3 run already at its intent ceiling can monitor terminal evidence and receive settlement, but cannot approve another sale. No historical run, source evidence or approval was rewritten. Shared forward and shared replay have separate storage and scheduling contracts.

## Helsinki trials

The isolated project was `polysia-s8-capacity-qa` on 19962, schema 2, CPython 3.14.10, PostgreSQL 18.7, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0. Its image was `sha256:aa8ddc02e854b81c8c3df8bc90dace98faf369e6da7e74510f420c914f5db9fa`. Every Git archive file was checked against its SHA-256 manifest before building. The process used Shadow mode with Live disabled and retained its original QA volume.

From the extracted candidate directory on Helsinki:

```sh
export POLYSIA_PROJECT=polysia-s8-capacity-qa POLYSIA_PORT=19962
docker compose -p polysia-s8-capacity-qa build app
docker compose -p polysia-s8-capacity-qa up -d --wait app
curl -fsS http://127.0.0.1:19962/health
docker compose -p polysia-s8-capacity-qa run --rm --no-deps -T \
  -v "$PWD/tests:/qa:ro" -e POLYSIA_SHADOW_TEST_DB=1 -e PYTHONPATH=/app:/qa \
  app python -m unittest -v test_shadow_capacity test_shadow_sale
cd /opt/polysia-s8-capacity-qa
python3 p-cap-recovery-d7f.py
```

- Baseline case. On the base revision, 33 buys and 31 sells filled. The 65th action was refused by the lifetime cap and the measured holding retained five shares. The baseline archive contained 178,811 bytes.
- Native sustained case. After the same first 64 approvals, the 65th sale persisted its intent before matching. Recovery sold 1.00 of 5.00 shares. A duplicate stayed inert. A stale event and a zero-depth bid were rejected. Three later native IOCs produced zero fills. The next sale for this holding was deferred in its exhausted window, a second holding sold immediately, and a fresh sale in the next window sold the remaining 4.00 shares. Subsequent buys exhausted the 64-entry allowance. The next purchase was refused and a sale still executed. Run `529a4959-beca-44d9-8e2e-8d42f592ec13` ended with 102 approvals, 99 fills, 936.357000 cash, zero reservation and no pending intent. Its HTTP export contained 268,871 bytes.
- Receipt pressure. 515 distinct unsupported observations crossed the legacy lifetime limit over two windows. Two eligible outcomes then filled. A further series of 100,000-character replay payloads reached the ordinary byte ceiling. The run retained 2,088,307 ordinary receipt bytes and 541 total observations. It blocked new entries and replayed omission identities, admitted a distinct same-second sale, handled both holdings and returned the remaining resolved balance once. Seven PostgreSQL/native tests passed in 44.216 seconds.
- Operator and legacy behavior. In Edge, the inspected new run showed its 33/64 entry usage and four-sale allowance. The old run showed its legacy limit and continuing settlement. HTTP draft preview showed the entry, sale, observation and byte limits before activation. In the baseline export the 64 intents, 993.185500 cash and measured five-share position remained unchanged.
- Recovery. The ordinary backup contained 5,362,400 bytes and took 5.733 seconds. SHA-256 was `7587b1e0008d602238192702dd2e96ff9a1dbf478a315dabe95d314d623eb9a6`. A separate database-only restore and content comparison took 14.891 seconds. The source and restored rows matched for 23 runs/configs/financial states, 260 intents/results, 2,402 observations and 3,053 original journal records. Every restored run was paused and unsupervised. Comparison excluded the documented restoration fence fields and appended restoration receipts. The generated clone was removed after inspection.

Raw build, health-related startup and test output is under `/opt/polysia-s8-capacity-qa` in the logs named for the candidate. `tail.py` and `tail.log` hold the baseline case. `p-cap-recovery-d7f.py` and `candidate-d7f-recovery.log` contain the reproducible backup, comparison and cleanup commands and results. The source QA data and both private backups remain available.

The 2 MiB allowance measures ordinary source receipt bodies only. Required management history, journals, polling receipts, other runs and native results also consume storage. Measured backup headroom applies to the qualified store. It does not establish a safe universal run count, lifetime or workspace backup size. Indefinite supervision, real public forward trades, aggregate archive admission and human usability acceptance were outside this controlled test. The next gate is independent testing of the integrated build.

## Qualification after independent review

The independent reviewer found that the saturated path could later match a previously future-dated sale, store a series of future terminal receipts outside the byte allowance, and settle the correct asset using another market or outcome. A subsequent review identified that a far-future timestamp could prolong the ordinary omitted-sale cutoff across identities.

The corrected executable is `6d134e8f95f063bf4b1c4606bb5615bcf022e56b`, installed on the same isolated project with image `sha256:58cbb7187738c9862c501af66d56fb5daae2eb700487a2948fba2ff7b5f0b305`. The SDK resolution producer includes the selected outcome index. A terminal receipt for a held outcome must agree with the asset, condition and binary index, carry a supported payout and lifecycle, and have valid timing before it can settle. Reserved terminal storage is used for an applied resolution. A future sale omitted under saturated capture is fenced in one of 256 hash slots per holding using its source identity and timestamp. Collisions conservatively suppress sales in that slot if their source time falls in its recorded span. The ordinary freshness cutoff remains separate.

The exact command on the extracted candidate was:

```sh
docker compose -p polysia-s8-capacity-qa run --rm --no-deps -T \
  -v "$PWD/tests:/qa:ro" -e POLYSIA_SHADOW_TEST_DB=1 -e PYTHONPATH=/app:/qa \
  app python -m unittest -v test_shadow_capacity test_shadow_sale test_shadow_burst
```

All 19 tests passed in 186.843 s. The same replay that stored 20 future terminal receipts on the deficient version stored zero on the correction. Its quoted redelivery could not sell any of the original 10.00 shares. The wrong condition could not settle them or move the 15.960000 cash. In a separate positive control, an observed sale dated one year in the future followed by 64 omitted sales did not prevent the next eligible sale. The remaining shares then settled against a matching terminal receipt and capital returned once. SDK regressions retained payout challenges both before and after modeled funds returned.

The two trials are recorded in `/opt/polysia-s8-capacity-qa/deficient-d7f.log` and `recheck-6d134e8.log`; `test-6d134e8f95f063bf4b1c4606bb5615bcf022e56b.log` contains the full test output. The backup/restore timings above belong to `d7fdbef`. Independent integration and release decisions remain with the coordinator.

The subsequent corrected-source trial showed that a future timestamp and an altered timestamp for the same economic trade could select different slots. The stable guard now hashes each source ID and each canonical economic alias independently of time. A possible repeat leaves the position intact and declares a coverage gap. The guard retains at most 8,192 bits per holding for its lifetime. There is a conservative false-positive cost. In a deterministic laptop trial against 1,000 distinct control trades, 64 previously omitted future trades occupied 4.58% of bits and excluded zero controls. With 512 omissions, occupancy was 31.45% and 50 controls were excluded. With 1,024 omissions, 271 controls were excluded at 52.75%. With 2,048 omissions, 701 were excluded at 77.61%. The operator warning begins at 1,024 occupied bits (12.5%). A saturated holding may depend on settlement if every eligible sale matches the guard. Other holdings retain their own coverage.
