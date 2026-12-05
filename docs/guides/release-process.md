# Release process

How to cut a release of FitBit Port: bump the version, update the changelog, check, commit, tag, push and publish a GitHub Release. Example below uses `0.3.0`; replace it with the real version.

Releases are tagged `vX.Y.Z` on `main`. Both `frontend/package.json` and `backend/pyproject.toml` carry the same version, and `backend/uv.lock` records it in the project entry.

## 1. Start from a clean `main`

```bash
git switch main
git pull
git status            # must be clean
```

## 2. Bump the version

Edit the `version` field in both files:

- `frontend/package.json`: `"version": "0.3.0"`
- `backend/pyproject.toml`: `version = "0.3.0"` under `[project]`

Then update the project entry in the lock file. `uv lock` changes only the project's own version line and keeps the other pinned versions:

```bash
cd backend && uv lock && cd ..
git diff backend/uv.lock   # only the fitbit-port-backend version line should change
```

## 3. Update the changelog

In `CHANGELOG.md`, add a section above the previous release, in the existing format:

```markdown
## [0.3.0] — YYYY-MM-DD

Short summary of the release.

### Added
- ...

### Changed
- ...

### Fixed
- ...
```

Keep the heading format exactly (`## [X.Y.Z] — date`). The GitHub Release notes are taken from this section.

## 4. Check

```bash
make check
```

`make check` runs everything CI runs (backend tests, frontend tests, type-check and build). Do not continue until it passes. CI on `main` must also be green after you push.

## 5. Commit

Stage the files explicitly by path, so unrelated work is not included:

```bash
git add frontend/package.json backend/pyproject.toml backend/uv.lock CHANGELOG.md
git commit -m "Release 0.3.0: <short summary>"
```

## 6. Tag

Create an annotated tag on the release commit:

```bash
git tag -a v0.3.0 -m "FitBit Port 0.3.0"
```

## 7. Push

Push the commit and the tag:

```bash
git push && git push --tags
```

## 8. Create the GitHub Release

The release is created from the changelog entry. Use one of the two options.

### Option A: GitHub CLI

One-time setup, which you run yourself. Claude cannot do the login for you:

```bash
gh auth login
```

Then, from the repository root:

```bash
gh release create v0.3.0 --title "v0.3.0" --notes-file <(
  awk -v hdr="## [0.3.0]" 'index($0, hdr) == 1 { f = 1; next } /^## \[/ { f = 0 } f' CHANGELOG.md
)
```

Check the result with `gh release view v0.3.0`.

### Option B: GitHub web form

1. Open the repository on GitHub and go to **Releases → Draft a new release**.
2. Choose the existing tag `v0.3.0`.
3. Set the title to `v0.3.0`.
4. Copy the `## [0.3.0]` section of `CHANGELOG.md` (without the heading line) into the description.
5. Publish the release.

## Notes

- `v0.2.0` and `v0.1.0` are the releases so far. Create their GitHub Releases the same way if you want them listed.
- The repository is private. Release assets and notes are visible only to people with access to the repository.
- Nothing in a release goes to GitHub except the code, the changelog and the tag. Health data stays local.
