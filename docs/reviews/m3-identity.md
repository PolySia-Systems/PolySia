# Public trading-wallet lookup

**Verdict** ACCEPT for A09/A10 public identity lookup at `92ef2f9e4d1304e89af6cdfecd3ba96f7d7a9133` relative to `6847c9c11d627e7a2b25b3c9aba0b1c60498f678`. An independent reviewer used a detached checkout and isolated Helsinki deployment. Review shared the host's unrestricted permissions and used no signing credentials.

The reviewer matched five installed module and asset hashes, exercised the pinned SDK 0.21.0 Beacon/UUPS deposit-wallet, Proxy and Safe derivations, and tested unknown addresses and contradictory canonical results. An unrelated public profile returned HTTP 200. Its canonical address alone could not establish the signer. An unknown public address returned 404.

On desktop and 390-pixel Chrome, a delayed first lookup could not replace a later selection. Using a suggestion populated the address and focused the private-label input. The reviewer observed zero writes during this handoff. A temporary outage kept the time-stamped last observation for the same address. Contradictory evidence removed that observation and its action.

The initial version lost the last observation on HTTP 503. The first correction still allowed an older overlapping response to populate the cache after a later definitive 404. On the final build that sequence returned 404 for the newer request, 503 for the stale in-flight request, then 404 on a fresh lookup. No positive cache entry survived. Four wallet unit tests and the installed browser regression passed. The reviewer's separate discovery/explore rerun passed ten checks and skipped one database-dependent test outside its environment.

The public address match does not establish possession, spendable balance or authorization. Existing-account authentication, rejection/expiry/revocation, and financial operation remain open. See [the workflow and source selection](../tasks/m3-account.md).
