# Section 8 native execution and later-sale policy

The executor selected bounded reconstruction of a single outcome from PostgreSQL approvals, followed by one native IOC per approval. Existing v1/v2 histories keep their quote model and native receipt identity. A v3 approval freezes the observed executable book levels and the L2_MBP model. The same instrument, cash venue, limit-order normalization and receipt checks serve both paths.

## Route comparison (B4–6)

Helsinki QA used CPython 3.14.10, NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0 in image `polysia-section8-native-qa:e0c634e2f1725f748388061dac398253af916515`. Scripts and unedited receipts are under `/opt/polysia-section8-native-qa` on that host. The equivalent rerun for each of `imports`, `sandbox-fee`, `compare`, `receipts` and `one-sided` uses:

```sh
cd /opt/polysia-section8-native-qa
probe=one-sided
docker run --rm --network none -v "$PWD/$probe.py:/app/probe.py:ro" \
  -v "$PWD/e0c634e2f1725f748388061dac398253af916515/tests/fixtures/shadow-cycle.json:/fixture.json:ro" \
  polysia-section8-native-qa:e0c634e2f1725f748388061dac398253af916515 python /app/probe.py
```

| Probe | Observed result |
| --- | --- |
| Sandbox | The public Polymarket data factory and the simulated-only execution factory constructed a SANDBOX node with an explicit fee model. Its Python node exposes no direct feed-injection method for this retained decision tape. Construction alone establishes neither fills nor crash recovery. |
| Native streaming | On two outcomes, streamed and existing replay matched the same four economic fills (10, 2, 8 and 4 shares), followed by an unfilled IOC. One comparison took 6.809 ms streamed and 91.902 ms reconstructed, with peak RSS 86,180 and 86,792 KiB respectively. These five-intent samples do not establish service throughput. |
| Interrupted stream | Killing after the first fill and reconstructing **all** inputs restored the economic results, ending with 18.30 USD. Starting only at the unacknowledged tail rejected both sales. Three native trade IDs differed between the streaming and existing routes even with equivalent economics. |
| One-sided depth | With only an ask, a BUY for 12 filled 10 at 0.4000. With only a bid, a SELL for 3 filled 2 at 0.3900. Missing executable sides and an empty snapshot produced three zero fills. Native balance 16.78 USD and 8 shares, before modeled product fees. |

SHA-256 of raw `compare.log`, `receipts.log` and `one-sided.log` respectively:

```text
657cbf2019f1b691e859c91f665dba6d0299b53bc55f5002b8fa7c5dc30b017f
f31f6cfd9d46d76322948f2aeab2eeb37c42d61714419932adc0d484095fa0ef
36ae75e665da40e1b2b212f94cb9ce8ea640fc5c07bdeb4a77670f96107c083e
```

The adapter supplies one observed best level per available side, clears the previous snapshot and preserves the existing process-main-thread isolation. The engine owns binary instruments, simulated orders, depth consumption, matching, order state and fills. PostgreSQL owns the run clock and source journal, spending and single-pending-intent fence, inventory attribution, modeled fees, settlement and the atomic posting. An engine cache is insufficient to acknowledge that posting. A separately persistent streaming node would still need these controls and compatibility with historical receipts.

## Single-run candidate (D10–11, E13–16)

Application `820a7e9be8e5732ec4517c7e43785450723fcbe5` on protected base `442a7fd634df64a432436500d27f7a559554566e` was built in the Helsinki project `polysia-v3-core-820a7e9` as image `sha256:11559838bdd9d61ae9c62a7aa25687198c7478954e2ab27eb972b80f3a0501b1`. Its three later-sale and 20 existing cycle tests passed in 9.125 and 16.596 seconds. Each used its own run. Raw commands for the dedicated checkout:

```sh
cd /opt/polysia-v3-core-820a7e9
export COMPOSE_PROJECT_NAME=polysia-v3-core-820a7e9
docker compose build app
docker compose up -d --wait --wait-timeout 90 db
for suite in test_shadow_sale.py test_shadow_cycle.py; do
  docker compose run --rm --no-deps -T -v "$PWD/tests:/app/tests:ro" -e POLYSIA_SHADOW_TEST_DB=1 \
    app python -m unittest discover -s tests -p "$suite" -v
done
```

Controlled public-shaped observations exercised the public run's decision boundary, real PostgreSQL 18.7 and the pinned native matcher. A fixed 10 USD allowance approved 24.75 shares at 0.40 and filled 10. Two later sales of 0.01 leader shares each requested 10 and 8 actual remaining follower shares. Bid depth filled 2 and 3. Modeled settlement of the remaining 5 paid 5 USD. Final cash was 22.8905 USD and cumulative modeled fees were 0.0595 USD. A separate sale expired while pending, kept all 10 shares and allowed a fresh sale to close once. Same-source-time, mismatched outcome, missing transaction, adverse price, missing bid, late observation and repeat entry were recorded without additional spending. A pause blocked new entries and preserved eligible reductions. The public adapter, a naturally occurring forward sale, human experience, shared model changes and release qualification have separate evidence gates. Independent review is pending.

## Measured worker and recovery envelope

Two independent eight-round scheduler windows on the two-vCPU Helsinki host each committed five four-row receipts per run. At the `4252ff5` baseline the SDK transport saw 11 activity calls including one controlled timeout. At `6515705` it saw five shared calls. Variable admission timing skipped the fault slot in the second window. The runs recorded five and six early cadence deferrals respectively. Sampled application memory peaked at 146.3 and 150.4 MiB, database memory at 82.9 and 41.5 MiB. Maximum sampled database sessions were four and two, with zero observed lock waiters. All four accounts ended unsubscribed with zero reserved. No sustained throughput or provider quota claim follows from these windows. On corrected worker `c44f899`, two independent eight-round windows admitted all 16 due polls each. The two runs shared one public request in every round. A source timeout at +30.506/+30.962 seconds was visible on both runs. Four later rounds succeeded, leaving the historical gap visible. Each run ended unsubscribed with seven receipts, 28 rows, zero intents and zero reservations. Within-generation intervals were 10.021–10.335 seconds. The observed windows took 72.871 and 73.262 seconds, with 151.33 MiB maximum sampled app memory and zero sampled lock waiters. The 24-file private evidence manifest has SHA-256 `fd28661129661ee30aecb1700f61dbbce3d088d5eaa5ecc93d847c58d26a34a0`.

On `3f5191b`, a fixed 2.02 USD policy made 33 buys and 31 sells through the native matcher. Its next eligible sale was refused by the 64-intent cap with 5.00 shares still held. The original 65 observations, 64 matched intents, 195 journal entries, 993.185500 USD cash and zero reservation remained inspectable. A 178,811-byte backup took 10.778 seconds and restored in 9.375 seconds to a separate fenced database. The full CLI export was 165,279 bytes. The independent [capacity review](../reviews/section-8-financial.md#capacity-and-identity-on-2e0ae5a) documents the corrected native outcomes. [Public reads and reporting review](../reviews/section-8-financial.md#integrated-public-reads-and-period-reports)
