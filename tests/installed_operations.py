"""Operate only on the synthetic QA transfer fixture and a disconnected release inbox."""

import json
from pathlib import Path
from tempfile import mkdtemp

from polysia import foundation, release_request
from tests.qa_database import database_enabled

OFFER = dict(id="c60af032" * 4, target="a7d44e23" * 5, phase="staged", detail="Isolated QA offer.")
MARKER = Path("/tmp/polysia-synthetic-inbox")


def fixture():
    if not database_enabled("POLYSIA_TEST_DATABASE") or not foundation.status()["ready"]:
        raise RuntimeError("Require the isolated Shadow transfer fixture.")
    # Operations automatically checks egress. Keep the validation, admission and
    # diagnostic path intact, replacing only the external wire in this QA process.
    import httpx
    from polysia import public_http
    from polysia.public_transport import Metered

    def egress(request):
        assert request.method == "GET" and request.url.path == "/api/geoblock"
        return httpx.Response(200, json=dict(ip="192.0.2.1", country="FI", blocked=False))

    transport = Metered(httpx.MockTransport(egress), "restriction", public_http.retry_delay, 4096)
    validate = public_http.restriction

    async def controlled(client):
        return await validate(client, transport=transport)

    public_http.restriction = controlled
    root = Path(mkdtemp(prefix="polysia-release-"))
    (root / "state").mkdir()
    (root / "inbox").mkdir()
    (root / "state" / "offer.lock").touch()
    (root / "state" / "notice.json").write_text(json.dumps(OFFER))
    MARKER.symlink_to(root)
    release_request.ROOT = root


def verify():
    if not database_enabled("POLYSIA_TEST_DATABASE") or not MARKER.is_symlink():
        raise RuntimeError("Missing synthetic release fixture.")
    release_request.ROOT = MARKER.resolve(strict=True)
    inbox = release_request.ROOT / "inbox"
    if (release_request.ROOT.parent != Path("/tmp") or list(inbox.iterdir()) != [inbox / OFFER["id"]]
            or release_request.notice() != dict(OFFER, phase="requested")):
        raise RuntimeError("Unexpected release request evidence.")
    print("One matching requested marker, isolated from the updater.")
