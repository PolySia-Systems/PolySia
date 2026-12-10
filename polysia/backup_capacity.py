"""Recovery advice based on the measured size of a completed v1 snapshot."""

from polysia.backup_contract import MAX_BYTES


# Leave room for two measured 24,000-observation and journal increments.
REVIEW_MARGIN_BYTES = 32 * 1024 * 1024


def capacity_warning(size):
    remaining = MAX_BYTES - size
    if remaining <= REVIEW_MARGIN_BYTES:
        return (f"This snapshot leaves {remaining:,} bytes below the 256 MiB archive limit. "
                "Keep this verified copy, test its restore, and review growth before adding more runs.")
    return None
