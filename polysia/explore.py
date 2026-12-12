"""Read-only public boards, profile search and a bounded beginner evidence check."""

from datetime import UTC, datetime
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import psycopg
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import urlencode

from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity

from polysia import discovery_data as data, discovery_schema as store, shadow_public
from polysia.strategy_policy import EXIT_ON_LATER_SALE, EXIT_POLICIES
from polysia.shadow_capacity import entry_capacity, sale_capacity
from polysia.shadow_cycle import MAX_DELAY_MS, MAX_INTENTS, executable_price, fee, fixed_entry
from polysia.public_identity import public_trade_key
from polysia.discovery_detail import public_detail
from polysia.workspace_http import WorkspaceError

ROUTES = dict.fromkeys(("explore-board", "explore-wallet", "explore-search", "explore-detail"), "GET")
FAMILIES = {"predictions": "overall", "combos": "combos", "perps": None}
PERPS = "Polymarket Perps leaderboard v1"
GAMMA = "Polymarket Gamma public profile search"
SAMPLE = "Polymarket Predictions Data API v2 and CLOB order book"


def perps_get(params, *, path="leaderboard"):
    # The pinned SDK has no Perps leaderboard method. Only this public GET is supported.
    connection = HTTPSConnection("api.perpetuals.polymarket.com", timeout=5)
    try:
        connection.request("GET", "/v1/info/" + path + "?" + urlencode(params))
        response = connection.getresponse()
        if response.status == 429:
            raise RateLimitError("Perps rate limit")
        if response.status >= 500:
            raise TransportError("Perps service unavailable")
        if response.status != 200:
            raise UnexpectedResponseError("Public Perps query rejected")
        body = response.read(1048577)
        if len(body) > 1048576:
            raise UnexpectedResponseError("Oversized Perps response")
        return json.loads(body)
    except (OSError, HTTPException) as error:
        raise TransportError("Perps read failed") from error
    except (ValueError, RecursionError) as error:
        raise UnexpectedResponseError("Invalid Perps document") from error
    finally:
        connection.close()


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
        raise WorkspaceError(400, "Invalid Perps page offset.")
    prefix = ("perps",period,address,sort)
    data.continuation(prefix,cursor)
    offset = int(cursor or 0)
    limit = min(data.PAGE_SIZE, 1000 - offset)

    async def fetch(client):
        params = dict(window=period, sort_by="pnl" if sort=="pnl" else "notional", offset=offset, limit=1 if address else limit)
        if address:
            params["address"] = address
        raw = perps_get(params)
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
        page, _ = await shadow_public.public_read(client, "list_activity", user=address, sort_direction="DESC", page_size=10)
        if len(page.items)>10 or any(row.wallet.lower()!=address for row in page.items):
            raise UnexpectedResponseError("Activity includes another participant or exceeds the requested page.")
        sample = dict(sample_size=len(page.items),more=bool(page.next_cursor or page.limit_reached),book=None)
        buy = next((p for p in page.items if isinstance(p,TradeActivity) and p.side=="BUY"),None)
        if buy is None:
            return dict(sample,reason="No supported binary buy in the ten most recent wallet activity rows.")
        trade = dict(transaction=str(buy.transaction_hash),side=str(buy.side),asset=str(buy.asset_id),
                     shares=format(buy.shares,"f"),price=format(buy.price,"f"))
        if not public_trade_key(trade):
            return dict(sample,reason="The participant buy lacks a supported source identity.")
        sample.update(trade,market=buy.title,trade_at=buy.timestamp.isoformat(),
                      condition=buy.condition_id,outcome=buy.outcome,outcome_index=buy.outcome_index)
        # Keep verified levels even if this policy cannot use them. The policy
        # matcher below decides eligibility independently of evidence collection.
        book,issue = await shadow_public.executable_book(client,buy,allow_one_sided=True)
        if not book:
            return dict(sample,reason=issue or "No verified open order book was available for the sampled buy.")
        if "ask" not in book:
            return dict(sample,observed_levels=book,reason="No ask was quoted for the matched outcome.")
        gross = Decimal(book["ask"])*Decimal(book["minimum"])
        sample["book"] = dict(book,depth=book["ask_size"],at=datetime.fromtimestamp(book["source_ms"]/1000,UTC).isoformat(),
                              minimum_cost=format(gross+fee(gross),"f"))
        return sample

    return data.public_read(("market-sample",address,policy),fetch,source=SAMPLE,provider="market-sample")


def time_at(ms):
    return datetime.fromtimestamp(ms/1000, UTC).isoformat()


