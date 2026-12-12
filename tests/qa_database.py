"""Authorize database fixtures only in the explicitly selected disposable build."""

import os
import re

from polysia.foundation import installed_release


def runtime_matches(project):
    """Check the socket and build only. The caller must separately authorize the project."""
    revision = os.getenv("POLYSIA_TEST_REVISION", "")
    return (os.getenv("PGHOST") == "/var/run/postgresql" and os.getenv("PGDATABASE") == "polysia"
            and os.getenv("PGUSER") == "nobody" and not any(os.getenv(key) for key in ("PGHOSTADDR", "PGSERVICE"))
            and os.getenv("POLYSIA_ENVIRONMENT_NAME") == project
            and os.getenv("POLYSIA_EXECUTION_MODE") == "shadow" and os.getenv("POLYSIA_LIVE_ENABLED") == "false"
            and bool(re.fullmatch(r"[a-f0-9]{40}", revision))
            and installed_release()["source_revision"] == revision)


def database_enabled(flag):
    if os.getenv(flag) != "1":
        return False
    project = os.getenv("POLYSIA_TEST_PROJECT", "")
    if (not re.fullmatch(r"polysia-(?:ci|(?:[a-z0-9]+-)*qa(?:-[a-z0-9]+)*)", project)
            or project.startswith("polysia-r-") or not runtime_matches(project)):
        raise RuntimeError("Database fixtures require the exact isolated Shadow project and release, with Live disabled.")
    return True
