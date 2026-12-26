"""Read-only public boards, profile search and a bounded beginner evidence check."""

from datetime import UTC, datetime
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from decimal import Decimal, DecimalException
from typing import NamedTuple

import psycopg
import re
from pydantic import ValidationError

from polysia import perps as perps_provider
from polysia.discovery_models import Comparison

from polymarket.errors import UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity

from polysia import discovery_data as data, discovery_sample, discovery_workspace as store, public_books
from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia.shadow_capacity import entry_capacity, sale_capacity
from polysia.pricing import MAX_AMOUNT, SIZE_PLACES, PriceIssue, number, milliseconds, MAX_DELAY_MS, MAX_INTENTS, executable_price, fee, fixed_entry
from polysia.public_identity import public_trade_key, decimal_text
from polysia.errors import Failure, WorkspaceError

FAMILIES = {"predictions": "overall", "combos": "combos", "perps": None}
PERPS = "Polymarket Perps leaderboard v1"
GAMMA = "Polymarket Gamma public profile search"
SAMPLE = "Polymarket Predictions Data API v2 and CLOB order book"


def perps_row(raw, *, standing=False):
    wallet = raw["account"].lower()
    rank = raw.get("rank") if standing else raw["rank"]
    if not re.fullmatch(r"0x[0-9a-f]{40}", wallet) or (rank is not None and (type(rank) != int or rank < 1)):
        raise ValueError("Invalid Perps identity or rank")
    for field in ("pnl", "notional"):
        if not isinstance(raw[field], str) or not re.fullmatch(r"-?\d{1,32}(?:\.\d{1,64})?", raw[field]):
            raise ValueError("Invalid Perps metric")
    if Decimal(raw["notional"]) < 0:
        raise ValueError("Invalid Perps notional")
    return dict(address=wallet, name=wallet, rank=rank, pnl=raw["pnl"], volume=raw["notional"])


def perps(period, cursor=None, address=None, sort="pnl"):
    if cursor is not None and not re.fullmatch(r"[1-9][0-9]{0,2}", cursor):
        raise WorkspaceError(Failure.INVALID, "Invalid Perps page offset.")
    prefix = ("perps",period,address,sort)
    data.continuation(prefix,cursor)
    offset = int(cursor or 0)
    limit = min(data.PAGE_SIZE, 1000 - offset)

    async def fetch(client):
        params = dict(window=period, sort_by="pnl" if sort=="pnl" else "notional", offset=offset, limit=1 if address else limit)
        if address:
            params["address"] = address
        raw = await perps_provider.public_info(params, path="leaderboard")
        try:
            if raw["window"] != period or raw["sort_by"] != params["sort_by"] or type(raw["total"]) != int or raw["total"] < 0:
                raise ValueError("Perps scope mismatch")
            if type(raw["timestamp"]) != int or not isinstance(raw["entries"], list) or len(raw["entries"]) > limit:
                raise ValueError("Invalid Perps snapshot")
            updated = datetime.fromtimestamp(raw["timestamp"] / 1000, UTC).isoformat()
            if address:
                standing = raw.get("account")
                rows = [perps_row(standing, standing=True)] if standing is not None else []
                if rows and rows[0]["address"] != address:
                    raise ValueError("Perps standing mismatch")
            else:
                rows = [perps_row(entry) for entry in raw["entries"]]
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError, OSError) as error:
            raise UnexpectedResponseError("Incompatible Perps leaderboard") from error
        following = offset + len(rows)
        return dict(rows=rows, provider_at=updated, total=raw["total"],
                    next_cursor=str(following) if not address and rows and following < min(1000, raw["total"]) else None)

    return data.public_read((*prefix,cursor), fetch, source=PERPS, provider="perps")


