"""Unprivileged terminal view for the trusted host release (standard library until activated)."""

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
from time import monotonic
from urllib.request import urlopen


def load_renderer(install):
    wheels = json.loads(Path(__file__).with_name("operator-wheels.json").read_text(encoding="utf-8"))
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "polysia" / "operator"
    if install:
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    metadata = cache.lstat()
    if (not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.getuid()
            or metadata.st_mode & 0o077):
        raise ValueError("Renderer cache must belong to the operator.")
    paths = []
    for name, wheel in wheels.items():
        dest = cache / name
        size = wheel["bytes"]
        expected = wheel["sha256"]
        if not (dest.is_file() and dest.stat().st_size == size
                and hashlib.sha256(dest.read_bytes()).hexdigest() == expected):
            if not install:
                raise ValueError("Renderer is unavailable.")
            with urlopen(wheel["url"], timeout=8) as response:
                data = response.read(size + 1)
            if len(data) != size or hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("Renderer digest mismatch.")
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as staging:
                temporary = Path(staging.name)
                try:
                    staging.write(data)
                    staging.flush()
                    os.replace(temporary, dest)
                finally:
                    temporary.unlink(missing_ok=True)
        paths.append(str(dest))
    sys.path[:0] = paths
    from rich.console import Console
    return Console


class Terminal:
    def __init__(self, project, *, install):
        self.project = project
        self.completed = []
        self.current = None
        self.start = monotonic()
        self.console = None
        if install:
            print("PolySia Quick Install  /  Preparing the verified terminal display…",
                  file=sys.stderr, flush=True)
        try:
            self.console = load_renderer(install)
        except Exception:
            if install:
                print("Continuing with the plain terminal display.", file=sys.stderr, flush=True)

    @contextmanager
    def phase(self, title):
        self.current = title
        started = monotonic()
        display = None
        if self.console:
            try:
                from rich.live import Live
                from rich.progress import Progress, SpinnerColumn, TextColumn, TimeElapsedColumn
                console = self.console(stderr=True, markup=False, highlight=False)
                progress = Progress(SpinnerColumn(), TextColumn("{task.description}"),
                                    TimeElapsedColumn(), console=console)
                progress.add_task(title, total=None)
                display = Live(progress, console=console, transient=True, refresh_per_second=2,
                               redirect_stdout=False, redirect_stderr=False)
                display.start(refresh=True)
            except Exception:
                self.console = None
        if not self.console:
            print(title + "…", file=sys.stderr, flush=True)
        try:
            yield
        finally:
            if display:
                try:
                    display.stop()
                except Exception:
                    self.console = None
        self.completed.append(title)
        self.current = None
        print(f"  {title}  ·  {monotonic()-started:.1f} s", file=sys.stderr, flush=True)

    def report(self, title, action, facts, *, failed=False, stream=None):
        if stream is None:
            stream = sys.stderr if failed else sys.stdout
        rows = ([("Workspace", self.project)] if self.project else []) + [
            *facts, ("Elapsed", f"{monotonic()-self.start:.2f} s")]
        if self.console:
            try:
                from rich.console import Group
                from rich.panel import Panel
                from rich.table import Table
                from rich.text import Text
                console = self.console(file=stream, markup=False, highlight=False, emoji=False)
                grid = Table.grid(padding=(0, 2))
                if console.width >= 52:
                    grid.add_column(style="dim")
                    grid.add_column(overflow="fold")
                    for label, value in rows:
                        grid.add_row(Text(label), Text(str(value), overflow="fold"))
                else:
                    grid.add_column(overflow="fold")
                    for label, value in rows:
                        grid.add_row(Text(label, style="dim"))
                        grid.add_row(Text(str(value), overflow="fold"))
                body = Group(Text(title, style="bold"), Text(action, overflow="fold"), Text(""), grid)
                console.print(Panel(body, title="PolySia", title_align="left", expand=False,
                                    border_style="yellow" if failed else "cyan"))
                return
            except Exception:
                self.console = None
        print(f"\n{title}\n{action}", file=stream)
        for label, value in rows:
            print(f"{label:<12}{value}", file=stream)
