# M3 account connection

The initial deliverable is a private watch list for public Predictions holdings. Its address anchor is the provider's trading wallet on Polygon. The local watch record keeps a stable ID on rename and a visible access level. A watch carries no ownership claim or signing grant. Positions and portfolio valuation have independent freshness and failure states. Spendable cash and open private orders are unknown.

## Existing-account authorization

The installed polymarket-client 0.21.0 public client supports list_positions and get_portfolio_value by trading wallet address. Each returned wallet is checked. These requests require no API key. An API-only profile or builder address does not establish a funded wallet or signer relationship. [Public client at the installed tag](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/clients/async_public.py)

The same SDK's session-key grant flow specifically addresses Deposit Wallets and can require a Builder or Relayer credential plus an owner signature. Scopes are venue-level, default to ALL when omitted, and authorization can have on-chain effects. Neither that grant nor an exported signer establishes a supported login flow for an arbitrary existing embedded wallet. Actual provider identity, wallet type, original account access and permitted scope must be established before choosing a signing route. [Pinned secure client](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/clients/secure.py)

The supported watch screen accepts a public trading address and label. It has no password, key, API-secret or signing input. Keep any later approved credentials in an operator-controlled secret store outside the checkout. Supply only a secret reference to a dedicated authorized process. Limit reads to that process and avoid passing values via argv, logs, attachments or repository files. A compromised signer requires provider-assisted replacement or a securely established replacement account before live authority. Rotation, linking the actual account, rejection, expiry and provider revocation require evidence from the intended owner and provider. Public watch removal only deletes a local bookmark.

## Public identity lookup

**Wallets → Find a trading wallet** accepts a public signer or profile address. It uses the official Gamma public-profile method. When the returned trading wallet is different, it looks up the returned address as well and verifies both results refer to the same canonical wallet. The pinned SDK's pure Polygon address derivation can identify the wallet format from the signer. Unknown matches and profiles supplied directly retain unknown signer capability. Saving the result is a separate, local bookmark action. [Official API contract](https://docs.polymarket.com/api-reference/profiles/get-public-profile-by-wallet-address) · [SDK classifier at the installed revision](https://github.com/Polymarket/py-sdk/blob/b93b8ab4ffcd0de28228f40fe1430309ab74e987/src/polymarket/_internal/wallet.py)

The separate experimental 1.0.0-rc1 SDK supplies an ownership-challenge call and session credentials. Completing it requires a supported signer and authorized session on the intended account. No evidence currently establishes a cross-app signer connection for every embedded wallet. The released SDK remains the project baseline. No credential migration or signed challenge occurs during a public lookup. [Upstream ownership flow](https://github.com/Polymarket/py-sdk/blob/045692b5b01ff2164587f3c382efc3c6875c937f/src/polymarket/clients/async_public.py)

## Acceptance

### Windows operator observation of deposit-wallet open orders

This laptop-only tool observes one deposit wallet's currently visible open orders. First connect the existing PolySia SSH tunnel on port 18765. In the operator's restricted `%LOCALAPPDATA%\PolySia\private` directory, retain the existing `account.json` with its `trading_wallet` and `label`. Create an adjacent `owner-signer.json` with one public field, `{"signer":"0x…"}`, using the actual public wallet-owner signer address. The directory and files must be owned by the current user or SYSTEM, with file access restricted to those identities.

Run these commands locally with CPython 3.14 from the reviewed checkout. The first prompts with input hidden for one already-issued, dedicated CLOB read-only key. Enter it in the console itself. The command creates `clob-readonly.dpapi` with Windows CurrentUser protection and binds it to both local public addresses. If the file exists, it preserves it. To switch keys, preserve the old encrypted file separately in the restricted directory and rerun setup. Local file removal or replacement has no effect on provider authorization.

```powershell
python tools/readonly_orders.py store
python tools/readonly_orders.py observe
```

The observer checks the Shadow workspace identity and the existing Gamma signer lookup before decrypting. It accepts a matching deposit wallet observed within 60 seconds with a fresh provider status. It then sends a direct HTTPS GET to the single official wallet-open-orders route, with the read-only key and public signer address. An empty page may have a continuation. The observer follows at most four pages, counting distinct order IDs whose maker matches the local wallet. The receipt contains timestamps, coverage, reason, verified page count and observed count. It omits order IDs, markets, prices, sizes, cursors, addresses and credential material. The count describes observations during pagination. A complete empty read has no returned maker evidence. A partial read can have zero observations while later pages remain unknown. HTTP rejection, a repeated cursor, a malformed reply and a wallet mismatch are distinguishable. Use the exit status to distinguish a complete observation from an incomplete attempt. [Official read-only header, response and cursor contract](https://docs.polymarket.com/api-reference/trade/get-wallet-open-orders)

The installed public SDK resolver supplies the canonical wallet and pure wallet-type derivation. The standalone observer uses the documented read-only HTTP option to avoid requiring any signer or L2 credentials. The credential stays in the Windows operator process. Hosted PolySia services only receive the public signer lookup. Authenticating with the intended owner's key, and demonstrating actual provider expiry and revocation, require separate evidence.

A09 is partial pending demonstrated existing-account authentication and full account management. Multiple public wallet reports can be inspected separately. No aggregate spendable balance or live grant is claimed. M4 depends on independently qualified execution software and explicit separate financial authority.
