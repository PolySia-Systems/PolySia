# Two saved strategies on one simulated account

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/m5-joint-shadow.md) for its disposition and [project state](../project-state.md) for active assignments.

Base `218e5af1ec916d52f02585e97770d5b3f42d24f1`, branch `codex/joint-shadow`. Master Plan 2.0 A05 shared simulated capital and liquidity, A14 bounded replay and scoped entry pause, A16 attributable financial evidence. The coordinator and executor adopted design revision 1 before implementation. The finite outcome is two saved v1 revisions on an explicitly funded *hypothetical* Predictions replay. Public supervision, live execution, sales-based v2, marked performance and period export for a joint account are outside this packet. Independent review owns acceptance. The investigation allowance is 90 minutes with a 30-minute checkpoint.

## Run a joint replay

Save two hold-through-resolution drafts in the workspace. They can follow the same or different leaders. Choose their current UUIDs and revisions, a replay UUID and one starting cash amount in simulated USD. Prepare a finite JSON array using the existing [replay format](../../tests/fixtures/shadow-cycle.json) with leaders matching the drafts. Caller-provided observations are labeled replay evidence. Start snapshots the drafts and tape. There is no public call or worker subscription.

```sh
python3 tools/ops.py shadow joint start "$REPLAY" --draft "$DRAFT_A" 1 --draft "$DRAFT_B" 1 --cash 20.00 --start-ms 1800000000000 < tape.json
python3 tools/ops.py shadow joint step "$REPLAY"
python3 tools/ops.py shadow joint export "$REPLAY"
python3 tools/ops.py shadow joint pause "$REPLAY" "$DRAFT_A"
python3 tools/ops.py shadow joint resume "$REPLAY" "$DRAFT_A"
python3 tools/ops.py shadow joint run "$REPLAY" > joint-result.json
```

`step` persists one replay decision or completes a previously committed IOC. `run` advances the remaining tape. Concurrent invocations share a PostgreSQL row lock. After a crash, inspect the pending reservation with `export` and continue with `step` or `run`. Starting the same replay UUID with the same canonical tape, draft revisions and capital retrieves the existing account. A conflicting request fails. The frozen config names the replay model and contains a SHA-256 digest covering both draft snapshots, account limits, canonical tape and scheduling policy. Unsupported legacy models and snapshot digest mismatches remain inspectable and block further simulation. An intentionally different account needs a new UUID. `export` returns the full account at one committed row version. A restored account holds its cursor and reservation until an operator inspects it and runs `shadow joint release "$REPLAY"`. Each member retains its prior pause.

## Execution and evidence

- Up to 64 recorded observations or 256 KiB are accepted. Exact duplicate source records collapse. Conflicting identities and conflicting source-time book facts fail. The immutable tape is ordered by receiver time. At equal receipt time, terminal and clock evidence precede entries. Competing buys use ascending draft UUID, then leader and source ID. Source timestamps qualify freshness and never move a later receipt ahead of an earlier one.
- The coordinator reuses the saved policy's fixed entry, market minimum, tick, 30-second delay, 1% assumed fee and hold-through-resolution rules. Each draft's simulated budget is a spending ceiling. Shared spendable cash comes from the explicit `--cash` amount. A full fixed entry must fit both ceilings to be admitted. Expected maximum cost is reserved before matching. The executable remainder of a partially filled IOC is canceled. Confirmed fills debit actual gross plus the fee once, with unused cash released and residual ask shares available to the next eligible claim.
- The pinned Nautilus cash matcher validates the normalized single BUY IOC against the saved executable quote. Each invocation sees only the residual ask shares for this asset, book source timestamp and side. At decision time all books received by that time for the asset compete by source timestamp regardless of which leader observation carried them. A repeated snapshot keeps its earliest receipt and remaining shares. A different snapshot generated strictly after the prior fill can supply new liquidity. A later delivery of a different snapshot generated before or at the last fill cannot establish replenishment and is skipped. The product ledger owns the reservation, per-draft shares, attributed fees and shared cash. Each matched journal record gives available ask shares and shared cash before and after the IOC. Source facts, intent, order size, fill price and quantity are inspectable. Settled payouts reenter shared cash and the owning strategy's allocation after the modeled 60-second delay on a qualifying clock observation.
- Pausing one draft suppresses its unsent BUY and frees its reservation. Other drafts and settlement continue. Resuming starts its entry window after the current replay clock. Entry-control transitions record the member, clock and cursor. After 128 transitions new resumes are refused and pausing remains available. Zero adverse price deviation, top-of-book depth and assumed fees bound the results. A contradictory terminal payout or late terminal evidence predating a position stops the immutable tape for inspection. Open shares are unmarked.

