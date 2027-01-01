# Diagnose the Shadow workspace

Open Grafana at the loopback port reported by Quick Install or monitoring start; authenticate as `operator` using the indicated private file. [Connect](../../README.md#connect-and-verify) forwards the workspace port. For Grafana, open a separate verified SSH forward to the reported monitoring port (for example, on the laptop, `ssh -NT -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:18766:127.0.0.1:18766 YOUR_SSH_TARGET`). Substitute the actual port and verified target; keep this SSH session open while viewing Grafana. Select the affected workspace, revision and time window. Verify **Check PolySia health** against the installed identity.

| Question | Evidence and interpretation |
| --- | --- |
| Worker progress | **Inspect worker subscription scans** and **Recent instrument collection** for app and worker; scans normally every 10 seconds, with export delay possible. Operations flags missing polls or last poll older than three scan intervals. In **Shadow scheduling and matching**, `subscription_scan` with `reason="idle"` means no eligible subscriptions; not a missing/deferred scan or completed poll. Check `docker compose ps --all shadow-worker` in the matching project and actual journal. No trace/heartbeat means unknown progress. |
| Public reads | `public_read` includes cache/shared waits; `public_acquisition` measures producer admission+normalization. Inspect reasons and enclosing span; stale response retains cache time and safe failure reason. Network/DNS/TLS/provider timing needs transport evidence. |
| DB locks | **Database sessions waiting on locks** counts active workspace waiters; 15-second sampling may miss short waits. Correlate response `X-PolySia-Reference` and `Server-Timing` (`app` ends at response headers) with operation record. |
| Matching | **Investigate operation records → View operation trace** leads to **Operation spans**. `matcher_dispatch_ms` includes startup/queue/transfer to child execution; `matcher_compute_ms` includes child import/native work; `matcher_return_ms` is return transfer. Parent records clocks; direct execution has zero transfer. |
| Empty result | Check **Monitoring targets**, **Collector export queues**, **Collector delivery failures** in same interval. Successful scrape ≠ no lost records. Verify product status, diagnostics and journal before claiming no work/effect. |
| Disk | **Free disk for diagnostic history** requires both stores; no-data policy handles missing input. Warning 2.5 GiB, ingestion floor 2 GiB. Check disk/database/WAL, backups and diagnostic volumes. Allow for daily log/trace partitions and Prometheus head/WAL; retention thresholds reserve no space. |

**Release collection appeared** marks initial heartbeat or resumed collection after a one-minute gap, not deployment proof. Verify `GET /health` or `python3 tools/ops.py status --json`. **Diagnostic storage components** uses Victoria native metrics and Prometheus head/WAL; consult [installed image pins](../../deploy/monitoring/compose.yaml).

## Collection and service recovery

HTTP readiness proves the endpoint only; monitoring start proves Grafana and a datasource query. Confirm fresh app and worker heartbeats for the same installation/revision/interval, worker scans vs subscriptions, intact pauses and journal. **Workspace telemetry has stopped arriving** expects exactly both services; inspect ages/pending period after maintenance. Monitor cannot independently detect total host loss.

Use matching installation/project/ports; refuse ownership or compatibility mismatch before credentials/dashboards change.

```sh
python3 tools/ops.py monitoring stop
python3 tools/ops.py monitoring start
```

Stop verifies exact container IDs, retains containers/networks/volumes and clears marker only after shutdown; no password required. Recover protected sign-in file before restart. Repair companion alone if affected. Instrumented processes may resume exports; processes started without provisioning marker have no providers. In that case collection remains unverified until separately authorized controlled workspace stop/start with marker and fresh heartbeats. Never restart automatically or alter entry controls. Normal worker stop interrupts wait, drains admitted polls and allows up to three seconds for records/SDK flush; force kill, collector loss or timeout can leave gaps. Journal owns financial effects.

### Isolation and custody

Companion is separate `<project>-monitor` Compose project; only OTLP receiver joins product network. Three named host counter mounts; no PostgreSQL/socket, trade data, Docker socket or update-state access. Collector OTLP/HTTP and private counters; diagnostic read-only Grafana sources; financial engine imports no exporter/collector/Grafana. Credentials and private operator state remain outside release in protected storage. Keep decisive diagnostic receipts (query, window, result, release, investigation) outside two-day history. Never expose sign-in material or raw diagnostic errors. [Independent recovery](../recovery.md).

## Scoped agent access

Grant expiring Viewer token for this installation; revoke at session end. Use protected launcher and invocation-scoped MCP process environment, never command arguments, tracked config or output. Qualified Grafana MCP v2.7.0 ([release](https://github.com/grafana/mcp-grafana/releases/tag/v2.7.0)): stdio with `--disable-write --enabled-tools search,prometheus --usage-stats disabled`; `GRAFANA_URL` forwarded console and `GRAFANA_SERVICE_ACCOUNT_TOKEN` Viewer credential.

Discover enabled tools; search `polysia-overview`; use `query_prometheus` on `local-metrics` for `polysia_runtime_collecting_ratio` or a bounded query:

```promql
sum by (scope, reason) (
  increase(polysia_operation_count_total{
    deployment_environment_name="WORKSPACE",
    service_version="REVISION",
    service_name="polysia-shadow-worker",
    scope="subscription_scan"
  }[2m])
)
```

Specify actual identities, interval, whole-second RFC3339 UTC `Z` and range-query step; report missing observations. Open Explore links on forwarded origin with original path/time. Viewer proxies: `local-logs/select/logsql/query` with bounded LogsQL (e.g. `_time:10m reference:="REFERENCE"`, `limit=2`); next read `local-traces/api/v2/traces/TRACE_ID`. Verify service, workspace, release, reason, timestamp and stages. Filters narrow queries, not authorization; isolate private scopes by deployment.

After monitoring upgrade verify **Operation records** query and editor compatibility through read-only `/logs/select/buildinfo`; Grafana must report a supported VictoriaLogs version. Unavailable gateway: health/version warnings omit endpoint; ordinary query errors may expose internal names, keep private. [Collector telemetry](https://opentelemetry.io/docs/collector/internal-telemetry/) · [VictoriaLogs Grafana](https://docs.victoriametrics.com/victorialogs/integrations/grafana/)

## Private alerts and recent problems

In Operations, open **Overview** and then **Recent application problems and alerts**. Search by support reference and refresh to check recovery. The bounded application list starts over at process restart. A notification incident has its own reference. The installed host retains one current or last resolved incident per monitored category. A receipt or order ID belongs to the account record and stays out of diagnostic downloads.

The optional Telegram destination starts off. On the selected protected host use `python3 tools/ops.py alerts status`. After separately approving the recipient and bot, run `python3 tools/ops.py alerts enroll` in a private terminal. Enter a non-sensitive installation label, a private numeric chat ID and the bot token at the prompts. Confirm the test and supply the requested part of its reference from the intended chat. Keep credentials outside command arguments, screenshots, archives and chat. The host stores them separately in root-only maintenance storage. No browser or incoming command can enroll a recipient.

The host timer checks local app and worker availability, storage, unsettled orders, changed account status and failed update receipts. A process observation cannot prove leader coverage. Check Operations separately. A stopped host cannot notify. Telegram acceptance leaves actual delivery unverified. An ambiguous attempt is recorded once. Check the recipient before further action. Acknowledging with `python3 tools/ops.py alerts ack --reference REFERENCE` leaves the underlying restriction intact. Run `python3 tools/ops.py alerts off` before replacing a destination. Confirm the new destination separately after recovery.
