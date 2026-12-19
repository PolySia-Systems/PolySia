"""Seed a synthetic public standing through the same snapshot/save path used by research."""

from contextlib import contextmanager
from datetime import UTC, datetime
from unittest.mock import patch

from psycopg import sql

from polysia import discovery_data, discovery_schema, explore
from polysia.foundation import connect


@contextmanager
def scoped_workspace(schema):
    with connect() as db:
        db.execute(sql.SQL("SET search_path TO {}").format(schema))
        db.commit()
        yield db


def save_selection(fields):
    address = fields["address"]
    period = fields.get("period","week")
    provider = dict(rows=[dict(address=address,name=fields["name"],rank=fields.get("rank"),
                               pnl=None,volume=None)],source=discovery_data.SOURCE,
                    observed_at=datetime.now(UTC).isoformat(),stale=False)
    query = dict(address=address,period=period,family="predictions")
    with patch.object(explore,"standing",return_value=provider):
        observed = explore.wallet(**query)
    return discovery_schema.save_observation(dict(query,observation_id=observed["observation_id"]))


def review(draft, action="save"):
    from polysia.preview import review_stamp
    from polysia.research import DraftInput
    fields = DraftInput.model_validate({k: draft[k] for k in DraftInput.model_fields if k in draft}).model_dump(exclude_unset=True)
    with discovery_schema.connect() as db:
        return review_stamp(db, action, fields)


def save_draft(draft):
    return discovery_schema.save_draft(draft, review=review(draft))


def reviewed(create, *args, **kwargs):
    from polysia.joint_shadow import PREVIEW
    view = create(*args, **kwargs, review=PREVIEW)
    return create(*args, **kwargs, review=view["review"])


def post_reviewed(client, path, *, json):
    preview = client.post("/api/joint-review", json=json)
    preview.raise_for_status()
    return client.post(path, json=dict(json, review=preview.json()["review"]))
