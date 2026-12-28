"""Local request/worker diagnostics. Domain results and durable receipts own correctness."""

from collections import deque
from contextlib import contextmanager, ExitStack
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path
from queue import Full, Queue
import re
import sys
from threading import Lock, Thread
from time import monotonic
from uuid import uuid4

import structlog
from opentelemetry import trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider


def _release():
    try:
        value = Path(__file__).with_name("release.txt").read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        return None
    return value if re.fullmatch(r"[a-f0-9]{40}", value) else None


RELEASE = _release()
RESOURCE = Resource({"service.name": "polysia", "service.version": RELEASE or "working-copy"})
SCOPES = frozenset(("research", "selection", "settings", "draft", "preview",
                    "release-request", "release-status", "operations", "backup", "health", "workspace",
                    "public_read", "public_acquisition", "subscription_scan", "shadow_poll", "shadow_match", "other"))
ACTIONS = {
    "ok": "No action required.",
    "idle": "No supervised subscription was eligible at this scan.",
    "rate_limited": "Wait for the provider retry window before refreshing.",
    "timeout": "Refresh the affected read after the provider responds.",
    "provider_unavailable": "Check the public source and refresh the affected read later.",
    "incompatible_response": "Check the provider contract before using this evidence.",
    "account_unsupported": "Public watching remains available. Check again after installation changes.",
    "preview_changed": "Request a fresh preview and review it before saving.",
    "reader_limit": "Check current reader holders before requesting supervision.",
    "rejected": "Review the request and its scope.",
    "deferred": "Read the current state before continuing.",
    "capacity": "Allow in-flight work to finish before refreshing.",
    "read_wait_expired": "The public read expired in the queue. Refresh when capacity is available.",
    "read_clock": "Check the installation clock before resuming public reads.",
    "read_restore": "Keep reads held until the operator verifies the restored workspace.",
    "read_unresolved": "Check outstanding reads in Operations. Verify shutdown before reconciling lost work.",
    "read_duplicate": "Inspect the existing public request. Do not send a duplicate.",
    "cache_hit": "Check the observation time for this result.",
    "coalesced": "Check the observation time for this result.",
    "stale": "Refresh the same scope before relying on this observation.",
    "app_unavailable": "Check the application service and its local logs.",
    "database_unavailable": "Check the database service and read back durable state.",
    "schema_missing": "Check /health and the installed host status for the schema and release.",
    "schema_incompatible": "Check /health and the installed host status for the schema and release.",
    "schema_uninitialized": "Check /health and the installed host status for the schema and release.",
    "schema_mismatch": "Check /health and the installed host status for the schema and release.",
    "matching_unavailable": "Check the locked engine and reconcile pending simulations.",
    "runtime_package_missing": "Check the installed release and rebuild its locked image.",
    "failed": "Inspect the affected service and read back its current state.",
}
_current = ContextVar("polysia_operation", default=None)
_queue = Queue(maxsize=128)
_recent = deque(maxlen=64)
_history_lock = Lock()
_evicted = 0


def recent():
    with _history_lock:
        return dict(entries=list(reversed(_recent)), truncated=bool(_evicted), degraded=_degraded)


def remember(sample):
    global _evicted
    if sample.reason in {"ok", "idle", "coalesced", "cache_hit"} or sample.scope == "recentDiagnostics":
        return
    record = dict(scope=sample.scope, reason=sample.reason, reference=sample.reference,
                  observed_at=_now(), next_action=ACTIONS[sample.reason])
    with _history_lock:
        if len(_recent) == _recent.maxlen:
            _evicted += 1
        _recent.append(record)



_lock = Lock()
_writer = None
_degraded = False
_export_record = None
_logger = structlog.wrap_logger(
    structlog.PrintLogger(file=sys.stderr), processors=[structlog.processors.JSONRenderer()]
)


def _deliver():
    global _degraded
    while True:
        event = _queue.get()
        try:
            _logger.info("operation", **event)
            if _export_record:
                _export_record(event)
        except Exception:
            _degraded = True
        finally:
            _queue.task_done()


def _enqueue(event):
    global _writer, _degraded
    try:
        with _lock:
            if _writer is None:
                _writer = Thread(target=_deliver, name="polysia-diagnostics", daemon=True)
                _writer.start()
            _queue.put_nowait(event)
    except (Full, RuntimeError):
        _degraded = True


