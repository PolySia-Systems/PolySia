"""Cadence and reader capacity shared by worker, admission and API projections."""

POLL_INTERVAL_MS = 10_000
READER_LIMIT = 2


def remaining_poll_ms(state, started):
    previous = state.get("last_attempt_ms")
    return 0 if previous is None else max(0, previous + POLL_INTERVAL_MS - started)
