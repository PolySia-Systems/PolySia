# Watched-wallet public position overview

**Independent verdict.** ACCEPT for the bounded A09/A10 public position overview at `9bfe05f826f342aa70443f42ca6719af28b5b69f`. The reviewer exercised five unrelated public wallets in a separate Helsinki namespace. The first group showed four of five wallets. The next group reused eligible values and returned five of five with a recomputed 528,237.4905 USDC. Renaming a bookmark preserved its counting identity. The reviewer reran six backend cases and two installed Chrome journeys and inspected the narrow real-data render. Host permissions were shared. Neither namespace held application credentials.

**Owner journey.** Open Wallets and choose **Read position values**. Each read requests at most four distinct watched trading addresses from the pinned SDK. **Next group** and **Previous group** select another batch. The API rechecks membership after the reads and can reuse observations for other saved wallets for 60 seconds. It gives the exact USDC amount, covered count, read-time span and individual evidence status. Expiry labels the last report. Missing, stale, deferred and incompatible values are excluded from the current subtotal. A confirmed zero can contribute. A service interruption retains last relevant evidence, and removing or switching identities fences late results.

**Installed checks.** Laptop development, Helsinki loopback in an isolated Shadow project, CPython 3.14.10, PostgreSQL 18.7 and polymarket-client 0.21.0. Two unrelated public samples returned 60,222.1692 and 404,950.492 USDC, a 465,172.6612 USDC total. The read receipts were 23:10:49 and 23:10:53 UTC on 2026-12-02. The 320px document width was 320px. Desktop and mobile captures include partial and unavailable states. Candidate `74298fd18537b4642543290f31978e5dca5b7a1b` integrated protected `577b0e7` with unchanged wallet product source. All ten SDK, identity and PostgreSQL cases passed in 2.200 s. Six installed Edge journeys passed in 17.1 s.

The database and browser checks use the repository's existing harness. Run the following in a disposable initialized namespace. For the live first account journey the provider must supply a public board participant.

```sh
docker compose --project-name polysia-watch-overview run --rm --no-deps -T \
  -e POLYSIA_TEST_DATABASE=1 -v "$PWD/tests:/app/tests:ro" app \
  python -m unittest -v tests.test_watch_overview tests.test_wallet_identity
cd tests/browser
npm ci --ignore-scripts --no-audit
POLYSIA_TEST_URL=http://127.0.0.1:19874 npm test -- watch-overview.spec.js wallet-lookup.spec.js accounts.spec.js
```

These public position values span separate wallet reads. The provider supplies no common mark time. Spendable cash, equity, flows, costs, performance, authenticated ownership and trading authority remain outside this public measure. Large lists may require several passes to obtain overlap within the freshness window.
