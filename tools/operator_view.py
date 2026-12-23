"""Offline progress and readback for an interactive operator terminal."""

from contextlib import contextmanager
import shutil
import sys
import textwrap
from threading import Event, Thread
from time import monotonic

from ops import literal


def line(stream, text, indent=""):
    width = max(20, min(100, shutil.get_terminal_size().columns - 1))
    wrapped = textwrap.fill(literal(text), width, subsequent_indent=indent, break_on_hyphens=False)
    print(wrapped, file=stream, flush=True)


class Terminal:
    def __init__(self, project):
        self.project = project
        self.completed = []
        self.current = None
        self.start = monotonic()

    @contextmanager
    def phase(self, title):
        self.current = title
        started = monotonic()
        done = Event()
        line(sys.stderr, f"Running  {title}")

        def progress():
            while not done.wait(5):
                line(sys.stderr, f"Waiting  {monotonic()-started:.0f} s  {title}")

        timer = Thread(target=progress, daemon=True)
        try:
            timer.start()
        except RuntimeError:
            timer = None
        try:
            yield
        finally:
            if timer:
                done.set()
                timer.join()
        self.completed.append(title)
        self.current = None
        line(sys.stderr, f"Done     {monotonic()-started:.1f} s  {title}")

    def report(self, title, action, facts, *, failed=False, stream=None):
        if stream is None:
            stream = sys.stderr if failed else sys.stdout
        rows = [("Workspace", self.project)] if self.project else []
        rows.extend(facts)
        rows.append(("Elapsed", f"{monotonic()-self.start:.2f} s"))
        line(stream, title)
        line(stream, action)
        print(file=stream)
        for label, value in rows:
            line(stream, f"{label:<12}  {value}", "  ")