def standing(family, period, address, category=None):
    if family == "perps":
        return perps(period, address=address)

    if family == "predictions":
        result = data.pnl_standing(address,period,category or "overall")
        rows = [dict(address=address,name=result["name"] or address,rank=result["rank"],
                     pnl=result["pnl"],volume=result["volume"])] if result["available"] else []
        return {key:result[key] for key in ("source","observed_at","stale")} | {"rows":rows}

    async def fetch(client):
        row = await client.get_trader_leaderboard_standing(user=address, category=FAMILIES[family], window=period)
        if row and row.wallet.lower() != address:
            raise UnexpectedResponseError("Standing belongs to another wallet")
        rows = [dict(address=address, rank=row.pnl_rank, name=row.user_name or address,
                     pnl=format(row.pnl,"f"), volume=None)] if row else []
        return dict(rows=rows)

    return data.public_read(("explore-standing", family, period, address), fetch)


def profile_search(term, cursor):
    prefix = ("profile-search",term)
    data.continuation(prefix,cursor)
    async def fetch(client):
        query = client.search(q=term, search_profiles=True, search_tags=False, page_size=data.PAGE_SIZE)
        page = await (query.from_cursor(cursor) if cursor else query).first_page()
        profiles = [dict(address=p.wallet.lower(), name=p.name or p.pseudonym or p.wallet)
                    for group in page.items for p in group.profiles if p.wallet]
        return dict(profiles=profiles, next_cursor=data.page_cursor(page,cursor), depth_limited=page.limit_reached)

    return data.public_read(("profile-search", term, cursor), fetch, source=GAMMA, provider="gamma")


def metric_definitions(family,period,category):
    if family == "perps":
        unit, basis = "USD", "Realized PnL after trading fees and including funding. Excludes unrealized gains."
        volume_unit, volume = "USD notional", "Perps traded notional for this account and calendar window."
    else:
        unit = "USDC"
        basis = ("Lifetime realized PnL." if period=="all" else "Marked equity change net of flows in the provider window.")
        basis += " Includes Combos." if family == "predictions" else " Combos category only."
        volume_unit, volume = ("shares","Wallet share volume over the same provider window.") if family=="predictions" else (
            "unavailable","The Combos category publishes PnL only.")
    if family == "predictions" and category != "overall":
        basis = basis.replace(" Includes Combos.", f" Provider topic: {category}.")
        volume += f" Provider topic: {category}."
    identity = family + ("." + category if category else "")
    return dict(pnl=dict(id=f"{identity}.pnl.{period}.v1",unit=unit,meaning=basis),
                volume=dict(id=f"{identity}.volume.{period}.v1",unit=volume_unit,meaning=volume))


def capture_if_available(evidence, kind):
    try:
        return store.capture(evidence,kind)
    except (psycopg.Error,OSError):
        # Financial writes have a separate owner. The public receipt remains viewable.
        return None


def market_sample(address,policy):
    async def fetch(client):
        # Share only overlapping SDK reads. A completed policy sample can outlive
        # the decision window and must not suppress a new policy's acquisition.
        page, _ = await public_books.public_read(client, "list_activity", user=address, sort_direction="DESC", page_size=10)
        if len(page.items)>10 or any(row.wallet.lower()!=address for row in page.items):
            raise UnexpectedResponseError("Activity includes another participant or exceeds the requested page.")
        sample = dict(sample_size=len(page.items),more=bool(page.next_cursor or page.limit_reached),book=None)
        buy = next((p for p in page.items if isinstance(p,TradeActivity) and p.side=="BUY"),None)
        if buy is None:
            return dict(sample,reason="No supported binary buy in the ten most recent wallet activity rows.")
        trade = dict(transaction=str(buy.transaction_hash),side=str(buy.side),asset=str(buy.asset_id),
                     shares=decimal_text(buy.shares),price=decimal_text(buy.price))
        # A provider Decimal may be negative or outside the bounded plain
        # representation. Reject just that wallet before caching or capturing it.
        for value, maximum in ((trade["price"], Decimal(1)), (trade["shares"], MAX_AMOUNT)):
            if (not isinstance(value, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value)
                    or not 0 < Decimal(value) <= maximum):
                raise UnexpectedResponseError("Invalid sampled trade amount.")
        if not public_trade_key(trade):
            return dict(sample,reason="The participant buy lacks a supported source identity.")
        sample.update(trade,market=buy.title,trade_at=buy.timestamp.isoformat(),
                      condition=buy.condition_id,outcome=buy.outcome,outcome_index=buy.outcome_index)
        # Keep verified levels even if this policy cannot use them. The policy
        # matcher below decides eligibility independently of evidence collection.
        book, issue, _ = await public_books.executable_book(client,buy,allow_one_sided=True)
        if not book:
            return dict(sample,reason=issue or "No verified open order book was available for the sampled buy.")
        if "ask" not in book:
            return dict(sample,observed_levels=book,reason="No ask was quoted for the matched outcome.")
        gross = Decimal(book["ask"])*Decimal(book["minimum"])
        sample["book"] = dict(book,depth=book["ask_size"],at=datetime.fromtimestamp(book["source_ms"]/1000,UTC).isoformat(),
                              minimum_cost=format(gross+fee(gross),"f"))
        return sample

    def reusable(sample):
        levels = sample.get("book") or sample.get("observed_levels") or {}
        return not timing_failures(sample, levels, milliseconds(datetime.now(UTC)))

    return data.public_read(("market-sample", address, policy), fetch, source=SAMPLE,
                            provider="market-sample", reusable=reusable)


