"""Wall clock and UTC date bounds. Database and monotonic clocks remain local."""

from datetime import UTC, date, datetime, time, timedelta
import re
from time import time_ns

DAY = 86_400_000


def now_ms():
    return time_ns() // 1_000_000


def bounds(first, last):
    if not all(isinstance(s, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", s) for s in (first, last)):
        raise ValueError("Choose both UTC dates in YYYY-MM-DD format.")
    try:
        start, end = date.fromisoformat(first), date.fromisoformat(last)
        if end < start or not (1970 <= start.year <= end.year <= 2099):
            raise ValueError

        def millis(day):
            return int(datetime.combine(day, time.min, UTC).timestamp()) * 1000

        return millis(start), millis(end + timedelta(days=1))
    except ValueError as exc:
        raise ValueError("Choose valid UTC dates in chronological order between 1970 and 2099.") from exc
