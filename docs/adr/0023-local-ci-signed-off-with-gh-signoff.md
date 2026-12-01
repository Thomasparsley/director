# 0023 — Local CI, signed off with gh-signoff; publishing stays on tags

Status: Accepted (the CI paragraph of [0018](0018-e2e-through-the-playground.md) is superseded)

## Context

ADR-0018 added `.github/workflows/ci.yml`: lint, typecheck, unit and integration tests, then a
real Nuxt build and Playwright, on every pull request and push to `main`. That is the slowest
loop in the repo (it installs, builds Nuxt and downloads Chromium on a fresh runner every
time) and it runs where nobody can see it fail until they push.

Two sibling projects, cairn and sim-civ, already solved the same problem the same way: the
gate runs on the author's machine, and a GitHub commit status says it did.

Publishing is a different kind of step. It needs the npm token and an OIDC identity for
provenance (ADR-0020), and both exist only on a GitHub runner. That cannot move.

## Decision

**The merge gate is local CI. Publishing stays on GitHub Actions, triggered by the tag.**

- `.github/workflows/lci.yml` holds the gate. It runs under [nektos/act](https://github.com/nektos/act)
  in host mode (`-P self-hosted=-self-hosted`), so the jobs use this machine's Node, pnpm and
  Chromium rather than a container. Its only trigger is `workflow_dispatch`, and every job is
  skipped unless the variable `LOCAL_CI` is `'true'`, which act is given and GitHub never has.
  It cannot run on GitHub by accident.
- The jobs are the old `ci.yml` ladder, one job per rung so each one is its own status:
  `deps` (Node and pnpm match `package.json`, then `pnpm install --frozen-lockfile`), `lint`,
  `typecheck`, `test`, `integration`, `e2e`. They are chained with `needs` because they share
  `node_modules`, `.nuxt` and `.output`; a failed job skips the rest.
- `dotnet run ci/lci.cs` is the one command: a single-file C# script, the same driver cairn and
  sim-civ use, so the three repos share one habit even though this one is a Node repo. It runs
  act and prints each job and step. With `--signoff`, an all-green run then posts
  `signoff/lint`, `signoff/typecheck`, `signoff/test`, `signoff/integration`, `signoff/e2e` and the
  bare `signoff` on `HEAD` with
  [gh-signoff](https://github.com/basecamp/gh-signoff). `deps` is a prerequisite, not a status: a pull request lists the five gates and nothing about
  tooling. A red run posts nothing, so the pull
  request stays pending. `--job <name>` runs a subset and never signs off.
- `release.yml` is untouched. It still fires on `v<major>.<minor>.<patch>` and still re-runs
  typecheck and tests before it publishes.

## Consequences

- **A signoff is a claim, not an attestation.** The status says that someone with push access
  ran the script on a pushed, clean `HEAD`. Nothing signs it. That is the same trade cairn and
  sim-civ made, and it is acceptable for a repo with one maintainer.
- **GitHub no longer runs anything on pull requests.** A pull request without a signoff is
  unreviewed, not failing. Enforcing that is a ruleset, set once with
  `gh signoff install lint typecheck test integration e2e`: the five `signoff/<job>` contexts
  are required on `main`. The bare `signoff` aggregate is still posted, as a summary, but is not
  itself required.
- The gate runs against the working tree, with local tool versions. `deps` fails when Node or
  pnpm drift from `package.json`, so a green run still means the pinned toolchain.
- The Playwright report is no longer uploaded as an artifact; it is in `playground/playwright-report/` on the machine that failed.
- Setup per machine: `brew install act`, `gh extension install basecamp/gh-signoff`, and a .NET SDK for the driver (the gate's own jobs need only Node and pnpm).
