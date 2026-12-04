# Environment setup for the eval bundle (T2 plan Task 6), sourced by fp-entry; tests also source it to check the same environment.
# When conda exists, activate testbed (exit 3 on failure), then put the bundle tools at the front of PATH.
# Subshells of pi's bash tool inherit the environment variables set here.
if [ -f /opt/miniconda3/bin/activate ]; then
  # Pass base explicitly: when sourced without arguments, activate would treat fp-entry's runner args as its own
  # shellcheck disable=SC1091
  if ! { source /opt/miniconda3/bin/activate base && conda activate testbed; }; then
    echo "fp-entry: conda activate testbed failed" >&2
    exit 3
  fi
fi
export PATH="/fp/bin:/fp/node/bin:$PATH"
