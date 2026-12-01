# AGENTS.md

The plugin is an Orca `worker-panel` plugin: `orca-plugin.json` is the manifest, `src/panel.tsx` the panel (with `src/inbox-tab.tsx` and `src/runs-tab.tsx`), `src/worker.ts` the worker and `src/protocol.ts` the contract between them. The worker reads GitHub through `gh`: `src/gh-shapes.ts` holds the allowed argument shapes, `src/gh-runner.ts` runs them, `src/github-data.ts` parses the output and `src/refresh.ts` builds one snapshot. `src/sample-data.ts` is invented data for `src/panel.check.ts`. Orca transpiles the sources when it loads them: there is no build step.

## Commands

- `npm ci --ignore-scripts`: installs TypeScript, the Node.js typings and Oxlint.
- `orca plugin types . && npm run typecheck`: typecheck each layer (`tsconfig.worker.json`, `tsconfig.panel.json`, `tsconfig.test.json`) against the typings Orca writes to `.orca/types/` (ignored by Git).
- `npm run lint`: Oxlint with type-aware rules and the size limits in `.oxlintrc.json`; needs the typings above.
- `orca plugin validate .`: the manifest as Orca loads it.
- `orca plugin check .`: renders the panel once per scenario in `src/panel.check.ts`.
- `orca plugin test .`: the panel and worker tests (`src/*.test.ts(x)`).
- `orca plugin dev load .`: loads this folder into Orca as a development plugin.

CI runs these, actionlint, `reuse lint` and zizmor in the `checks` job of `.github/workflows/checks.yml`.

## Rules

- The manifest declares only the capabilities a feature uses; a new capability names its reason in the pull request.
- The worker only reads: `gh` runs through `execFile` with an argument array that `isAllowed` in `src/gh-shapes.ts` accepts, never through a shell, and nothing writes to GitHub. A new `gh` call adds a shape there and a test in `src/gh-shapes.test.ts`.
- Text from GitHub (titles) goes into text props only, never into `Markdown`, a URL or a command line; links are built from the checked repository name and the number.
- Check scenarios answer the panel's requests themselves (`requests`), so `orca plugin check` never runs `gh`; their data is invented.
- Pull request titles follow Conventional Commits (`feat:`, `fix:`, `chore:` ...): main is squash-merged and release-please builds the changelog, the `vX.Y.Z` tag and the version in `orca-plugin.json` from them.
- Every action is pinned to a full commit SHA with its version comment; each job gets the least `permissions` it needs.
- No em dashes or emojis in tracked text.
- Every file is MIT through `REUSE.toml`.
- Add a test only when it fails with the change reverted, hardcodes its expected values and runs at the layer that owns the behavior. Never test copy, CSS classes, constants, third-party libraries, private state, timing or call counts.