def time_at(ms):
    return datetime.fromtimestamp(ms/1000, UTC).isoformat()


def timing_failures(sample, levels, now):
    trade = sample.get("trade_at")
    trade_ms = milliseconds(datetime.fromisoformat(trade)) if trade else None
    source, received = levels.get("source_ms"), levels.get("received_ms")
    failures = []
    for label, stamp in (("Leader trade", trade_ms), ("Quote", source), ("Receipt", received)):
        if stamp is None:
            continue
        age = now-stamp
        if age < 0:
            failures.append(f"{label} timestamp {time_at(stamp)} follows the decision by {-age} ms "
                            f"(age {age} ms, allowed 0 to {MAX_DELAY_MS} ms).")
        elif age > MAX_DELAY_MS:
            failures.append(f"{label} timestamp {time_at(stamp)} expired at {time_at(stamp+MAX_DELAY_MS)} "
                            f"(age {age} ms, allowed 0 to {MAX_DELAY_MS} ms).")
    if received is not None:
        for label, stamp in (("leader trade", trade_ms), ("quote source", source)):
            if stamp is not None and received < stamp:
                failures.append(f"The quote receipt at {time_at(received)} was {stamp-received} ms before the "
                                f"{label} at {time_at(stamp)}. It must arrive at or after the {label} (0 ms minimum).")
        if source is not None and received-source > MAX_DELAY_MS:
            failures.append(f"Quote source to receipt took {received-source} ms (allowed 0 to {MAX_DELAY_MS} ms).")
    return failures


def sampled_comparison(sample, levels):
    """Describe prices and depth from this one matched outcome, including partial books."""
    price = sample.get("price")
    leader = (f"Leader buy · {sample.get('outcome') or 'outcome unavailable'} · {price} USD/share "
              f"at {sample['trade_at']}.") if price and sample.get("trade_at") else "Leader buy unavailable."
    quotes = []
    for side in ("bid", "ask"):
        px, size = levels.get(side), levels.get(side+"_size")
        if px is None:
            quotes.append(f"{side} unavailable")
        else:
            depth = f"{size} shares" if size is not None else "depth unavailable"
            quotes.append(f"{side} {px} USD/share ({depth})")
    ask, bid = levels.get("ask"), levels.get("bid")
    spread = f"{Decimal(ask)-Decimal(bid):f} USD/share" if ask and bid else "unavailable"
    delta = f"{Decimal(ask)-Decimal(price):f} USD/share" if ask and price else "unavailable"
    book = "Sampled follower book · " + " · ".join(quotes) + "."
    if levels.get("source_ms") is not None:
        book += f" Quote time {time_at(levels['source_ms'])}."
    if levels.get("minimum") is not None:
        book += f" Order minimum {levels['minimum']} shares."
    return [leader, book, f"Bid–ask spread {spread}. Ask minus leader {delta}. Allowed increase 0 USD/share."]


