# orca-cedarloom

An Orca plugin for CedarLoom: it shows the open questions CedarLoom bots ask you and the run state of the repositories you watch, in Orca's sidebar and status bar. It reads them with your signed-in GitHub CLI and changes nothing on GitHub.

- **Inbox tab**: open issues labeled `cl:needs-human`, newest first, each opening on GitHub.
- **Runs tab**: per repository the default branch (passing, failing, running), open pull requests with their checks and review decision, and how many issues are labeled `cl:ready-for-agent`. A failing default branch comes first.
- **Status bar**: the inbox count, in the warning tone while questions are open. Pressing it selects the Inbox tab.

## Planned: your bots and their setup

Not built yet; each item is an open issue. Setup changes the bots in your local Orca and the files in their homes (`~/.orca/bots/<name>/`), not GitHub.

- **Bots tab**: your CedarLoom bots, planned and present, with their role, model and effort.
- **Create missing bots**: role bots and project bots alike. One button starts it, CedarLoom setup offers a Create bot card for every missing bot in one bot chat, and you press Create bot on each: Orca creates a bot only from its owner's press on that bot's card.
- **Project bot for a repository**: pick a watched repository and create its project bot the same way.
- **Update all bots**: one click brings every bot's home files, permissions and schedules to the current CedarLoom setup, after showing the diff, with Undo; Orca itself asks before a plugin changes a schedule it did not create. Optionally the update runs on its own when the CedarLoom plugin updates; a change that weakens a permission always waits for your confirmation.

## Install

```sh
orca plugin install CedarLoom/orca-cedarloom
```

Orca installs the newest `vX.Y.Z` release tag. The plugin runs its own worker, so Orca asks you to approve it on the first load.

## Setup

1. Install the [GitHub CLI](https://cli.github.com/) and sign in with `gh auth login`.
2. In Orca's Settings, under Plugins, CedarLoom, list the repositories to watch in **Watched repositories**, one `owner/name` per line (at most 20).

The plugin refreshes when Orca starts, when the panel opens, on its Refresh button, when the list changes and every 5 minutes. It only runs these read-only `gh` commands, each with a 20 second timeout and a 2 MiB output cap:

| Command | Reads |
| --- | --- |
| `gh issue list --repo=<repo> --state=open --label=cl:needs-human --limit=100 --json=number,title,createdAt` | the inbox |
| `gh issue list --repo=<repo> --state=open --label=cl:ready-for-agent --limit=100 --json=number` | the ready count |
| `gh pr list --repo=<repo> --state=open --limit=50 --json=number,title,isDraft,reviewDecision,statusCheckRollup` | open pull requests |
| `gh repo view --json=defaultBranchRef -- <repo>` | the default branch name |
| `gh run list --repo=<repo> --branch=<branch> --event=push --limit=100 --json=workflowName,status,conclusion,createdAt` | the default branch runs |

## Development

```sh
npm ci --ignore-scripts
orca plugin dev load .
```

`orca plugin dev load .` loads this folder into Orca as a development plugin. [AGENTS.md](https://github.com/CedarLoom/orca-cedarloom/blob/main/AGENTS.md) lists the checks a change passes.

## Issues

Work is tracked in the [issues](https://github.com/CedarLoom/orca-cedarloom/issues) of this repository.

## License

MIT, see [LICENSE](https://github.com/CedarLoom/orca-cedarloom/blob/main/LICENSE).
