import {useEffect, useRef, useState} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Archive, ArrowDownToLine, Boxes, CircleAlert, CircleCheck, Layers3, RotateCw, Server} from "lucide-react";
import {Button} from "./components/ui/button";
import {Diagnostics} from "./operations-diagnostics";
import {OperationsError, prepareBackup, releaseStatus, startupHealth} from "./api";
import {Navigation} from "./navigation";

const phases: Record<string, string> = {
  unconfigured: "No operator-staged release is configured.",
  withdrawn: "The operator withdrew this release offer.",
  staged: "Ready to install",
  requested: "Request saved. You can close this page.",
  applying: "Installing. This workspace may briefly disconnect.",
  rolling_back: "The operator is restoring the previous release.",
  rollback_failed: "The operator needs to repair release recovery.",
  rolled_back: "The previous release is running and verified.",
  verified: "Installed and checked on this host.",
  failed: "Installation needs operator attention.",
};

function Backup() {
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof prepareBackup>>>();
  const [errorDetail, setErrorDetail] = useState<OperationsError>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => () => {if (receipt) URL.revokeObjectURL(receipt.url);}, [receipt]);

  async function prepare() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErrorDetail(undefined);
    setMessage("Preparing a consistent database snapshot…");
    try {
      const result = await prepareBackup();
      setReceipt(result);
      setMessage("Ready to save · " + result.size.toLocaleString() + " bytes");
    } catch (error) {
      setErrorDetail(error instanceof OperationsError ? error : new OperationsError("Backup receipt unavailable."));
      const detail = error instanceof Error ? error.message : "Backup interrupted.";
      setMessage(detail + (receipt ? " Your previous backup is still available." : "") + " You can retry here.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="maintenance-action" aria-labelledby="backup-heading">
    <h2 id="backup-heading">Workspace backup</h2>
    <p>Save your settings, strategies and simulated trading history to a device you control.</p>
    <Button id="backup-download" aria-disabled={busy} onClick={prepare}>
      <Archive aria-hidden="true"/>{busy ? "Preparing backup…" : "Prepare backup"}
    </Button>
    <p role="status" id="backup-status">{message}</p>
    {errorDetail && <Diagnostics diagnostic={errorDetail.diagnostic} state="Backup receipt unavailable"/>}
    {receipt && <div className="receipt" id="backup-receipt">
      <a id="backup-file" href={receipt.url} download={"polysia-" + receipt.checksum + ".sql"}>
        <ArrowDownToLine aria-hidden="true"/>Download SQL backup
      </a>
      <p>Prepared <time id="backup-time" dateTime={receipt.time}>{new Date(receipt.time).toLocaleString()}</time></p>
      {receipt.warning && <p role="status">{receipt.warning}</p>}
      <p>Keep this SHA-256 receipt separately for recovery.</p>
      <code id="backup-sha">{receipt.checksum}</code>
    </div>}
  </section>;
}

function Release() {
  const cache = useQueryClient();
  const key = ["operations", "release"] as const;
  const [applying, setApplying] = useState(false);
  const [uncertain, setUncertain] = useState<string>();
  const lock = useRef(false);
  const query = useQuery({
    queryKey: key,
    queryFn: ({signal}) => releaseStatus(undefined, signal),
    enabled: !applying,
    refetchInterval: q => q.state.status === "error" || uncertain ? 5000
      : ["applying", "requested", "rolling_back"].includes(q.state.data?.phase || "") ? 3000 : false,
  });
  const notice = query.data;
  const failure = uncertain || (query.error ? "Update status unknown. Waiting for the workspace. " + query.error.message : "");
  const observed = query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : "";
  useEffect(() => {
    if (!query.isError && observed) setUncertain(undefined);
  }, [observed, query.isError]);

  async function install() {
    if (lock.current || !notice?.id || failure || query.isFetching) return;
    lock.current = true;
    setApplying(true);
    try {
      await cache.cancelQueries({queryKey: key});
      cache.setQueryData(key, await releaseStatus(notice.id));
      setUncertain(undefined);
    } catch (error) {
      setUncertain("Installation request unconfirmed. " + (error instanceof Error ? error.message : ""));
    } finally {
      lock.current = false;
      setApplying(false);
    }
  }

  return <section className="maintenance-action" aria-labelledby="software-heading">
    <h2 id="software-heading">Software update</h2>
    <div role="status" id="update-status">
      {failure && <p className="notice-warning"><CircleAlert aria-hidden="true"/><span>{failure}</span></p>}
      {notice ? <>
        {failure && <p className="observed-time">Last confirmed (stale) <time dateTime={observed}>{observed}</time></p>}
        <p>{phases[notice.phase] ?? "Unknown update state."}</p>
        {notice.target && <p>Target revision <code>{notice.target}</code></p>}
        {notice.detail && <p>{notice.detail}</p>}
        {!failure && <p className="observed-time">Checked <time dateTime={observed}>{observed.slice(11, 19)} UTC · {observed.slice(0, 10)}</time></p>}
      </> : !failure && <p>Reading update status…</p>}
    </div>
    <div className="actions">
      {notice?.phase === "staged" && !failure &&
        <Button id="update-apply" disabled={applying || query.isFetching} onClick={install}>Install staged release</Button>}
      <Button id="update-refresh" variant="outline" disabled={applying} onClick={() => void query.refetch()}>
        <RotateCw aria-hidden="true"/>Refresh update status
      </Button>
      {failure && <Diagnostics diagnostic={query.error instanceof OperationsError ? query.error.diagnostic : undefined}
        state="Release status unconfirmed"/>}
      {failure && <a className="diagnostic-link" href="/api/release-status">Read release diagnostics</a>}
    </div>
  </section>;
}

export function Operations({state}: {state: ReturnType<typeof startupHealth>}) {
  const packages = state.release.packages;
  const runtime = [
    ["NautilusTrader", packages["nautilus-trader"]],
    ["Polymarket SDK", packages["polymarket-client"]],
    ["Python", state.python],
    ["PostgreSQL", state.database],
    ["Schema revision", state.schema],
  ];
  return <><Navigation area="operations"/>
    <main id="content" className="frame ops-workspace" tabIndex={-1} data-ui="react">
      <header className="ops-title">
        <h1>Operations</h1>
        {state.environment && <p className="host-name"><Server aria-hidden="true"/><span>{state.environment}</span></p>}
      </header>
      <section className="ops-summary" aria-label="Environment status">
        <div className="health-reading" data-ready={state.ready}>
          <div className="summary-icon">{state.ready ? <CircleCheck aria-hidden="true"/> : <CircleAlert aria-hidden="true"/>}</div>
          <div><h2>{state.ready ? "Workspace ready" : "Needs attention"}</h2>
            <p>{state.ready ? "Workspace checks passed at page load." : "Open service diagnostics for the failed check."}</p>
            {!state.ready && <a href="/health">View service diagnostics</a>}
          </div>
        </div>
        <div className="authority-reading"><Layers3 aria-hidden="true"/>
          <div><h2>Shadow mode</h2><p>Funded trading is disabled.</p></div>
        </div>
      </section>
      <div className="ops-columns">
        <div className="operation-actions">
          <section className="maintenance-action" aria-labelledby="monitor-title">
            <h2 id="monitor-title">System Monitoring</h2>
            {state.monitoring_port ? <>
              <p>Inspect service timing, worker activity and collection gaps in Grafana.</p>
              <a href={`http://127.0.0.1:${state.monitoring_port}/d/polysia-overview/workspace?from=now-30m&to=now`}
                target="_blank" rel="noopener noreferrer">Open Grafana in a new tab</a>
              <p>Keep this tab to return. If Grafana is unavailable, check the monitoring tunnel and service.</p>
            </> : <p>Monitoring is unconfigured for this installation. Service diagnostics are available here.</p>}
          </section>
          <Backup/><Release/>
        </div>
        <section className="runtime" aria-labelledby="runtime-title">
          <h2 id="runtime-title"><Boxes aria-hidden="true"/>Installed runtime</h2>
          <dl>{runtime.map(([label, value]) => <div key={String(label)}><dt>{label}</dt><dd>{value ?? "Unavailable"}</dd></div>)}
            <div className="build-id"><dt>Source revision</dt><dd><code>{state.release.source_revision || "Unversioned working copy"}</code></dd></div>
          </dl>
          <Diagnostics diagnostic={state.diagnostic} state={state.ready ? "Workspace ready at page load" : "Readiness check failed"}
            release={state.release.source_revision} environment={state.environment === "polysia-dev" ? "Owner workspace" : "Shadow workspace"}/>
        </section>
      </div>
    </main></>;
}