def timing_failures(sample, levels, now):
    trade = sample.get("trade_at")
    trade_ms = int(datetime.fromisoformat(trade).timestamp()*1000) if trade else None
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


def evaluate_sample(sample,entry,policy,now):
    """Decide once and record the facts available at that decision, including rejected quotes."""
    levels = sample.get("book") or sample.get("observed_levels") or {}
    failures = timing_failures(sample, levels, now)
    if sample["stale"]:
        failures.insert(0, "A cached quote cannot establish a current match.")
    if not sample["book"]:
        failures.insert(0, sample.get("reason") or "No matched ask book was available.")
    if failures:
        status, reason, quote = "insufficient_evidence", "\n".join(failures), None
    else:
        status, reason, quote = assess_entry(sample,entry,policy,now)
    facts = [reason, *sampled_comparison(sample, levels)]
    if quote is None:
        facts.append("Modeled entry fee unavailable for a qualifying order.")
    facts.append(f"Assessed at {time_at(now)}.")
    return status, "\n".join(facts), quote


def assess_entry(sample,entry,policy,now):
    book = sample["book"]
    trade_ms = int(datetime.fromisoformat(sample["trade_at"]).timestamp()*1000)
    limit,reason = executable_price(dict(side="BUY",received_ms=now,source_ms=trade_ms,price=sample["price"]),
                                    book,one_sided=policy=="exit_on_later_sale")
    quote_at = time_at(book["source_ms"])
    if reason == "price exceeds zero adverse deviation from leader":
        return "no_match", "The sampled ask exceeded the leader's buy price.", None
    if reason:
        return "insufficient_evidence", reason, None
    size,reserve = fixed_entry(Decimal(entry),limit)
    if size < Decimal(book["minimum"]):
        return "no_match", (f"At the {limit} USD/share ask at {quote_at}, the {entry} USD allowance covers "
                            f"{size} shares after rounding and the assumed Shadow fee. "
                            f"The market requires at least {book['minimum']} shares."), None
    if Decimal(book["depth"]) < Decimal(book["minimum"]):
        return "no_match", (f"At {quote_at}, the {limit} USD/share ask offered {book['depth']} shares. "
                            f"The shortlist requires visible depth of at least {book['minimum']} shares. "
                            f"The policy requests {size} shares. An eligible Shadow order of that size "
                            "could fill partially at the visible ask."), None
    gross = size * limit
    quote = dict(ask_usd_per_share=format(limit, "f"), source_at=quote_at, requested_shares=format(size, "f"),
                 gross_usd=format(gross, "f"), assumed_fee_usd=format(reserve-gross, "f"),
                 reserve_usd=format(reserve, "f"), minimum_shares=book["minimum"], ask_depth_shares=book["depth"])
    return "observed_fit", (f"The {entry} USD allowance requests {size} shares after rounding, "
                            f"for {gross:f} USD plus a {reserve-gross:f} USD assumed Shadow fee, reserving {reserve:f} USD. "
                            "The actual fill can be smaller or absent."), quote


def shortlist(body, *, illustrations=False):
    if set(body)!={"addresses","budget_usd","entry_usd","policy"}:
        raise WorkspaceError(400,"Supply the explicit research list, exact budget, entry allowance and holding policy.")
    addresses = body["addresses"]
    if not isinstance(addresses,list) or not 1<=len(addresses)<=3:
        raise WorkspaceError(400,"Choose one to three Predictions wallets for this comparison.")
    addresses = [store.address_value(a) for a in addresses]
    if len(set(addresses))!=len(addresses):
        raise WorkspaceError(400,"A wallet occurs more than once in this comparison.")
    budget = store.money(body["budget_usd"],"budget")
    entry = store.money(body["entry_usd"],"per-entry allowance")
    policy = body["policy"]
    if policy not in EXIT_POLICIES or Decimal(entry)>Decimal(budget):
        raise WorkspaceError(400,"Choose a supported holding policy and an entry within the stated budget.")

    approvals = sale_capacity()["entry_intents"] if policy == EXIT_ON_LATER_SALE else MAX_INTENTS
    capacity = entry_capacity("initial_budget", budget, entry, approvals)

    def check(address):
        try:
            sample = market_sample(address,policy)
        except WorkspaceError as error:
            return dict(address=address,status="insufficient_evidence",reason=str(error),sample=None,observation_id=None,
                        entry_quote=None)
        now = int(datetime.now(UTC).timestamp()*1000)
        status,reason,quote = evaluate_sample(sample,entry,policy,now)
        if quote:
            reason += (f"\nThe initial {budget} USD budget covers {capacity['full_allowance_entries']} full "
                       f"{entry} USD allowances before cash returns, subject to {approvals} entry approvals "
                       "and a distinct eligible opportunity for each.")
        captured = capture_if_available(dict(sample, family="predictions",address=address,policy=policy,
                                            budget_usd=budget,entry_usd=entry,status=status,reason=reason,decision_ms=now,
                                            definition="shadow-fixed-entry.v1"),"budget")
        if not captured:
            status,reason = "insufficient_evidence","The sampled decision could not be recorded. Retry after workspace recovery."
            quote = None
        return dict(address=address,status=status,reason=reason,sample=sample,observation_id=captured,entry_quote=quote)

    with ThreadPoolExecutor(max_workers=len(addresses)) as pool:
        results = list(pool.map(check,addresses))
    if not illustrations:
        for result in results:
            result.pop("entry_quote")
    return dict(budget_usd=budget,entry_usd=entry,policy=policy,considered=len(results),
                **({"entry_capacity": capacity} if illustrations else {}),
                universe="Only the explicitly selected Predictions wallets, in selection order. Other wallets were not assessed.",
                eligible=sum(r["status"]=="observed_fit" for r in results),excluded=sum(r["status"]=="no_match" for r in results),
                unknown=sum(r["status"]=="insufficient_evidence" for r in results),results=results)


