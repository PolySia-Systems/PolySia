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

A09 is partial pending demonstrated existing-account authentication and full account management. Multiple public wallet reports can be inspected separately. No aggregate spendable balance or live grant is claimed. M4 depends on independently qualified execution software and explicit separate financial authority.
