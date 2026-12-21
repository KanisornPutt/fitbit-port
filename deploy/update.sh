#!/usr/bin/env bash
# Update the Docker install on the server to a release tag (R14-C04, D-C7). Run on the VM,
# in the repo clone, through `make deploy-update TAG=vX.Y.Z`:
#   1. a backup of the database (inside the running backend);
#   2. fetch tags and check out TAG;
#   3. build the images; if the build fails, go back to the previous checkout and stop
#      (the running containers are never touched);
#   4. restart on the new images and wait for the health checks; if that fails, put the
#      previous images back, start them again, and go back to the previous checkout.
set -euo pipefail

TAG="${1:-}"
WEB_PORT="${WEB_PORT:-8080}"
cd "$(dirname "$0")/.."

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[[ -n "$TAG" ]] || die "usage: make deploy-update TAG=vX.Y.Z"
[[ -f .env ]] || die "no .env next to compose.yaml (see docs/guides/self-hosting.md)"
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "the clone has local changes; this script only checks out release tags"

previous="$(git rev-parse HEAD)"
previous_name="$(git describe --tags --exact-match 2>/dev/null || git rev-parse --short HEAD)"

say "1/4 Backup"
if docker compose ps --status running --services 2>/dev/null | grep -qx backend; then
  docker compose exec -T backend python -c "from app import backup; print('written:', backup.run_backup())" \
    || die "the backup failed; nothing was changed"
else
  echo "the backend isn't running; no backup taken (first start?)"
fi

say "2/4 Check out $TAG (was $previous_name)"
git fetch --tags --quiet
git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null || die "no tag $TAG"
git -c advice.detachedHead=false checkout --quiet "refs/tags/$TAG"

back_to_previous() { git -c advice.detachedHead=false checkout --quiet "$previous"; }

say "3/4 Build"
# Keep the running images under a second name, so a failed start can go back to them.
for img in fitbit-port-backend fitbit-port-web; do
  docker image inspect "$img:local" >/dev/null 2>&1 && docker tag "$img:local" "$img:previous"
done
if ! docker compose build; then
  back_to_previous
  die "the build failed; still running $previous_name (checkout restored)"
fi

say "4/4 Restart and health check"
if docker compose up -d --wait --wait-timeout 180 && curl -fsS "http://127.0.0.1:$WEB_PORT/health" >/dev/null; then
  echo "Now running $TAG."
  exit 0
fi

echo "the new version didn't come up healthy; going back to $previous_name" >&2
for img in fitbit-port-backend fitbit-port-web; do
  docker image inspect "$img:previous" >/dev/null 2>&1 && docker tag "$img:previous" "$img:local"
done
back_to_previous
docker compose up -d --wait --wait-timeout 180 || true
die "update to $TAG failed; restored $previous_name. Logs: docker compose logs backend"
