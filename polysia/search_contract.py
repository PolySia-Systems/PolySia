"""Admission of a finite Discovery grant. Pacing and retention belong to the scheduler."""

from polysia.errors import Failure, WorkspaceError


METHOD = "overall-buyers.v1"
SEED = "576455e"
MAX_CYCLES = 2160
MAX_MINUTES = 90 * 24 * 60
MAX_ATTEMPTS = 6 * MAX_CYCLES
ATTEMPTS_PER_CHECK = 3
MINUTES_PER_ADDITIONAL_CHECK = 2
SCHEDULED_CYCLES = 3
MIN_RUNS, MAX_RUNS = 3, 24
TRIAL_REQUIRES = ("enrich", "settlements")
SPARE_ATTEMPT = ("enrich", "settlements")


def check_grant(command):
    if command.trial and not all(getattr(command, field) for field in TRIAL_REQUIRES):
        raise WorkspaceError(Failure.INVALID, "Local trials require scheduled enrichment and settlement checks.")
    required = ATTEMPTS_PER_CHECK * command.cycles
    duration = 1 + MINUTES_PER_ADDITIONAL_CHECK * (command.cycles - 1)
    if command.units < required or command.minutes < duration:
        raise WorkspaceError(Failure.INVALID, f"Allow {ATTEMPTS_PER_CHECK} attempts per check and enough time between checks.")
    needs_spare = command.units <= required and any(getattr(command, field) for field in SPARE_ATTEMPT)
    if command.enrich and (command.cycles < SCHEDULED_CYCLES or needs_spare):
        raise WorkspaceError(Failure.INVALID, "Additional public details require a schedule and spare allowance.")
    if needs_spare:
        raise WorkspaceError(Failure.INVALID, "Allow at least one additional attempt for settlement checks.")
