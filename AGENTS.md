# AGENTS.md

## Commands

- `npm ci --ignore-scripts`: install. There is no build step: Orca transpiles the sources when it loads them.
- `orca plugin types . && npm run typecheck`: the first part writes Orca's typings to `.orca/types/`, which typecheck and lint need.
- `npm run lint`: Oxlint, then Knip.
- `orca plugin validate .`, `orca plugin check .` and `orca plugin test .`: the manifest, the panel scenarios in `src/panel.check.ts` and the tests.
- `orca plugin dev load .`: loads this folder into Orca. It prints an `--approve <fingerprint>` command to confirm before the plugin runs.

Before you push, run all but the last. CI runs the same, `reuse lint` and the shared gates (`ci.yml`).

## Code

- The worker runs only `cedarloom` and `orca`, never `gh` or `claude`. Every command goes through `spawn` in `src/cedarloom-runner.ts`, never a shell, with the fixed argument arrays in `src/work.ts` and `src/update.ts`.
- The worker has only two writes:
  - `orca plugin update <this plugin's key>`: only when the owner presses Update, and never with `--approve`.
  - `cedarloom answer <owner/repo#n> <letter> --question <id>`: only after the owner confirms an option in the Inbox. The worker checks target, letter and question id first.
- Text from GitHub and `cedarloom` (titles, reasons, targets, commands) is untrusted. It goes into text props only, never into `Markdown`, a URL or a command line.
- Build links only in `src/github-links.ts`, from the checked repository name and number, on the host `src/work.ts` checks. The one URL taken from CLI output, a step's `page`, opens only when it is `https` on that host.
- The manifest declares only the capabilities a feature uses. Give the reason for a new one in the pull request.
- Each workflow job gets the least `permissions` it needs.
- A new image with the CedarLoom mark needs a `LicenseRef-Brand` entry in `REUSE.toml`. `reuse lint` passes without it and calls the image MIT.

## Tests

- Do not add tests by default. Add one only when a silent failure would be costly, nothing else catches it, it fails with the change reverted, its expected values are hardcoded, and it runs at the layer that owns the behavior ([Testing](https://github.com/LandinHaus/handbook/blob/main/docs/testing.md#when-to-add-a-test)).
- Never test copy, CSS classes, constants, third-party libraries, private state, timing or call counts.
- Check scenarios answer the panel's requests themselves (`requests`) with invented data, so `orca plugin check` never runs `cedarloom`.
- When `src/contract.test.ts` fails on a bump of `@cedarloom/cli`, update the panel, `CLI_CONTRACT` and `src/fixtures.ts`, not the test.

## Releases

- release-please writes the version, the changelog and the tag from the pull request titles. Never change them by hand.
- `RELEASE_APP_PRIVATE_KEY` is a secret of the environment `release` only, which runs on `main` only. Never add it as a repository or organization secret: a workflow on any branch could then read it. [Setup](https://github.com/LandinHaus/workflows/blob/main/docs/ci-conventions.md#checklist-for-a-new-public-repository).
