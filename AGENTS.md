# AGENTS.md

The plugin is an Orca `worker-panel` plugin: `orca-plugin.json` is the manifest, `src/panel.tsx` the panel (with `src/inbox-tab.tsx` and `src/work-tab.tsx`), `src/worker.ts` the worker and `src/protocol.ts` the contract between them. `src/cedarloom-runner.ts` spawns `cedarloom` and `orca` with a timeout and stdout cap, never through a shell. `src/update.ts` reads how the plugin is installed and whether a newer release exists, and runs `orca plugin update` for this plugin only; `src/update-control.tsx` is its button and notice and `src/settings.tsx` the panel's two switches. `src/work.ts` holds the fixed argument arrays, runs `cedarloom capabilities --json` before each refresh and Work tab read and reads on only when its JSON contract fits `CLI_CONTRACT` in `src/protocol.ts`, runs `cedarloom todo --json` and `cedarloom overview --json --since 1m` on each refresh and `cedarloom overview --json --since 1m`, `cedarloom queue --json`, `cedarloom tasks --json --since 30d`, `cedarloom run list --json` and `cedarloom usage --json` for the Work tab (checking their JSON), plus the one confirmed `cedarloom` write `cedarloom answer <owner/repo#n> <letter> --question <id>`. `src/question-options.ts` parses lettered question options, `src/repo-ref.ts` checks `owner/repo#n` targets, `src/github-links.ts` builds checked GitHub URLs on the host the worker checked from `githubHost`, for issues only when `providers.issues` of `capabilities --json` is `github` and for pull requests only when `providers.repository` is, `src/host-errors.ts` extracts host error codes and `src/sample-data.ts` holds invented data for `src/panel.check.ts`. Orca transpiles the sources when it loads them: there is no build step.

## Commands

- `npm ci --ignore-scripts`: installs TypeScript, the Node.js typings, Oxlint, Knip and Ajv.
- `orca plugin types . && npm run typecheck`: check that every tracked tsconfig meets the TypeScript standard (`tsconfig-standard` of `@landinhaus/workflows`, a dev dependency pinned to a release of LandinHaus/workflows), then typecheck each layer (`tsconfig.worker.json`, `tsconfig.panel.json`, `tsconfig.test.json`) against the typings Orca writes to `.orca/types/` (ignored by Git).
- `npm run lint`: Oxlint with type-aware rules and the size limits in `.oxlintrc.json`, then Knip for unused files, exports and dependencies; needs the typings above.
- `orca plugin validate .`: the manifest as Orca loads it.
- `orca plugin check .`: renders the panel once per scenario in `src/panel.check.ts`.
- `orca plugin test .`: the panel and worker tests (`src/*.test.ts(x)`). `src/contract.test.ts` fails when the pinned `@cedarloom/cli` dev dependency prints a JSON contract major other than `CLI_CONTRACT.major`, or when a fixture in `src/fixtures.ts` does not validate against that CLI's schema: Dependabot's bump of the pin is the signal to update the panel.
- `orca plugin dev load .`: loads this folder into Orca as a development plugin; Orca prints the `--approve <fingerprint>` command to confirm before it runs.

CI runs these, actionlint, `reuse lint` and zizmor through the `plugin` job of `.github/workflows/ci.yml`, which calls `reusable-orca-plugin-checks.yml` of `CedarLoom/.github`; the Node.js and Orca CLI versions are pinned there. The gates and CodeQL of `ci.yml` call LandinHaus/workflows, as does Release; Scorecard is the other workflow.

## Rules

- The manifest declares only the capabilities a feature uses; a new capability names its reason in the pull request.
- The worker reads through `cedarloom` and has two writes: commands run through `spawn` in `src/cedarloom-runner.ts`, never through a shell, only with the fixed argument arrays in `src/work.ts` and `src/update.ts`. Reads run on each refresh (`capabilities`, `todo`, `overview`) and when the Work tab opens or refreshes (`capabilities`, `overview`, `queue`, `tasks`, `run list`, `usage`); a JSON contract that does not fit `CLI_CONTRACT` stops the other reads. One write is `orca plugin update <this plugin's key>`, only when the owner presses Update; the plugin never passes `--approve`. The other is `cedarloom answer <owner/repo#n> <letter> --question <id>`, only after the owner confirms an option button in the Inbox and with the target, letter and question id checked in the worker; the worker never runs `gh` or `claude` directly. Orca's `workspace.list`, `terminal.list` and `terminal.focus` match a job's `worktree` to its local Orca workspace and focus its first terminal.
- Text from GitHub and `cedarloom` (titles, reasons, targets, commands) goes into text props only, never into `Markdown`, a URL or a command line; links are built in `src/github-links.ts` from the checked repository name and number, on the host `src/work.ts` checks from `githubHost`. The one URL taken from CLI output is a step's `page`, which `src/github-links.ts` opens only when it is `https` on that host.
- Check scenarios answer the panel's requests themselves (`requests`), so `orca plugin check` never runs `cedarloom`; their data is invented.
- Pull request titles follow Conventional Commits (`feat:`, `fix:`, `chore:` ...): main is squash-merged and release-please builds the changelog, the `vX.Y.Z` tag and the version in `orca-plugin.json` from them.
- Every action and reusable workflow is pinned to a full commit SHA with its version comment; each job gets the least `permissions` it needs.
- No em dashes or emojis in tracked text.
- Every file is MIT through `REUSE.toml`, except `assets/icon.png` and `docs/images/cedarloom-cover.png`, which show the CedarLoom mark and are `LicenseRef-Brand`.
- Add a test only when it fails with the change reverted, hardcodes its expected values and runs at the layer that owns the behavior. Never test copy, CSS classes, constants, third-party libraries, private state, timing or call counts.

## Release App

The job `release-please` in `.github/workflows/release.yml` opens the release pull request with a token of the release GitHub App when the variable `RELEASE_APP_CLIENT_ID` (organization or repository) holds the App's client ID; without it the job uses `GITHUB_TOKEN`, and a maintainer approves the check runs on the release pull request. The job reads the App's private key, the secret `RELEASE_APP_PRIVATE_KEY`, from the environment `release`, which only runs on `main`. One-time setup by an admin:

1. Settings, Environments: create the environment `release`, set its deployment branches to the branch `main` only, and add no required reviewers.
2. Add the secret `RELEASE_APP_PRIVATE_KEY`, the App's private key, to that environment.
3. Delete the repository secret `RELEASE_APP_PRIVATE_KEY` if there is one, and the organization secret of that name or this repository's access to it. An environment secret takes precedence over them but does not hide them: while they exist, every workflow run, including one of a branch that changes its workflow files, can read the key.
