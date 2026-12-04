# orca-cedarloom

This plugin puts two things in one panel of [Orca](https://github.com/stablyai/orca), an app for running coding agents: the GitHub issues where an AI agent waits for your answer, and whether your repositories' checks pass. It is for people who use Orca and let [CedarLoom](https://github.com/CedarLoom/cedarloom) agents work on their GitHub repositories.

CedarLoom is a set of plugins for Claude Code. Its agents ask you questions by opening GitHub issues. This plugin only reads from GitHub: it never changes an issue, a pull request or a setting there.

## Planned: your bots and their setup

Not built yet; each item is an open issue. Setup changes the bots in your local Orca and the files in their homes (`~/.orca/bots/<name>/`), not GitHub.

- **Bots tab**: your CedarLoom bots, planned and present, with their role, model and effort.
- **Create missing bots**: role bots and project bots alike. One button starts it, CedarLoom setup offers a Create bot card for every missing bot in one bot chat, and you press Create bot on each: Orca creates a bot only from its owner's press on that bot's card.
- **Project bot for a repository**: pick a watched repository and create its project bot the same way.
- **Update all bots**: one click brings every bot's home files, permissions and schedules to the current CedarLoom setup, after showing the diff, with Undo; Orca itself asks before a plugin changes a schedule it did not create. Optionally the update runs on its own when the CedarLoom plugin updates; a change that weakens a permission always waits for your confirmation.

## Install

You need:

- Orca 1.4.248 or later.
- The [GitHub CLI](https://cli.github.com/) (`gh`), signed in once with `gh auth login`.

Then:

1. Install the plugin:

   ```sh
   orca plugin install CedarLoom/orca-cedarloom
   ```

   The plugin runs its own code, so Orca does not install it yet. It prints what the plugin may do and a command to approve it, ending in `--approve` and a code. Read the list, then run that command.

2. In Orca's Settings, under Plugins, CedarLoom, fill in **Watched repositories**: one repository per line, written as `owner/name` (for example `CedarLoom/cedarloom`), at most 20.

## What you see next

The CedarLoom panel in Orca's right sidebar fills in, and a bell with a number appears in the status bar at the bottom of Orca.

- **Inbox tab**: open issues labeled `cl:needs-human`. A CedarLoom agent adds this label when it needs your answer or approval. Newest first; each opens on GitHub.
- **Runs tab**, for each repository:
  - whether the latest checks started by a push to its default branch (GitHub Actions runs) pass, fail or are still running;
  - its open pull requests, each with its checks and review state;
  - how many issues carry `cl:ready-for-agent`, the label that lets an agent start on an issue.

  A repository whose default branch fails comes first.
- **Status bar**: the number of open questions in the Inbox, in the warning color while any are open. Click it to switch the panel to the Inbox tab.

The plugin reads again when Orca starts, when you open the panel, when you press Refresh, when you change the repository list, and every 5 minutes.

## When something is wrong

| The panel says | Do this |
| --- | --- |
| GitHub CLI not found | Install `gh`, sign in with `gh auth login`, then press Refresh. |
| GitHub CLI signed out | Run `gh auth login` in a terminal, then press Refresh. |
| GitHub rate limit reached | GitHub limits how often you may ask it. Wait up to an hour, then press Refresh. |
| Ignored entries | A line in **Watched repositories** is not `owner/name`, or comes after the first 20. Fix or remove it. |

## What the plugin runs

Only these `gh` commands, each stopped after 20 seconds or 2 MiB of output. `<repo>` is a watched repository and `<branch>` its default branch, usually `main`.

| Command | Reads |
| --- | --- |
| `gh issue list --repo=<repo> --state=open --label=cl:needs-human --limit=100 --json=number,title,createdAt` | the Inbox |
| `gh issue list --repo=<repo> --state=open --label=cl:ready-for-agent --limit=100 --json=number` | the number of issues ready for an agent |
| `gh pr list --repo=<repo> --state=open --limit=50 --json=number,title,isDraft,reviewDecision,statusCheckRollup` | open pull requests |
| `gh repo view --json=defaultBranchRef -- <repo>` | the name of the default branch |
| `gh run list --repo=<repo> --branch=<branch> --event=push --limit=100 --json=workflowName,status,conclusion,createdAt` | the checks on the default branch |

## Development

```sh
npm ci --ignore-scripts
orca plugin dev load .
```

The second command loads this folder into Orca as a plugin under development. [AGENTS.md](https://github.com/CedarLoom/orca-cedarloom/blob/main/AGENTS.md) lists the checks a change must pass.

## Issues

Bugs and plans are tracked in the [issues](https://github.com/CedarLoom/orca-cedarloom/issues) of this repository.

## License

MIT, see [LICENSE](https://github.com/CedarLoom/orca-cedarloom/blob/main/LICENSE).
