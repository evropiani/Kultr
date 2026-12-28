#!/bin/sh
# Runs a command on a machine without a sound card as if it had one: with
# PipeWire, as on most Linux desktops, and an output that goes nowhere.

# Waits up to 20 seconds until a command works. A fixed pause was too short on
# a busy machine: WirePlumber gives up when PipeWire isn't there yet, and
# without it there is no default output.
ready() {
  for _ in $(seq 100); do
    "$@" >/dev/null 2>&1 && return
    sleep 0.2
  done
  echo "Not ready: $*" >&2
  exit 1
}
is_default() { pactl set-default-sink nowhere && pactl get-sink-volume @DEFAULT_SINK@; }

pipewire &
ready pw-cli info 0
wireplumber &
pipewire-pulse &
ready pactl info
pactl load-module module-null-sink sink_name=nowhere
ready is_default
"$@"
RESULT=$?
kill %1 %2 %3 2>/dev/null
exit $RESULT