def dispatch(name,query, *, position_identity=False):
    fields = {"explore-board":{"family","period","sort","cursor","category"}, "explore-wallet":{"family","period","address","category"},
              "explore-search":{"term","cursor"}, "explore-detail":{"family","address","panel","cursor"}}
    if set(query)-fields[name]:
        raise WorkspaceError(400,"This discovery query contains unsupported fields.")
    cursor = query.get("cursor")
    if cursor is not None and not data.valid_cursor(cursor):
        raise WorkspaceError(400,"Invalid continuation. Reload the first page.")
    if name=="explore-search":
        term = query.get("term","").strip()
        if not 2<=len(term)<=80 or not term.isprintable():
            raise WorkspaceError(400,"Enter between 2 and 80 printable characters for a profile search.")
        return profile_search(term,cursor)
    family = query.get("family")
    if family not in FAMILIES:
        raise WorkspaceError(400,"Choose Predictions, Perps or Combos.")
    if name=="explore-detail":
        return public_detail(family,store.address_value(query.get("address")),query.get("panel"),cursor,perps_get,
                             position_identity=position_identity)
    period = store.period_value(query.get("period","week"))
    sort = query.get("sort","pnl")
    if sort not in ("pnl","volume") or (family=="combos" and sort!="pnl"):
        raise WorkspaceError(400,"The requested ranking metric is unavailable for this family.")
    category = query.get("category", FAMILIES[family])
    if (family == "predictions" and category not in data.PREDICTION_CATEGORIES
            or family != "predictions" and category != FAMILIES[family]):
        raise WorkspaceError(400,"Choose a supported provider category for this instrument.")
    scope = dict(family=family,category=category,period=period,sort=sort,definitions=metric_definitions(family,period,category))
    if name=="explore-wallet":
        address = store.address_value(query.get("address"))
        page = standing(family,period,address,category)
        row = page["rows"][0] if page["rows"] else dict(address=address,name=address,rank=None,pnl=None,volume=None)
        evidence = dict(scope,**row,source=page["source"],observed_at=page["observed_at"],provider_at=page.get("provider_at"),
                        stale=page["stale"],standing_available=bool(page["rows"]),standing_stale=page["stale"],
                        standing_observed_at=page["observed_at"],standing_scope=dict(family=family,category=category,metric="pnl_rank"))
        token = None if page["stale"] else capture_if_available(evidence,"standing")
        coverage = "Official wallet standing." if page["rows"] else "No standing returned for this wallet and period."
        if token is None:
            coverage += " Saving requires a fresh recorded observation."
        return dict(scope,rows=page["rows"],source=page["source"],observed_at=page["observed_at"],stale=page["stale"],
                    address=address,observation_id=token,coverage=coverage,provider_at=page.get("provider_at"),total=page.get("total"))
    page = (perps(period,cursor,sort=sort) if family=="perps"
            else data.leaderboard(period,cursor,category=category,sort=sort))
    rows = [dict(row,volume=None) for row in page["rows"]] if family=="combos" else page["rows"]
    coverage = "Top 1,000 accounts are browseable. Address lookup may reach beyond that ceiling." if family=="perps" else "One official ranking page. The total population is unknown."
    return dict(scope,rows=rows,next_cursor=page.get("next_cursor"),provider_at=page.get("provider_at"),total=page.get("total"),
                coverage=coverage,**{k:page[k] for k in ("source","observed_at","stale")})