## Qualification

Use the pinned Linux Compose release on Helsinki with a dedicated database. The native engine and PostgreSQL are required. No test creates trading authority.

```sh
export POLYSIA_PROJECT=polysia-joint-qa
python3 tools/ops.py setup
docker compose run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest discover -s tests -p test_joint_shadow.py -v
docker compose run --rm --no-deps -T -e POLYSIA_SHADOW_TEST_DB=1 -v "$PWD/tests:/app/tests:ro" app python -m unittest discover -s tests -p test_shadow_cycle.py -v
python3 tests/joint_recovery.py
```

The operator drill uses the normal CLI, restarts its dedicated database with a pending order, takes a private backup, restores into a generated isolated database, checks the hold, releases the clone and compares all economic results against the source. It removes its generated clone. The source retains its funded-only-in-simulation fixture for review.


### Executor results

Candidate `718da68a188b8be6ff04d7b1ad4afdfb97a7c93b` ran from its `git archive` tree at `/opt/polysia-joint-qa/718da68a188b8be6ff04d7b1ad4afdfb97a7c93b`. Environment was Ubuntu x86_64, CPython 3.14.10, PostgreSQL 18.7, NautilusTrader 2.0.0rc10, psycopg 3.3.9, polymarket-client 0.21.0 and application image `sha256:dd5fbe7b1e4ea3d42e48c5defeea52803ccad3d33165b4502c55beb9cdda17b9`. Laptop used Windows, Codex CLI 0.147.0 and Python 3.14.10. The normal qualification commands above ran in the candidate directory.

| Scope | Observation | Raw file and SHA-256 |
| --- | --- | --- |
| A05, A14, A16 | Seven joint integration cases passed in 3.638s. A five-share ask gave four then one shares despite duplicate input, a failed post-match SQL transaction and concurrent recovery. Later quote receipts produced zero outdated-price fills; only post-fill source snapshots admitted replenishment. Two control cycles remained attributable. | `joint-test.log` · `e281e94de248d48a2762821a9844d331131f78d3ef54d0dff87668deab8afc99` |
| Independent-run regression | All 13 existing Shadow cases passed in 9.040s. | `independent-test.log` · `b76bf8b86f5dfca1cb8b6daa92363637914fdc25e7cc434aa4da3a875b990654` |
| A05/A16 recovery | Real operator commands and DB restart preserved the pending reservation. A new restore required release, then both accounts posted identical fills, USD 0.025000 fees and USD 1.515000 spendable. Replay UUID `335ec61f-2a19-42cd-a092-a75bfb784427`; archive SHA-256 `424c54f806953dca072388be56d15abf69d3b7dc4c305297f4d9a12c46b4595c`. | `recovery.log` · `470e012046dc4b1ffb7cc7099275cfc32990b7d6cc0f9175e3ba09dbb7bc01c1` |

The previous candidate accepted a superseded quote attached to a later decision, which overstated joint liquidity. Independent review identified that failure. The corrected candidate replays on the shared market receipt clock and has regression coverage for the failing quote sequences. Distinct market snapshots cannot establish added depth if their source timestamp predates or equals the last simulated fill.

Legacy recovery used `python3 tools/maintenance.py restore /opt/polysia-joint-qa/private/pre-joint-01.sql --sha256 d745ef3260e359fb954b99fac5ee3e0b7a2c7ba49e41cc7fd4f7bb5639845865` on code candidate `837853343472b9f96131551e6732c72dc05a7155`, whose maintenance code is identical to the final executable candidate. That database-only restore succeeded and its generated project was removed. Source QA databases are stopped, with their volumes and local logs retained. No supervised joint worker exists. Final independent verdict and integration belong to the coordinator.
