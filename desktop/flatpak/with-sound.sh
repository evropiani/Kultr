#!/bin/sh
# Runs a command on a machine without a sound card as if it had one: with
# PipeWire, as on most Linux desktops, and an output that goes nowhere.
pipewire &
wireplumber &
pipewire-pulse &
sleep 3
pactl load-module module-null-sink sink_name=nowhere
pactl set-default-sink nowhere
"$@"
RESULT=$?
kill %1 %2 %3 2>/dev/null
exit $RESULT
