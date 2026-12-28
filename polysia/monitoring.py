"""Optional OTLP composition for the two long-lived processes in an installation."""

import json
import os
from pathlib import Path


MARKER = Path("/run/polysia-update/state/monitoring.json")


def configuration():
    try:
        if MARKER.stat().st_size > 256:
            return None
        value = json.loads(MARKER.read_bytes())
        project = os.getenv("POLYSIA_ENVIRONMENT_NAME")
        if (not isinstance(value, dict) or not project or value.get("project") != project
                or type(value.get("port")) is not int or not 1 <= value["port"] <= 65535):
            return None
        return value
    except (OSError, ValueError, RecursionError):
        return None


def enable(service):
    config = configuration()
    if not config:
        return
    from polysia import diagnostics
    try:
        from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
        from opentelemetry.sdk._logs import LoggerProvider
        from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
        from opentelemetry.sdk.metrics import MeterProvider
        from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
        from opentelemetry.sdk.metrics.view import ExplicitBucketHistogramAggregation, View
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        from polysia.foundation import live_profile
        resource = Resource({"service.name": service, "service.version": diagnostics.RELEASE or "working-copy",
                             "deployment.environment.name": config["project"], "polysia.mode": "live" if live_profile() else "shadow"})
        # The local operator marker chooses no destination, HTTP headers, resource attributes or scope.
        base = "http://polysia-otlp:4318/v1/"
        options = dict(max_queue_size=128, max_export_batch_size=32, schedule_delay_millis=2000)
        trace = TracerProvider(resource=resource, shutdown_on_exit=False)
        trace.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=base + "traces", timeout=1), **options))
        reader = PeriodicExportingMetricReader(OTLPMetricExporter(endpoint=base + "metrics", timeout=1),
                                               export_interval_millis=15000, export_timeout_millis=2000)
        view = View(instrument_name="polysia.operation.duration", aggregation=ExplicitBucketHistogramAggregation(
            [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]))
        metrics = MeterProvider(resource=resource, metric_readers=[reader], views=[view], shutdown_on_exit=False)
        logs = LoggerProvider(resource=resource, shutdown_on_exit=False)
        logs.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter(endpoint=base + "logs", timeout=1), **options))
        logger = logs.get_logger("polysia.operations")
        def emit(event):
            fields = {k: v for k, v in event.items() if v is not None}
            logger.emit(body="operation", attributes=fields)
        diagnostics.configure(trace, metrics, emit)
        from polysia import shadow_match_worker
        shadow_match_worker.observe_match = diagnostics.operation
        meter = metrics.get_meter("polysia.runtime")
        if service == "polysia-app":
            meter.create_observable_gauge(
                "polysia.database.lock_waiters", callbacks=[_lock_waiters], unit="{session}",
                description="Other active sessions of the workspace role waiting on a PostgreSQL lock.")
        meter.create_observable_gauge(
            "polysia.runtime.collecting", callbacks=[_heartbeat], unit="1",
            description="The instrumented process can collect metrics. Independently verify its useful progress.")
        return logs, trace, metrics
    except Exception:
        diagnostics.report_degraded()


def _heartbeat(_options):
    from opentelemetry.metrics import Observation
    return [Observation(1)]


def _lock_waiters(_options):
    import psycopg
    from opentelemetry.metrics import Observation

    # Optional background observation. Only this database/role and an aggregate cross the boundary.
    try:
        with psycopg.connect(connect_timeout=2, autocommit=True, application_name="polysia-monitoring",
                            options="-c default_transaction_read_only=on -c statement_timeout=500") as db:
            count, = db.execute("""
                SELECT count(*) FROM pg_stat_activity
                WHERE datname=current_database() AND usename=current_user AND pid<>pg_backend_pid()
                      AND state='active' AND wait_event_type='Lock'
            """).fetchone()
        return [Observation(count)]
    except psycopg.Error:
        return []
