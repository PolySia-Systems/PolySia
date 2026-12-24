"""Install the locked Linux environment with a single native build exception."""

from pathlib import Path
import subprocess
import sys
import tomllib


def main():
    if sys.argv[1:] not in ([], ["--test"]):
        raise SystemExit("Use python tools/sync.py [--test]")
    lock = tomllib.loads(Path("uv.lock").read_text(encoding="utf-8"))
    packages = {p["name"] for p in lock["package"] if "registry" in p["source"]}
    packages.remove("ckzg")
    command = ["uv", "sync", "--locked", "--no-dev", "--no-cache"]
    if sys.argv[1:]:
        command.extend(["--group", "test"])
    for name in sorted(packages):
        command.extend(["--no-build-package", name])
    subprocess.run(command, check=True)


if __name__ == "__main__":
    main()
