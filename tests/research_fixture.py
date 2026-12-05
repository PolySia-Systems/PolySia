"""Seed a synthetic public standing through the same snapshot/save path used by research."""

from datetime import UTC, datetime
from unittest.mock import patch

from polysia import discovery_data, discovery_schema, explore


def save_selection(fields):
    address = fields["address"]
    period = fields.get("period","week")
    provider = dict(rows=[dict(address=address,name=fields["name"],rank=fields.get("rank"),
                               pnl=None,volume=None)],source=discovery_data.SOURCE,
                    observed_at=datetime.now(UTC).isoformat(),stale=False)
    query = dict(address=address,period=period,family="predictions")
    with patch.object(explore,"standing",return_value=provider):
        observed = explore.dispatch("explore-wallet",query)
    return discovery_schema.save_observation(dict(query,observation_id=observed["observation_id"]))
