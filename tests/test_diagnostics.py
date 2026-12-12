"""Check the real SDK signals and local projection using synthetic inputs only."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
from queue import Full
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch

from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from polysia import diagnostics as d


class DiagnosticContract(unittest.TestCase):
    def test_nested_provider_trace_and_metric_attributes(self):
        reader, sink = InMemoryMetricReader(), InMemorySpanExporter()
        metric = MeterProvider(metric_readers=[reader], resource=d.RESOURCE)
        traces = TracerProvider(resource=d.RESOURCE)
        traces.add_span_processor(SimpleSpanProcessor(sink))
        self.addCleanup(metric.shutdown)
        self.addCleanup(traces.shutdown)
        with patch.object(d, "_signals", d.instruments(traces, metric)), patch.object(d, "_enqueue") as output:
            with d.operation("request", d.http_scope("/api/leaderboard?wallet=private")) as parent:
                with d.operation("provider", "public_read") as child:
                    self.assertEqual(parent.reference, child.reference)
                    child.result("rate_limited")
                error = d.failure(429, "rate_limited")
                d.http_result(429)
            self.assertIsNone(d.reference())
        events = [entry.args[0] for entry in output.call_args_list]
        self.assertEqual(error["reference"], events[0]["reference"])
        self.assertNotIn("private", json.dumps(events))
        a, b = sink.get_finished_spans()
        self.assertEqual(a.parent.span_id, b.context.span_id)
        self.assertEqual(a.resource.attributes["service.name"], "polysia")
        self.assertEqual(events[0]["trace_id"], format(a.context.trace_id, "032x"))
        data = reader.get_metrics_data().resource_metrics[0].scope_metrics[0].metrics
        self.assertEqual({m.name for m in data}, {"polysia.operation.count", "polysia.operation.duration"})
        for series in data:
            for point in series.data.data_points:
                self.assertEqual(set(point.attributes), {"kind", "scope", "reason"})
                self.assertEqual(point.attributes["reason"], "rate_limited")

    def test_context_isolation_across_concurrent_requests_and_subprocess(self):
        async def task():
            await asyncio.sleep(0)
            return d.reference()
        def request(_):
            with d.operation("request", "workspace"):
                ref = d.reference()
                self.assertEqual(asyncio.run(task()), ref)
                return ref
        with patch.object(d, "_enqueue"), ThreadPoolExecutor(max_workers=4) as threads:
            self.assertEqual(len(set(threads.map(request, range(16)))), 16)
            with d.operation("request", "workspace"):
                out = subprocess.check_output([sys.executable, "-c",
                    "from polysia.diagnostics import reference; print(reference())"], text=True)
                self.assertEqual(out.strip(), "None")
        self.assertIsNone(d.reference())

    def test_full_queue_disabled_signals_keep_domain_result_and_fault(self):
        with patch.object(d, "_signals", None), patch.object(d, "_degraded", False), \
                patch.object(d._queue, "put_nowait", side_effect=Full):
            with d.operation("provider", "secret.example") as sample:
                self.assertEqual(sample.scope, "other")
                sample.result("sensitive exception text")
            self.assertEqual(sample.reason, "failed")
            self.assertEqual(d.health_observation({"ready": True})["telemetry"], "degraded")
            with self.assertRaisesRegex(ValueError, "domain"):
                with d.operation("worker", "shadow_poll"):
                    raise ValueError("domain failure")
        self.assertIsNone(d.reference())

    def test_shutdown_delivers_local_records_before_flushing_sdk(self):
        provider = Mock()
        delivered = []
        with patch.object(d, "_export_record", delivered.append):
            with d.operation("worker", "shadow_poll") as poll:
                poll.result("deferred")
            provider.force_flush.side_effect = lambda **_: any(
                event["reference"] == poll.reference for event in delivered)
            with patch.object(d, "report_degraded") as degraded:
                d.flush_before_exit([provider])
        provider.force_flush.assert_called_once()
        degraded.assert_not_called()

    def test_blocked_sink_drops_events_without_delaying_process_exit(self):
        # The child's writer is deliberately stuck; core work and shutdown must finish.
        program = """
from threading import Event
from polysia import diagnostics as d
first_write = Event()
blocked = Event()
class Sink:
    def info(self, *args, **kwargs):
        first_write.set()
        blocked.wait()
d._logger = Sink()
with d.operation("worker", "shadow_poll"):
    pass
assert first_write.wait(2)
for i in range(d._queue.maxsize + 8):
    with d.operation("provider", "public_read"):
        pass
assert d._queue.full()
d.flush_before_exit((), timeout=0.1)
print(d.health_observation({"ready":True})["telemetry"])
"""
        out = subprocess.run([sys.executable, "-c", program], check=True, text=True,
                             capture_output=True, timeout=8)
        self.assertEqual(out.stdout.strip(), "degraded")
        self.assertEqual(out.stderr, "")
