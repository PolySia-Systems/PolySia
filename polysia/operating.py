"""Cadence and reader capacity shared by worker, admission and API projections."""

from typing import NamedTuple

POLL_INTERVAL_MS = 10_000
READER_LIMIT = 2


class ObsoletePoll(RuntimeError):
    """The subscription was removed or replaced while data was in flight."""


class PollOwner(NamedTuple):
    subscription: int | None
    token: str


def check_generation(state, generation):
    if isinstance(generation, PollOwner):
        if state.get("poll_token") != generation.token:
            raise ObsoletePoll("A newer poll owns this run")
        generation = generation.subscription
    if generation is not None and (not state.get("supervised") or state.get("generation") != generation):
        raise ObsoletePoll("This polling generation was stopped")


def remaining_poll_ms(state, started):
    if started is None:  # Manual Independent reads do not consume supervised cadence.
        return 0
    previous = state.get("last_attempt_ms")
    return 0 if previous is None else max(0, previous + POLL_INTERVAL_MS - started)
