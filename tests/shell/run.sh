#!/usr/bin/env bash
# Real-window tests. Every scenario gets its own headless GNOME Shell with a
# separate D-Bus, home and settings, so your running desktop is never touched.
# Needs GNOME Shell's gnome-shell-test-tool, GTK 4, PyGObject and zip.
# usage: tests/shell/run.sh [scenario]...
set -u
cd "$(dirname "$0")" || exit 1

# gnome-shell-test-tool creates one monitor; it starts the shell through this to add a second.
if [ "${1:-}" = --two-monitors ]; then shift; exec "$@" --virtual-monitor 1280x720; fi

session() {
  local log="$LOGS/$1.log" rt pid status
  # Short on purpose: Unix socket paths stop at 108 bytes. Without it HOME would be your own.
  rt="$(mktemp -d /tmp/gwm.XXXX)" || return 1
  : >"$log" # and append below: services that outlive the shell would overwrite our last line
  # The test tool redirects only the shell. Services started over D-Bus need HOME too,
  # or they open your real accounts and calendar caches.
  env -u DISPLAY -u WAYLAND_DISPLAY -u SESSION_MANAGER \
    -u XDG_CONFIG_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_STATE_HOME \
    HOME="$rt" XDG_RUNTIME_DIR="$rt" GTK_A11Y=none SCENARIO="$1" \
    timeout 45 dbus-run-session -- gnome-shell-test-tool --headless \
    --extra-filter python3 --extension "$LOGS/extension.zip" --wrap "./run.sh --two-monitors" \
    "$PWD/scenarios.js" >>"$log" 2>&1 &
  pid=$!
  for _ in {1..48}; do
    sleep 0.25
    grep -q '^TEST start' "$log" && break
    kill -0 "$pid" 2>/dev/null || break
  done
  grep -q '^TEST start' "$log" || kill "$pid" 2>/dev/null
  wait "$pid"; status=$?
  # GNOME's helper quits after 30 s; its tool then returns 1 for a healthy session
  if [ $status = 1 ] && grep -q 'Failed to exit helper' "$log"; then status=0; fi
  [ $status = 0 ] || echo "TEST not ok - the session ended with status $status" >>"$log"
  fusermount3 -uz "$rt/doc" 2>/dev/null
  rm -rf "$rt"
  grep -q '^TEST start' "$log"
}

# A session occasionally hangs before it reaches the script. Only that is retried.
if [ "${1:-}" = --one ]; then session "$2" || session "$2"; exit 0; fi

for tool in gnome-shell-test-tool dbus-run-session python3 zip; do
  command -v "$tool" >/dev/null || { echo "missing: $tool"; exit 1; }
done
LOGS="$(mktemp -d)" || exit 1
export LOGS
(cd ../../extension && zip -qr "$LOGS/extension.zip" .)
[ $# -gt 0 ] || mapfile -t all < <(grep -oP '^  async \K\w+' scenarios.js)
[ $# -gt 0 ] || set -- "${all[@]}"
for name in "$@"; do
  grep -qF "  async $name()" scenarios.js || { echo "no such scenario: $name"; exit 1; }
done
# One session per two cores, but only as many as fit in memory: each takes about 550 MB.
jobs="$(awk -v n="$((($(nproc) + 1) / 2))" '/^MemAvailable/ { m = int($2 / 800000); print m < 1 ? 1 : m < n ? m : n }' /proc/meminfo)"
printf '%s\n' "$@" | xargs -P "$jobs" -I{} ./run.sh --one {}

failed=0
for name in "$@"; do
  log="$LOGS/$name.log"
  echo "# $name"
  sed -nE 's/^TEST ((not )?ok)/  \1/p; /^ {8}(expected|got) /p' "$log"
  errors="$(grep -E 'JS ERROR|(libmutter|Gjs|GLib-GObject)-CRITICAL' "$log" | sed -E 's/.*(JS ERROR|CRITICAL) ?[*:]*( [0-9:.]+:)?//' | sort | uniq -c)"
  [ -z "$errors" ] || printf '  not ok - GNOME logged errors:\n%s\n' "$errors"
  grep -q '^TEST done' "$log" || echo "  not ok - scenario did not finish $(grep -o 'Script failed: .*' "$log")"
  if [ -n "$errors" ] || grep -q '^TEST not ok' "$log" || ! grep -q '^TEST done' "$log"; then failed=$((failed + 1)); fi
done
echo "$(($# - failed)) of $# scenarios passed"
[ "$failed" = 0 ] || { echo "logs: $LOGS"; exit 1; }
rm -rf "$LOGS"
