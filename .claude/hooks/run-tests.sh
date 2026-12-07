#!/bin/sh
# PostToolUse (Edit|Write|MultiEdit): run the Node tests when Parse.js or a test changes.
# Exit 2 sends the failure back to Claude so it fixes it before anything is pushed.
f=$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("file_path",""))')
case "$f" in
  */Parse.js|*/tests/*.js) ;;
  *) exit 0 ;;
esac
cd "$CLAUDE_PROJECT_DIR" || exit 0
out=$(node --test 2>&1) || { echo "Parse tests failed after editing $f:" >&2; echo "$out" | tail -40 >&2; exit 2; }
exit 0