def flush_before_exit(providers, timeout=3.0):
    """Drain completed local records before flushing the optional SDK batches."""
    def drain():
        try:
            _queue.join()
            for provider in providers:
                if not provider.force_flush(timeout_millis=int(timeout * 1000)):
                    report_degraded()
        except Exception:
            report_degraded()

    # A stalled local sink or exporter cannot hold the worker past its stop budget.
    thread = Thread(target=drain, name="polysia-diagnostics-flush", daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        report_degraded()


def instruments(traces, metrics):
    meter = metrics.get_meter("polysia.operations")
    return (traces.get_tracer("polysia.operations"),
            meter.create_counter("polysia.operation.count", unit="{operation}"),
            meter.create_histogram("polysia.operation.duration", unit="s"))


try:
    _signals = instruments(TracerProvider(resource=RESOURCE, shutdown_on_exit=False),
                           MeterProvider(resource=RESOURCE, shutdown_on_exit=False))
except Exception:
    # Optional SDK configuration (e.g. an unavailable sampler) cannot prevent startup.
    _signals = None
    _degraded = True


def configure(traces, metrics, emit):
    global _signals, _export_record
    _signals = instruments(traces, metrics)
    _export_record = emit


def report_degraded():
    global _degraded
    _degraded = True


def register_scope(name):
    """Only application-owned operation IDs are registered at router construction."""
    global SCOPES
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9]{0,62}", name):
        raise ValueError("Invalid operation ID")
    SCOPES = SCOPES | {name}


class Observation:
    def __init__(self, kind, scope, ref):
        self.kind = kind
        self.scope = scope
        self.reference = ref
        self.reason = "ok"
        self.details = {}

    def stale_after(self, reason):
        self.details["cause"] = reason if reason in ACTIONS else "failed"
        self.result("stale")

    def matcher_time(self, admission, compute, returned):
        # Durations measured by the calling and executing processes on the same host.
        for key, value in (("matcher_dispatch_ms", admission), ("matcher_compute_ms", compute),
                           ("matcher_return_ms", returned)):
            self.details[key] = round(max(0, value) * 1000, 3)

    def result(self, reason):
        self.reason = reason if reason in ACTIONS else "failed"


def reference():
    current = _current.get()
    return current.reference if current else None


def _now():
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def _diagnostic(reason):
    current = _current.get()
    data = {"reason": reason, "scope": current.scope if current else "other",
            "observed_at": _now(), "next_action": ACTIONS[reason]}
    if current:
        data["reference"] = current.reference
    if RELEASE:
        data["release"] = RELEASE
    if _degraded:
        data["telemetry"] = "degraded"
    return data


def _http_reason(status):
    if status < 400:
        return "ok"
    return {408: "timeout", 429: "rate_limited", 502: "incompatible_response",
            503: "app_unavailable", 504: "timeout"}.get(status, "rejected" if status < 500 else "failed")


def http_result(status):
    current = _current.get()
    if current and current.reason == "ok":
        current.result(_http_reason(status))


def failure(status, reason=None):
    reason = reason if reason in ACTIONS else _http_reason(status)
    current = _current.get()
    if current:
        current.result(reason)
    return _diagnostic(reason)


def health_observation(state):
    reason = "ok" if state["ready"] else state.get("error")
    if reason not in ACTIONS:
        reason = "failed"
    current = _current.get()
    if current:
        current.result(reason)
    return dict(_diagnostic(reason), scope="health")


@contextmanager
def operation(kind, scope):
    """Only finite labels cross this boundary. Raw inputs and exception messages stay out."""
    global _degraded
    kind = kind if kind in ("request", "provider", "worker") else "other"
    sample = Observation(kind, scope if scope in SCOPES else "other",
                         reference() or uuid4().hex)
    token = _current.set(sample)
    started = monotonic()
    stack = ExitStack()
    span = None
    ids = {}
    try:
        if _signals:
            try:
                span = stack.enter_context(_signals[0].start_as_current_span(
                    kind + "." + sample.scope, record_exception=False, set_status_on_exception=False))
                context = span.get_span_context()
                if context.is_valid:
                    ids = dict(trace_id=trace.format_trace_id(context.trace_id),
                               span_id=trace.format_span_id(context.span_id))
            except Exception:
                _degraded = True
        try:
            yield sample
        except BaseException:
            if sample.reason == "ok":
                sample.result("failed")
            raise
    finally:
        _current.reset(token)
        elapsed = monotonic() - started
        labels = dict(kind=kind, scope=sample.scope, reason=sample.reason)
        try:
            if span:
                span.set_attributes(labels)
                span.set_attributes(sample.details)
                span.set_attribute("polysia.reference", sample.reference)
            if _signals:
                _signals[1].add(1, labels)
                _signals[2].record(elapsed, labels)
        except Exception:
            _degraded = True
        try:
            stack.close()
        except Exception:
            _degraded = True
        # Frequent successful readiness probes provide no actionable local log.
        if not (sample.scope == "health" and sample.reason == "ok" or
                sample.scope == "subscription_scan" and sample.reason in {"idle", "ok"}):
            remember(sample)
            _enqueue(dict(labels, observed_at=_now(), reference=sample.reference,
                          release=RELEASE, elapsed_ms=round(elapsed * 1000, 3), **sample.details, **ids))