class Decision(NamedTuple):
    status: str
    reason: str
    quote: dict | None
    code: str
    primary: str


def evaluate_sample(sample,entry,policy,now):
    """Decide once and record the facts available at that decision, including rejected quotes."""
    levels = sample.get("book") or sample.get("observed_levels") or {}
    failures = timing_failures(sample, levels, now)
    if sample["stale"]:
        failures.insert(0, "A cached quote cannot establish a current match.")
    if not sample["book"]:
        failures.insert(0, sample.get("reason") or "No matched ask book was available.")
    missing = not sample.get("trade_at") or any(levels.get(k) is None for k in ("source_ms", "received_ms"))
    if missing and sample["book"]:
        failures.insert(0, "A required trade, source or receipt clock is unavailable.")
    if failures:
        status, reason, quote = "insufficient_evidence", "\n".join(failures), None
        primary = failures[0]
        code = ("missing_book" if not sample["book"] else "missing_clock" if missing else
                "stale" if sample["stale"] else "invalid_timing")
    else:
        try:
            status, reason, quote, code = assess_entry(sample,entry,policy,now)
        except (ValueError, DecimalException):
            status, reason, quote, code = ("insufficient_evidence", "Unsupported price, increment or depth.",
                                          None, "unsupported_precision")
        primary = reason
    facts = [reason, *sampled_comparison(sample, levels)]
    if quote is None:
        facts.append("Modeled entry fee unavailable for a qualifying order.")
    facts.append(f"Assessed at {time_at(now)}.")
    return Decision(status, "\n".join(facts), quote, code, primary)


def assess_entry(sample,entry,policy,now):
    number(sample["shares"])
    book = sample["book"]
    trade_ms = milliseconds(datetime.fromisoformat(sample["trade_at"]))
    limit,reason = executable_price(dict(side="BUY",received_ms=now,source_ms=trade_ms,price=sample["price"]),
                                    book,one_sided=policy=="exit_on_later_sale")
    quote_at = time_at(book["source_ms"])
    if reason is PriceIssue.ADVERSE:
        return "no_match", "The sampled ask exceeded the leader's buy price.", None, "adverse"
    if reason:
        return "insufficient_evidence", str(reason), None, reason.name.lower()
    minimum = number(book["minimum"], places=SIZE_PLACES, zero=True)
    depth = number(book["depth"], places=SIZE_PLACES, zero=True)
    if not minimum or not depth:
        return "insufficient_evidence", "Missing positive executable depth or order minimum.", None, "depth"
    size,reserve = fixed_entry(Decimal(entry),limit)
    if size < minimum:
        return "no_match", (f"At the {limit} USD/share ask at {quote_at}, the {entry} USD allowance covers "
                            f"{size} shares after rounding and the assumed Shadow fee. "
                            f"The market requires at least {book['minimum']} shares."), None, "minimum"
    if depth < minimum:
        return "no_match", (f"At {quote_at}, the {limit} USD/share ask offered {book['depth']} shares. "
                            f"The shortlist requires visible depth of at least {book['minimum']} shares. "
                            f"The policy requests {size} shares. An eligible Shadow order of that size "
                            "could fill partially at the visible ask."), None, "insufficient_depth"
    gross = size * limit
    quote = dict(ask_usd_per_share=format(limit, "f"), source_at=quote_at, requested_shares=format(size, "f"),
                 gross_usd=format(gross, "f"), assumed_fee_usd=format(reserve-gross, "f"),
                 reserve_usd=format(reserve, "f"), minimum_shares=book["minimum"], ask_depth_shares=book["depth"])
    return "observed_fit", (f"The {entry} USD allowance requests {size} shares after rounding, "
                            f"for {gross:f} USD plus a {reserve-gross:f} USD assumed Shadow fee, reserving {reserve:f} USD. "
                            "The actual fill can be smaller or absent."), quote, "fit"


