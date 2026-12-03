# M0 runtime and persistence

This record preserves the scope and commands used for the revisions below. See the [subsequent review](../reviews/m0.md) for its disposition and [project state](../project-state.md) for active assignments.

The runtime executor owns the G00 PostgreSQL, dependency-lock and observable service proofs and the delivered Q02 operations. The work packet began at approximately 15:00 UTC on 2026-12-02 on the Helsinki test host. The 30-minute checkpoint and 90-minute investigation limit apply. The task revision at `7c8fbeb37b32f29f8ba2c16dbfd8c03b9c660e53` added a sanitized write-failure record. The executor received and acknowledged that revision before implementing the failure check. Candidate and independent acceptance are tracked in the active milestone record.

## Installed identities

| Component | Origin and observed selection |
| --- | --- |
| Host | Helsinki Ubuntu 26.04, Linux x86_64, Docker Engine 29.10.1 and Compose v5.8.0 |
| Application | Standard CPython 3.14.10 in the official Debian trixie slim image. The Dockerfile pins its digest. [Release](https://www.python.org/downloads/release/python-31410/) |
| Dependency lock | Astral uv 0.13.12, pinned by image digest. `uv.lock` records PyPI wheel URLs and hashes. The image build ran `uv sync --locked --no-dev --no-build --no-cache` on Linux x86_64. |
| Engine and SDK | NautilusTrader 2.0.0rc10 and polymarket-client 0.21.0. Both probes ran inside the installed Compose application image. See [engine evidence](m0-engine.md). |
| Persistence | PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5), psycopg and psycopg-binary 3.3.9, schema revision 1. The compose definition pins the official server image digest and mounts the PostgreSQL 18 data volume at `/var/lib/postgresql`. [Image documentation](https://hub.docker.com/_/postgres) · [Transactions](https://www.psycopg.org/psycopg3/docs/basic/transactions.html) |

PostgreSQL has no network interface for TCP clients. The application runs as UID/GID 65534 and connects as the matching PostgreSQL login over a project-specific Unix socket with peer authentication. The server reported empty `listen_addresses`, `rolsuper=false` and `rolcreatedb=false` for the application login. The bootstrap superuser receives a kernel-generated password on initial database creation and uses local peer authentication for setup. The only published service is HTTP on host loopback. Keep the two Compose project volumes when stopping the development stack. Full backup/restoration and financial recovery are later acceptance items.

## Reproduce

From the candidate checkout on the Linux deployment host with host Python 3.10+ and Docker Compose:

```sh
python3 tools/ops.py --help
python3 tools/ops.py setup
python3 tools/ops.py start
python3 tools/ops.py status --json
python3 tools/ops.py check --json
python3 tools/ops.py simulate
python3 tools/ops.py public
```

The default namespace is `polysia-dev` and the loopback HTTP port is 18765. To inspect remotely, forward a local port with `ssh -N -L 127.0.0.1:18765:127.0.0.1:18765 Hetzner-Finland-Helsinki-01` and open `http://127.0.0.1:18765/operations`. The app uses the same read-only readiness result for this view and `/health`. Read sanitized HTTP result logs with `docker compose logs --tail 20 app`. Stop ordinary services with `python3 tools/ops.py stop`. Give each simultaneous test/review deployment its own `POLYSIA_PROJECT` and `POLYSIA_PORT`. The database check itself creates a UUID-named namespace, restarts that database, then removes only its own containers, volumes and local application image.

## Helsinki executor observations

| Check | Result |
| --- | --- |
| Setup, start and status | Ready, shadow, live disabled, schema 1, PostgreSQL 18.7, Python 3.14.10. Both containers healthy. The coordinator observed a Chromium HTTP 200 on the SSH-forwarded operations page and the same values. |
| Durable commit and controlled failure | Probe `3d4f8ba7-ab45-4fb5-be28-e4d0ec19559c` was committed before restarting the test database. A new process then inserted a fresh row and attempted a duplicate of the original in the same transaction. The database returned SQLSTATE `23505`. A separate connection observed the original row and zero partial writes. The check deleted the synthetic row and removed its private namespace. |
| Interrupted and repeated setup | Sent SIGINT to the setup process during image build using `timeout --preserve-status -s INT 1`. The command reported the interruption and exited 130. Retrying setup applied schema 1 and subsequent start returned ready. The bootstrap SQL also safely reran against the already initialized development volume. |
| Invalid inputs and unavailable services | An invalid port and live-enabled configuration each exited 2 before service startup. An unused port gave `app_unavailable`/exit 1. Asking about a different project on the service port gave `unexpected_service`/exit 1. |
| Degraded state and recovery | Stopped only PostgreSQL in a separate QA project on port 18764. Status reported `database_unavailable`, `ready=false` and exited 1. Start restored both services and status returned ready. The QA resources were stopped and removed. |
| Output | Observed plain human output over SSH with a pseudo-terminal, `TERM=dumb` and `NO_COLOR=1`. Redirected status/check/engine stdout parsed as JSON. Compose progress stayed on stderr. Application logs recorded HTTP method/status without resource identifiers or request payloads. |

The running development resources are under `/opt/polysia-dev`. That directory's `build.log`, `interrupt.log`, `repeat.log`, `qa.log` and check/simulation/public JSON are executor run artifacts. The repository holds the reproducible commands and small sanitized observations. These checks cover one process/database restart, transaction rollback and current development service health. Fresh candidate reruns, independent review and release status belong to the coordinator.
