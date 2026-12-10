# Diagnose the Shadow workspace

Open **System Monitoring** from Operations. Keep the product tab open. The Grafana overview uses the workspace name rendered at installation. Select a product revision when comparing counts or latency. Host memory, storage and collector queues describe shared infrastructure. The **Return to PolySia Operations** link uses this installation’s loopback port. Service status, database readiness, a workspace backup and the Shadow journal remain available from the product when Grafana is offline. [Startup and recovery](../recovery.md)

| Question | Read and act |
| --- | --- |
| Is the worker idle? | Check both app and worker in **Recent instrument collection**. In **Shadow scheduling and matching**, a recent `subscription_scan` with `reason="idle"` means the worker completed a database scan and found no eligible subscriptions. A missing scan, deferred maintenance and a completed poll are different states. Read the actual run to confirm any financial outcome. |
| Where did a public read stall? | Open the relevant time window and release. `public_read` includes each consumer’s cache hit or shared wait. `public_acquisition` measures a producer’s logical acquisition, including admission and normalization. Read its reason and the enclosing request span. A stale response retains its cached timestamp and the safe failure cause in its operation record. Network attempts, DNS, TLS and provider publication time require separate transport evidence. |
| Was the matcher slow? | Look up the opaque operation reference in **Operation records** or select **View operation trace** on its trace ID. For an instrumented matcher call, `matcher_dispatch_ms` includes process startup, queueing and argument transfer to the start of child execution. `matcher_compute_ms` covers the child call, including its import and native work. `matcher_return_ms` covers the return to the parent. The parent records those clock measurements in its span. Direct, same-process matching reports zero transfer. Inspect the authoritative journal for approval, fills and remaining obligations. |
| Can I trust an empty result? | Check **Monitoring targets**, **Collector export queues** and **Collector delivery failures** in the same window. A full queue or a failed send can lose records. A successful scrape reports only the scrape. Inspect the product and local diagnostics before inferring absence of work. |
| Is there enough disk? | **Free disk for diagnostic history** reads both stores’ view of the filesystem. The alert warns below 2.5 GiB, leaving 512 MiB above the configured 2 GiB ingestion floor. Check actual disk, database/WAL, backups and diagnostic volumes together. The log/trace retention settings apply to daily partitions, and Prometheus retains an active head and WAL. The byte thresholds are cleanup policies. They do not reserve disk from other workloads. |

The provisioned alert **Workspace telemetry has stopped arriving** expects recent collection from exactly the app and worker on one revision in this workspace. After a release or maintenance pause, inspect the pending period and actual sample ages. Grafana reports a datasource error when it cannot read Prometheus. A monitor on the affected host cannot independently report total loss of that host.

## Scoped agent access

The installation has a single diagnostic organization and a private read gateway. Grant an expiring Viewer token for that installation and revoke it when the session ends. The credential belongs in the MCP process environment. Keep it out of command arguments, configuration stored in source control, and output. The qualified Grafana MCP v2.7.0 server offers stdio with `--disable-write --enabled-tools search,prometheus --usage-stats disabled`. Set `GRAFANA_URL` to the forwarded console and `GRAFANA_SERVICE_ACCOUNT_TOKEN` to the Viewer token. Use a protected launcher and an invocation-scoped MCP setting in the development harness. [Grafana MCP v2.7.0](https://github.com/grafana/mcp-grafana/releases/tag/v2.7.0)

Search for `polysia-overview` by dashboard title, then use `query_prometheus` with `local-metrics`. Supply a short UTC window, whole-second RFC3339 timestamps ending in `Z`, and an explicit step. In the following query, replace both placeholders with the actual installed identities. An MCP Explore URL can contain the upstream default origin; use the protected forwarded console origin and retain the path and time parameters.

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

For an opaque operation reference, the Viewer can use Grafana’s datasource proxy on `local-logs/select/logsql/query` with a bounded LogsQL query such as `_time:10m reference:="REFERENCE"` and `limit=2`. Read the returned trace ID from `local-traces/api/v2/traces/TRACE_ID` through the same proxy. Check the service, workspace, release, reason, timestamp and observed stages. A token grants access to the sanitized telemetry within its installation. PromQL filters narrow an investigation; they are not tenant authorization. Keep private scopes in separate protected deployments.

Manage this companion using `python3 tools/ops.py monitoring stop` and `python3 tools/ops.py monitoring start` with the installation’s project and ports. Quick Install owns separate private credentials, generated files and diagnostic volumes. The monitor has no workspace authority. The Collector accepts OTLP/HTTP on the product network and exposes its internal counters on its private diagnostic network. The financial engine has no collector, Grafana or exporter import. Preserve decisive receipts outside the two-day diagnostic history. [Collector telemetry](https://opentelemetry.io/docs/collector/internal-telemetry/) · [Grafana data source capabilities](https://docs.victoriametrics.com/victorialogs/integrations/grafana/)
