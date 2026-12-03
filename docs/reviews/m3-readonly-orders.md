# Deposit-wallet open-order observation

This record preserves qualification of the retired Windows utility. The current [account authorization decision](../tasks/m3-account.md#existing-account-authorization) defines owner onboarding and the private access criteria.

The bounded A09 operator workflow uses one public signer, its previously identified deposit wallet and one dedicated read-only credential. All credential handling runs on the Windows laptop. The checkout base was `481327d022336568d1c3bb23ac371323ddab60ce`; candidate `79fd9c4e0a9333f0d911b5614455185d8832e0bd` includes the protected owner handoff. [Historical operator instructions at protected revision 8c9f9a7](https://github.com/PolySia-Systems/PolySia/blob/8c9f9a7/docs/tasks/m3-account.md#windows-operator-observation-of-deposit-wallet-open-orders)

**Independent verdict:** ACCEPT for the bounded A09/A19 Windows tools at `79fd9c4e0a9333f0d911b5614455185d8832e0bd`. In a separate Windows session the reviewer exercised the actual masked console prompt, CurrentUser DPAPI, address binding and ACLs. Thirteen controlled private-response cases used real HTTP serialization with a synthetic transport. Six local identity failures prevented credential use. The reviewer reran all seven repository tests and observed the credential-free production 401. The earlier argument parser echoed a misplaced fake credential. The reviewed parser rejected both malformed invocations with constant diagnostics and preserved help.

The executor ran `python -m unittest discover -s tests -p test_readonly_orders.py -v` on Windows with CPython 3.14.10. All seven tests passed. A generated disposable value was protected and unprotected through real CurrentUser DPAPI in a temporary restricted directory. A second setup preserved the original file. Changing the signer reference prevented decryption. Six portable tests exercised paginated receipts, private transport, error redaction and the local identity gate. Linux CI at the reviewed revision ran that portable subset. Native Windows DPAPI evidence comes from the laptop.

A direct HTTPS GET to the documented CLOB route with no authorization header returned 401 on the laptop. The coordinator separately checked the intended public signer and deposit-wallet association using the current installed resolver and verified access on the local reference files. The dedicated owner key was absent. Positive authentication on the intended account, key expiry and provider revocation remain unverified. The read-only tool cannot issue or revoke credentials. The credential-free venue control can be repeated without printing a response body:

```powershell
python -c "from http.client import HTTPSConnection; c=HTTPSConnection('clob.polymarket.com',timeout=10); c.request('GET','/data/wallet-open-orders'); print(c.getresponse().status); c.close()"
```