def shortlist(body: Comparison | dict, *, illustrations=False, advice=None):
    if not isinstance(body, Comparison):
        try:
            body = Comparison.model_validate(body)
        except ValidationError as error:
            field = error.errors(include_input=False)[0]["loc"]
            if field and field[0] == "addresses":
                message = ("Enter a wallet address beginning with 0x and containing 40 hexadecimal digits."
                           if len(field) > 1 else "Choose one to three Predictions wallets for this comparison.")
            elif field and field[0] in ("entry_usd", "budget_usd"):
                label = "budget" if field[0] == "budget_usd" else "per-entry allowance"
                message = f"Enter {label} as a positive dollar amount with up to two decimal places."
            elif field and field[0] != "policy":
                message = "Supply the explicit research list, exact budget, entry allowance and holding policy."
            else:
                message = "Choose a supported holding policy and an entry within the stated budget."
            raise WorkspaceError(Failure.INVALID, message) from None
    addresses = body.addresses
    budget, entry, policy = body.budget_usd, body.entry_usd, body.policy
    approvals = sale_capacity()["entry_intents"] if policy == EXIT_ON_LATER_SALE else MAX_INTENTS
    capacity = entry_capacity("initial_budget", budget, entry, approvals)

    def check(address):
        try:
            sample = market_sample(address,policy)
        except WorkspaceError as error:
            return dict(address=address,status="insufficient_evidence",reason=str(error),primary_reason=str(error),reason_code="invalid" if error.kind is Failure.INCOMPATIBLE else "unavailable",
                        sample=None,observation_id=None,projection=None,
                        entry_quote=None)
        now = milliseconds(datetime.now(UTC))
        status,reason,quote,code,primary = evaluate_sample(sample,entry,policy,now)
        if quote:
            reason += (f"\nThe initial {budget} USD budget covers {capacity['full_allowance_entries']} full "
                       f"{entry} USD allowances before cash returns, subject to {approvals} entry approvals "
                       "and a distinct eligible opportunity for each.")
        decision = dict(family="predictions", address=address, policy=policy, budget_usd=budget, entry_usd=entry,
                        status=status, reason=reason, primary_reason=primary, reason_code=code, decision_ms=now,
                        rule_version="shadow-fixed-entry.v1", age_limit_ms=MAX_DELAY_MS, currency="USD",
                        source_id="predictions_activity_clob", source_version=2, source=sample.get("source", SAMPLE),
                        observed_at=sample.get("observed_at"), market=sample.get("market"),
                        minimum_cost=(sample.get("book") or {}).get("minimum_cost"), sample=sample, entry_quote=quote)
        if advice:
            decision["suggestion"] = advice(decision)
        captured = capture_if_available(decision, "budget")
        projection = dict(decision, observation_id=captured) if captured else None
        if not captured:
            status, code, quote = "insufficient_evidence", "not_retained", None
            reason = primary = "The sampled decision could not be recorded. Retry after workspace recovery."
        return dict(address=address,status=status,reason=reason,primary_reason=primary,reason_code=code,
                    sample=sample,observation_id=captured,entry_quote=quote,projection=projection)

    with ThreadPoolExecutor(max_workers=len(addresses)) as pool:
        pending = [pool.submit(copy_context().run, check, address) for address in addresses]
        results = [task.result() for task in pending]
    if not illustrations:
        for result in results:
            result.pop("entry_quote")
    return dict(budget_usd=budget,entry_usd=entry,policy=policy,considered=len(results),
                **({"entry_capacity": capacity} if illustrations else {}),
                universe="Only the explicitly selected Predictions wallets, in selection order. Other wallets were not assessed.",
                eligible=sum(r["status"]=="observed_fit" for r in results),excluded=sum(r["status"]=="no_match" for r in results),
                unknown=sum(r["status"]=="insufficient_evidence" for r in results),results=results)


