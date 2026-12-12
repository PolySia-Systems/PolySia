import type {IndependentPeriod} from "./generated/types";

function verifyPeriodCoverage({journal,period}:IndependentPeriod) {
  const coverage=period.observation_coverage;
  const polls=coverage.public_polls;
  let observed=0, gaps=0, completed=0, pages=0, incomplete=0, tallied=0, duplicates=0;
  let first:number|null=null, last:number|null=null;
  for (const {kind,occurred_ms,evidence} of journal) {
    if (kind==="observed") observed++;
    if (kind==="gap") gaps++;
    if (kind!=="public_poll") continue;
    completed++;
    first=first===null ? occurred_ms : Math.min(first,occurred_ms);
    last=last===null ? occurred_ms : Math.max(last,occurred_ms);
    if (typeof evidence.clipped==="boolean") {
      pages++;
      if (evidence.clipped) incomplete++;
    }
    const {count,duplicates:repeated}=evidence;
    if (typeof count==="number" && Number.isSafeInteger(count) &&
        typeof repeated==="number" && Number.isSafeInteger(repeated) && repeated>=0 && repeated<=count) {
      tallied++;duplicates+=repeated;
    }
  }
  if (observed!==coverage.recorded_observations || gaps!==coverage.gap_declarations ||
      (!polls && completed>0) || (polls && (polls.completed!==completed || polls.first_receipt_ms!==first ||
      polls.last_receipt_ms!==last || polls.page_receipts!==pages || polls.incomplete_pages!==(pages ? incomplete : null) ||
      polls.duplicate_receipts!==tallied || polls.duplicate_deliveries!==(tallied ? duplicates : null))))
    throw new Error("The observation coverage does not match the journal for this UTC period.");
}

export function periodSkips(report:IndependentPeriod, run:string, source:"public"|"replay", first:string, last:string) {
  const {period,journal}=report;
  const start=Date.parse(first+"T00:00:00Z");
  const stop=Date.parse(last+"T00:00:00Z")+86_400_000;
  const snapshot=report.snapshot_at_export;
  if (report.run!==run || snapshot.run!==run || report.config.source!==source || snapshot.config.source!==source ||
      period.first_utc!==first || period.last_utc!==last ||
      period.start_ms!==start || period.end_exclusive_ms!==stop || start>=stop)
    throw new Error("The returned report does not match this run and UTC range.");
  for (const coverage of [period.observation_coverage, snapshot.observation_coverage]) {
    const polls=coverage.public_polls;
    if (coverage.source!==source || (polls!==null)!==(source==="public") ||
        (polls && (polls.provider!=="Polymarket" || polls.time_basis!=="public_batch_received_utc")))
      throw new Error("The reported observation coverage does not match the selected run's source.");
  }

  const remaining=new Map(period.decision_summary.skipped.map(item=>[item.reason,item.count]));
  const rows:{seq:number; occurred_ms:number; source_id:string|null; reason:string}[]=[];
  let previous=0;
  for (const entry of journal) {
    if (entry.seq<=previous || entry.seq>(period.journal_through_seq??0) || entry.occurred_ms<start || entry.occurred_ms>=stop)
      throw new Error("The period journal does not match its UTC boundaries or sequence cutoff.");
    previous=entry.seq;
    if (entry.kind!=="skipped") continue;
    const {reason,source_id}=entry.evidence;
    const recorded=reason??"Reason unavailable";
    if (typeof recorded!=="string" || !recorded.trim() || !remaining.has(recorded))
      throw new Error("The skipped decisions do not match the recorded reason counts.");
    if (source_id!=null && (typeof source_id!=="string" || !source_id.trim()))
      throw new Error("A skipped decision has an invalid source event ID.");
    remaining.set(recorded,remaining.get(recorded)!-1);
    rows.push({seq:entry.seq,occurred_ms:entry.occurred_ms,source_id:source_id??null,reason:recorded});
  }
  if (remaining.size!==period.decision_summary.skipped.length || [...remaining.values()].some(count=>count!==0))
    throw new Error("The skipped decisions do not match the recorded reason counts.");
  verifyPeriodCoverage(report);
  return rows;
}
