# orca-cedarloom

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)

This plugin puts two things in one panel of [Orca](https://github.com/stablyai/orca), an app for running coding agents: the open owner steps and jobs waiting for you, and what the CedarLoom watcher on this machine runs and waits for. It is for people who use Orca and let [CedarLoom](https://github.com/CedarLoom/cedarloom) agents work on their GitHub repositories.

![The CedarLoom panel in Orca: the Inbox tab with open owner steps and a lettered question, in a dark theme](docs/images/cedarloom-inbox.png)

This plugin reads through the CedarLoom command line (`cedarloom`), focuses a matched Orca workspace's terminal when you press a job row, and lets you confirm and post a lettered answer to an Inbox question through `cedarloom answer`. It makes no other write to GitHub and changes nothing of the watcher: to reorder its queue, use `cedarloom queue move`.

## Install

You need:

- Orca 1.4.248 or later.
- The CedarLoom command line (`cedarloom`), installed with `npm install --global @cedarloom/cli` (with `gh` signed in as `cedarloom` expects).

Then:

1. Install the plugin:

   ```sh
   orca plugin install CedarLoom/orca-cedarloom
   ```

   The plugin runs its own code, so Orca does not install it yet. It prints what the plugin may do and a command to approve it, ending in `--approve` and a code. Read the list, then run that command.

2. Watch your repositories with `cedarloom watch add <owner/name>`, or every repository of an owner with `cedarloom watch add <owner>`.

## What you see next

The CedarLoom panel in Orca's right sidebar fills in, and a bell with a number appears in the status bar at the bottom of Orca.

- **Inbox tab**: every open step from `cedarloom todo --json` (`gh-login`, `plugin-update`, `watcher`, `merge`, `owner`, `needs-owner`, `needs-human`, `owner-issue` and any later kinds) and every active job from `cedarloom overview --json --since 1m` whose status is `needs-you`. A step whose question has lettered options (`A` to `D`) shows them as buttons; clicking one asks to confirm before the worker runs `cedarloom answer <owner/repo#n> <letter>` and shows the result. A job row whose `worktree` matches a local Orca workspace focuses that workspace's first terminal (falling back to GitHub if the workspace has no terminal or focus fails); other items tied to a repository and number open on GitHub, on the host `githubHost` of `cedarloom capabilities --json` names. Issues open there only when `cedarloom capabilities --json` names `github` as its issue provider, pull requests only when it names `github` as its repository provider, and a job or hold, whose number may be either, only when it names both; an item on another provider opens nothing.
- **Work tab**, from the CedarLoom command line:
  - **In progress**: the watcher's jobs, each with its repository, issues or pull requests, session provider, status badge when waiting for you, and start time;
  - **Held**: what the watcher holds back, with its reason and since when;
  - **Start order**: what starts next, from every source (a label or your queue, for example), each with the reason it still waits;
  - **Queued, not reached by the last poll**: issues in your queue the watcher has not looked at yet;
  - **Recently finished**: the last ten tasks that finished in the last 30 days, newest first, each with its outcome, score and hours to merge.

  A job row whose `worktree` matches a local Orca workspace focuses that workspace's first terminal; each other entry with an issue or pull request opens it on GitHub, under the same provider rule as the Inbox. A start opens its owner issue (a red default branch), issue (ready) or pull request (follow-up); a security alert's start opens nothing.
- **Status bar**: the number of items in the Inbox, in the warning color while any are open or a read was partial. Click it (or run `CedarLoom: Show the inbox` from Orca's command palette) to switch the panel to the Inbox tab.

The plugin refreshes when Orca starts, when you open the panel, when you press Refresh, and every 5 minutes. During Refresh, the last Inbox and Work data stay shown and only the header shows a spinner. The Work tab reads the watcher when you open the tab and when you press Refresh on it.

## When something is wrong

| The panel says | Do this |
| --- | --- |
| CedarLoom command line not found | Install it with `npm install --global @cedarloom/cli`, then press Refresh. Both tabs say this. |
| Update CedarLoom | Update the command line with `cedarloom update`: it prints no [JSON contract](https://github.com/CedarLoom/cedarloom/blob/main/cli/README.md#json-contract) or an older one than the 6.0, or a later minor of 6, that the panel reads, so the panel reads nothing else. |
| Update this panel | The command line prints a JSON contract of a newer major than the panel reads; update this plugin. |
| Inbox may be short | `cedarloom todo` could not read every step. Run `cedarloom todo` in a terminal to see why. |
| Watcher not running | Start it with `cedarloom start` in a terminal. |
| cedarloom `<command>` failed | Run that command (for example `cedarloom todo` or `cedarloom overview`) in a terminal to see why it failed, then press Refresh. |

## What the plugin runs

All commands run `cedarloom` directly in your home folder (never through a shell), stopped after 55 seconds or 16 MiB of output on stdout. Only `cedarloom answer` writes, and only after you confirm a button click in the Inbox.

Before each refresh and each Work tab read, the panel runs `cedarloom capabilities --json` and reads on only when the JSON contract it prints is 6.0 or a later minor of 6. A test fails when the pinned `@cedarloom/cli` dev dependency prints another major, so a CLI release that moves the contract is met by a panel update.

On each refresh:

| Command | Shows |
| --- | --- |
| `cedarloom todo --json` | open owner steps for the Inbox |
| `cedarloom overview --json --since 1m` | active jobs, including jobs with status `needs-you` for the Inbox |

When the Work tab opens and when you press Refresh on it:

| Command | Shows |
| --- | --- |
| `cedarloom overview --json --since 1m` | the watcher's state, its jobs and what it holds |
| `cedarloom queue --json` | the start order and the queued issues the last poll did not reach |
| `cedarloom tasks --json --since 30d` | the last ten tasks that finished in the last 30 days, with their scores |

When you confirm a lettered option on an Inbox question:

| Command | Does |
| --- | --- |
| `cedarloom answer <owner/repo#n> <letter> [--question <id>]` | checks the newest question again and posts your chosen option as you |

## Development

```sh
npm ci --ignore-scripts
orca plugin dev load .
```

The second command loads this folder into Orca as a plugin under development and prints what it grants along with the `--approve <fingerprint>` command to run before it starts. [AGENTS.md](https://github.com/CedarLoom/orca-cedarloom/blob/main/AGENTS.md) lists the checks a change must pass.

## Issues

Bugs and plans are tracked in the [issues](https://github.com/CedarLoom/orca-cedarloom/issues) of this repository.

## License

MIT, see [LICENSE](https://github.com/CedarLoom/orca-cedarloom/blob/main/LICENSE).