def ranking_scope(family, period, category, sort):
    if category is None:
        category = FAMILIES[family]
    if family == "combos" and sort != "pnl":
        raise WorkspaceError(Failure.INVALID, "The requested ranking metric is unavailable for this family.")
    if (family == "predictions" and category not in data.PREDICTION_CATEGORIES
            or family != "predictions" and category != FAMILIES[family]):
        raise WorkspaceError(Failure.INVALID, "Choose a supported provider category for this instrument.")
    source = dict(source_id="perps_leaderboard", source_version=1) if family == "perps" else data.STANDING_SOURCE
    return dict(**source, family=family, category=category, period=period, sort=sort,
                definitions=metric_definitions(family, period, category))


def sample_projection(page, frame, cursor=None):
    order, index = "seed", 1
    if cursor:
        revision, order, number_text = cursor.split(":")
        if revision != frame["revision"]:
            raise WorkspaceError(Failure.CONFLICT, "The sample changed. Reopen the search before continuing.")
        index = int(number_text)
    rows = discovery_sample.ordered_buyers(frame, order)
    offset = (index-1)*data.PAGE_SIZE
    if offset and offset >= len(rows):
        raise WorkspaceError(Failure.CONFLICT, "This page is outside the retained sample.")
    leaders = page["rows"][:data.PAGE_SIZE] if index == 1 and order == "seed" else []
    ranked = dict(ranking_scope("predictions","all","overall","pnl"), rows=leaders,
                  observed_at=page["observed_at"], stale=False, source=page["source"],
                  provider_at=None, total=None, next_cursor=None,
                  coverage="First all-time PnL entries from the sampled board.")
    return dict(revision=frame["revision"],basis=frame["basis"],ranked=ranked,
                window=dict(order=order,page=index,total=len(rows)), buyers=rows[offset:offset+data.PAGE_SIZE])


def wallet(family, period, address, category=None, discovery=None, *, resolve=None):
    scope = ranking_scope(family, period, category, "pnl")
    category = scope["category"]
    if discovery and (family, period, category) != ("predictions","all","overall"):
        raise WorkspaceError(Failure.INVALID, "Choose the original Predictions search scope.")
    origin = discovery_sample.evidence(resolve(discovery) if resolve else None, discovery, address) if discovery else None
    page = standing(family,period,address,category)
    row = page["rows"][0] if page["rows"] else dict(address=address,name=address,rank=None,pnl=None,volume=None)
    evidence = dict(scope, **row, source=page["source"],observed_at=page["observed_at"],provider_at=page.get("provider_at"),
                    stale=page["stale"],standing_available=bool(page["rows"]),standing_stale=page["stale"],
                    standing_observed_at=page["observed_at"],standing_scope=dict(family=family,category=category,metric="pnl_rank"))
    if origin:
        evidence["discovery"] = origin
    token = None if page["stale"] else capture_if_available(evidence,"standing")
    coverage = "Official wallet standing." if page["rows"] else "No standing returned for this wallet and period."
    if token is None:
        coverage += " Saving requires a fresh recorded observation."
    return dict(scope,rows=page["rows"],source=page["source"],observed_at=page["observed_at"],stale=page["stale"],
                address=address,observation_id=token,projection=dict(evidence, observation_id=token) if token else None,coverage=coverage,provider_at=page.get("provider_at"),total=page.get("total"))


def board(family, period="week", sort="pnl", category=None, cursor=None):
    scope = ranking_scope(family, period, category, sort)
    category = scope["category"]
    page = (perps(period,cursor,sort=sort) if family=="perps"
            else data.leaderboard(period,cursor,category=category,sort=sort))
    rows = [dict(row,volume=None) for row in page["rows"]] if family=="combos" else page["rows"]
    coverage = "Top 1,000 accounts are browseable. Address lookup may reach beyond that ceiling." if family=="perps" else "One official ranking page. The total population is unknown."
    return dict(scope,rows=rows,next_cursor=page.get("next_cursor"),provider_at=page.get("provider_at"),total=page.get("total"),
                coverage=coverage,**{k:page[k] for k in ("source","observed_at","stale")})
