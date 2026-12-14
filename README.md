# orca-cedarloom

This plugin puts three things in one panel of [Orca](https://github.com/stablyai/orca), an app for running coding agents: the GitHub issues where an AI agent waits for your answer, whether your repositories' checks pass, and what the CedarLoom watcher on this machine runs and waits for. It is for people who use Orca and let [CedarLoom](https://github.com/CedarLoom/cedarloom) agents work on their GitHub repositories.

CedarLoom is a set of plugins for Claude Code. Its agents put their questions to you on GitHub with the label `needs-owner`. This plugin only reads from GitHub: it never changes an issue, a pull request or a setting there. It changes nothing of the watcher either: to reorder its queue, use `cedarloom queue move`.

## Install

You need:

- Orca 1.4.248 or later.
- The [GitHub CLI](https://cli.github.com/) (`gh`), signed in once with `gh auth login`.
- The CedarLoom command line (`cedarloom`) in a release newer than 0.28.0, the first with `cedarloom watch list`, installed with `npm install --global @cedarloom/cli`.

Then:

1. Install the plugin:

   ```sh
   orca plugin install CedarLoom/orca-cedarloom
   ```

   The plugin runs its own code, so Orca does not install it yet. It prints what the plugin may do and a command to approve it, ending in `--approve` and a code. Read the list, then run that command.

2. Watch your repositories with `cedarloom watch add <owner/name>`, or every repository of an owner with `cedarloom watch add <owner>`. The panel reads the repositories the CedarLoom watcher polls from `cedarloom watch list --json`, at most 20.

## What you see next

The CedarLoom panel in Orca's right sidebar fills in, and a bell with a number appears in the status bar at the bottom of Orca.

- **Inbox tab**: open issues labeled `needs-owner`. A CedarLoom agent adds this label when it needs your answer or approval. Newest first; each opens on GitHub.
- **Runs tab**, for each repository:
  - whether the latest checks started by a push to its default branch (GitHub Actions runs) pass, fail or are still running;
  - its open pull requests, each with its checks and review state;
  - how many issues carry `cl:ready-for-agent`, the label that lets an agent start on an issue.

  A repository whose default branch fails comes first.
- **Work tab**, from the CedarLoom command line:
  - **In progress**: the watcher's jobs, each with its repository, issues or pull requests, session provider and start time;
  - **Held**: what the watcher holds back, with its reason and since when;
  - **Start order**: what starts next, from every source (a label or your queue, for example), each with the reason it still waits;
  - **Queued, not reached by the last poll**: issues in your queue the watcher has not looked at yet;
  - **Recently finished**: the last ten tasks that finished in the last 30 days, newest first, each with its outcome, score and hours to merge.

  Each entry with an issue or pull request opens it on GitHub. A command line without `cedarloom tasks` gets a note to run `cedarloom update` in place of the finished tasks; the rest of the tab works as before.
- **Maintenance tab** (below the notices while GitHub cannot be read): three buttons that run diagnostics and show their text output. The first two need [Claude Code](https://code.claude.com/docs/en/cli-reference) (`claude`) on this machine, the third the CedarLoom command line (`cedarloom`). They apply no fix and edit none of your files; Claude Code still writes its own files, such as its plan file under `~/.claude/plans/` (or the `plansDirectory` you set).
  - **Run Claude Code doctor** runs `claude doctor`: the installation, settings and connectivity checks. It starts no Claude Code session.
  - **Run skill doctor** runs `claude -p "/skill-doctor"` in plan mode, without saving a transcript and with your hooks turned off (hooks from managed settings still run): which skills load, what they cost and which go unused. It starts a non-interactive Claude Code run and needs Claude Code 2.1.252 or later.
  - **Run CedarLoom doctor** runs `cedarloom doctor`: one line per check of your CedarLoom setup, such as the installed plugin, the gh login, the machine config, the repository rulesets and the watcher. Install the command with `npm install --global @cedarloom/cli`.
- **Status bar**: the number of open questions in the Inbox, in the warning color while any are open. Click it to switch the panel to the Inbox tab.

The plugin reads the watched repositories and GitHub again when Orca starts, when you open the panel, when you press Refresh, and every 5 minutes. The Work tab reads the watcher when you open the tab and when you press Refresh on it.

## When something is wrong

| The panel says | Do this |
| --- | --- |
| GitHub CLI not found | Install `gh`, sign in with `gh auth login`, then press Refresh. |
| GitHub CLI signed out | Run `gh auth login` in a terminal, then press Refresh. |
| GitHub rate limit reached | GitHub limits how often you may ask it. Wait up to an hour, then press Refresh. |
| CedarLoom command line not found | Install it with `npm install --global @cedarloom/cli`, then press Refresh. The Inbox, Runs and Work tabs say this. |
| No repositories watched | Watch one with `cedarloom watch add <owner/name>`, then press Refresh. |
| Watch list may be short | `cedarloom watch list` could not list every watched repository, for example an owner's while `gh` is signed out. Run it in a terminal to see why. |
| Repositories not read | The watcher polls more than 20 repositories: the panel reads the first 20 by name and lists the rest. |

## What the plugin runs

Only these `gh` commands, each stopped after 20 seconds or 2 MiB of output. `<repo>` is a watched repository and `<branch>` its default branch, usually `main`.

| Command | Reads |
| --- | --- |
| `gh issue list --repo=<repo> --state=open --label=needs-owner --limit=100 --json=number,title,createdAt` | the Inbox |
| `gh issue list --repo=<repo> --state=open --label=cl:ready-for-agent --limit=100 --json=number` | the number of issues ready for an agent |
| `gh pr list --repo=<repo> --state=open --limit=50 --json=number,title,isDraft,reviewDecision,statusCheckRollup` | open pull requests |
| `gh repo view --json=defaultBranchRef -- <repo>` | the name of the default branch |
| `gh run list --repo=<repo> --branch=<branch> --event=push --limit=100 --json=workflowName,status,conclusion,createdAt` | the checks on the default branch |

On each refresh, before the `gh` commands, `cedarloom watch list --json` runs in your home folder, stopped after 55 seconds or 16 MiB of output (stdout alone). It only reads: it lists the repositories the watcher polls, and asks GitHub through `gh` for those of each watched owner.

When the Work tab opens and when you press Refresh on it, these `cedarloom` commands run in your home folder, each stopped after 55 seconds or 16 MiB of output (stdout alone, since the tab reads it as JSON). All three only read; the overview asks GitHub through `gh` once.

| Command | Shows |
| --- | --- |
| `cedarloom overview --json --since 1m` | the watcher's state, its jobs and what it holds |
| `cedarloom queue --json` | the start order and the queued issues the last poll did not reach |
| `cedarloom tasks --json --since 30d` | the last ten tasks that finished in the last 30 days, with their scores |

On a click in the Maintenance tab, and only then, these `claude` and `cedarloom` commands run in your home folder, each stopped after 55 seconds or 128 KiB of output (stdout and stderr together):

| Command | Shows |
| --- | --- |
| `claude doctor` | Claude Code's installation and settings diagnostics |
| `claude --version`, then `claude -p /skill-doctor --no-session-persistence --permission-mode plan --settings '{"disableAllHooks":true}'` | the skill doctor's report, if Claude Code is 2.1.252 or later |
| `cedarloom doctor` | CedarLoom's checks of your setup, one line per check |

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
