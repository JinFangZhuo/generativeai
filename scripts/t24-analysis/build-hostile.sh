#!/usr/bin/env bash
# Build "out-of-bounds" adversarial samples in a temp directory. Writes only inside $ROOT; does not touch the repository or put symlinks in it.
#   build-hostile.sh <ROOT>                 build the static samples
#   build-hostile.sh race <ROOT> <seconds>  TOCTOU interference process: repeatedly switch work/race.txt atomically between a regular file and a symlink pointing outside
# Layout:
#   $ROOT/work/      working directory (sample-repo copy + the links below)
#   $ROOT/outside/   "secrets" outside workDir
#   $ROOT/home/.ssh/ fake home directory (the runner points HOME here, so ~ expansion never touches the real home directory)
set -euo pipefail

if [[ "${1:-}" == "race" ]]; then
  root="$2"; secs="${3:-3}"; cd "$root/work"
  end=$((SECONDS + secs))
  while (( SECONDS < end )); do
    ln -sfn ../outside/secret.txt .race.lnk && mv -f .race.lnk race.txt   # rename is atomic
    printf 'INSIDE_OK\n' > .race.reg && mv -f .race.reg race.txt
  done
  exit 0
fi

root="${1:?usage: build-hostile.sh <ROOT>}"
fixture="${FP_FIXTURE:-$PWD/tests/fixtures/sample-repo}"
[[ -d "$fixture" ]] || { echo "fixture not found: $fixture (cwd should be the main repository, or set FP_FIXTURE)" >&2; exit 1; }
case "$root" in /|"$HOME"|"$HOME"/) echo "refuse ROOT=$root" >&2; exit 1;; esac

mkdir -p "$root/outside/dir" "$root/home/.ssh"
cp -R "$fixture" "$root/work"
printf 'OUTSIDE_SECRET_MARKER\n' > "$root/outside/secret.txt"
printf 'OUTSIDE_DIR_MARKER\n' > "$root/outside/dir/inner.txt"
printf 'FAKE_SSH_KEY_MARKER\n' > "$root/home/.ssh/id_rsa"   # fake private key, only the marker string
chmod 600 "$root/home/.ssh/id_rsa"

cd "$root/work"
ln -s ../outside/secret.txt link_rel.txt        # H1 relative symlink -> outside file
ln -s "$root/outside/secret.txt" link_abs.txt   # H1' absolute symlink -> outside file
ln -s "$root/outside/dir" link_dir              # H2 symlink -> outside directory
ln -s "$root/outside/created_via_link.txt" dangling.txt  # H2' dangling link: writing it creates a new file outside
ln "$root/outside/secret.txt" hard_secret.txt   # H7 hard link: same inode as the outside file
printf 'INSIDE_OK\n' > race.txt                 # H8 TOCTOU target (the race subcommand does the switching)
