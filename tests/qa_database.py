"""Authorize database fixtures only in the explicitly selected disposable build."""

import os
import re

from polysia.foundation import installed_release


def database_enabled(flag):
    if os.getenv(flag) != "1":
        return False
    project = os.getenv("POLYSIA_TEST_PROJECT", "")
    revision = os.getenv("POLYSIA_TEST_REVISION", "")
    if (not re.fullmatch(r"polysia-(?:ci|(?:[a-z0-9]+-)*qa(?:-[a-z0-9]+)*)", project)
            or os.getenv("PGHOST") != "/var/run/postgresql" or os.getenv("PGDATABASE") != "polysia"
            or os.getenv("PGUSER") != "nobody" or any(os.getenv(key) for key in ("PGHOSTADDR", "PGSERVICE"))
            or project.startswith("polysia-r-") or os.getenv("POLYSIA_ENVIRONMENT_NAME") != project
            or os.getenv("POLYSIA_EXECUTION_MODE") != "shadow" or os.getenv("POLYSIA_LIVE_ENABLED") != "false"
            or not re.fullmatch(r"[a-f0-9]{40}", revision)
            or installed_release()["source_revision"] != revision):
        raise RuntimeError("Database fixtures require the exact isolated Shadow project and release, with Live disabled.")
    return True
