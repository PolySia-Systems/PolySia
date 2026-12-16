"""Recovery advice based on the measured size of a completed v1 snapshot."""

from polysia.backup_contract import MAX_BYTES


OPERATOR_BACKUP = "python3 tools/maintenance.py backup"
MIB = 1024 * 1024
OPERATOR_MAX_BYTES = 320 * MIB

# Leave room for two measured 24,000-observation and journal increments.
REVIEW_MARGIN_BYTES = 32 * MIB


def capacity_warning(size, *, operator=False):
    limit = OPERATOR_MAX_BYTES if operator else MAX_BYTES
    remaining = limit - size
    if remaining <= REVIEW_MARGIN_BYTES:
        action = ("Review growth before adding runs." if operator else
                  f"Use {OPERATOR_BACKUP} over the private connection for larger archives.")
        return (f"This snapshot leaves {remaining:,} bytes below the {limit // MIB} MiB archive limit. "
                f"Keep this verified copy and test its restore. {action}")
    return None
