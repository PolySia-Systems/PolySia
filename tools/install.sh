#!/bin/sh
# The Quick Install command authenticates this file before invoking it.
set -eu
umask 077
report() { printf '%-13s  %s\n' "$1" "$2" >&2; }
fail() { report Failed "$1"; exit 1; }

# Keep the command in the terminal's foreground group so Ctrl+C reaches it.
bounded() { timeout --foreground -k 5 "$@" 2>/dev/null; }
trap 'exit 129' HUP
trap 'report Interrupted "Setup stopped before installation. Repeat Quick Install when ready."; exit 130' INT
trap 'exit 143' TERM

github() {
  limit=$1 stage=$2
  shift 2
  GH_PROMPT_DISABLED=1 bounded "$limit" gh "$@" || {
    case $? in
      130) exit 130 ;;
      124|137) fail "$stage timed out after ${limit}s. Check connectivity and retry." ;;
      *) fail "$stage failed. Check GitHub access and the published release." ;;
    esac
  }
}

report Running 'Checking server requirements...'
[ "$(id -u)" = 0 ] || fail 'Use a root shell on the installation host.'
[ "$(uname -s)/$(uname -m)" = Linux/x86_64 ] || fail 'Use a Linux x86_64 server.'
command -v timeout >/dev/null || fail 'Install GNU coreutils.'
bounded 15 systemctl show --property=Version --value >/dev/null || fail 'Use a server running systemd.'
python3 -I -S -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null ||
  fail 'Install Python 3.10 or later.'
bounded 15 docker compose version >/dev/null || fail 'Install Docker Engine with the Compose plugin.'
for action in verify verify-asset; do
  # Older gh versions may print parent help and return success for unknown commands.
  bounded 15 gh release "$action" --help | grep -q "gh release $action " ||
    fail "Install a GitHub CLI version that supports gh release $action."
done
# Never interrupt a credential refresh or inspect unrelated accounts.
auth_help=$(bounded 15 gh auth status --help) ||
  fail 'Cannot check GitHub CLI authentication options.'
for flag in --active --no-refresh; do
  case "$auth_help" in *"$flag"*) ;; *) fail "Upgrade GitHub CLI to support gh auth status $flag." ;; esac
done
GH_PROMPT_DISABLED=1 bounded 20 gh auth status --hostname github.com --active --no-refresh >/dev/null ||
  fail 'Check the active github.com account and configure access for the host and its update service.'
report Done 'Server requirements verified.'

repo=github.com/PolySia-Systems/PolySia
tag=${POLYSIA_RELEASE_TAG:-$(github 20 'Stable release lookup' release view --repo "$repo" --json tagName --jq .tagName)}
case "$tag" in *[!0-9.v]*) fail 'Expected a stable tag such as v1.2.3.' ;; esac
printf '%s\n' "$tag" | grep -Eq '^v(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){2}$' ||
  fail 'Expected a stable tag such as v1.2.3.'
report Check "Verifying $tag. For a retry, set this version first."
printf 'export POLYSIA_RELEASE_TAG=%s\n' "$tag" >&2
asset=$(github 20 'Release metadata lookup' api --hostname github.com "repos/PolySia-Systems/PolySia/releases/tags/$tag" --jq '
  select(.immutable == true and .draft == false and .prerelease == false and (.target_commitish | test("^[0-9a-f]{40}$")))
  | . as $release
  | [.assets[] | select(.name == "source.tar" and .state == "uploaded" and .size > 0 and .size <= 134217728 and (.digest | test("^sha256:[0-9a-f]{64}$")))]
  | select(length == 1) | [$release.tag_name, .[0].size, .[0].digest] | @tsv')
set -f
set -- $asset
[ "$#" -eq 3 ] && [ "$1" = "$tag" ] || fail 'No eligible immutable release with source.tar.'
github 60 'Release verification' release verify "$tag" --repo "$repo" >/dev/null
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
report Running 'Downloading and verifying source.tar...'
github 200 'Source download' release download "$tag" --repo "$repo" --pattern source.tar --dir "$work" >/dev/null
github 60 'Source verification' release verify-asset "$tag" "$work/source.tar" --repo "$repo" >/dev/null
[ "$(wc -c < "$work/source.tar")" -eq "$2" ] &&
  [ "sha256:$(sha256sum "$work/source.tar" | cut -d ' ' -f1)" = "$3" ] ||
  fail 'The archive size or checksum differs from the verified release.'
report Done 'Release source verified.'
tar --no-same-owner --no-same-permissions -xf "$work/source.tar" -C "$work" \
  tools/ops.py tools/workspace.py tools/release_supply.py tools/release_update.py
umask 022
# The operator now owns the interruption message. Exit normally through cleanup.
trap 'exit 130' INT
python3 -B "$work/tools/ops.py" install --published "$tag" "$work/source.tar"
