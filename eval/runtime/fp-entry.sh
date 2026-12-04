#!/bin/bash
# Eval bundle entry script (T2 plan Task 6): docker exec -i <container> /fp/bin/fp-entry <runner args...>
# After activating testbed and setting PATH, exec the stdio bridge; the bridge starts the runner, one protocol message per line on stdin/stdout (engine.md transport: stdio bridge).
# shellcheck disable=SC1091
. /fp/bin/fp-env
exec node /fp/app/client/dist/stdio-bridge.js --runner /fp/app/runner/dist/main.js -- "$@"
