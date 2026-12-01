# P0b trial: plugin runtime and prompt delivery

Results of the runtime trial for the plugin's later work (#1 to #4), run with a scratch plugin from the `worker-panel` template and a new, empty folder as the scratch workspace. The scratch plugin is not part of this repository.

## Setup

- Orca 1.4.283 (`orca --version`), desktop app on macOS (arm64); the typings name host methods up to host API 1.10.
- Scratch plugin `local.p0b-scratch`, loaded with `orca plugin dev load --approve` and unloaded after the trial. Capabilities: `storage:own`, `workspace:read`, `agent:read`, `agent:launch`, `terminal:send`, `terminal:read`, `workspace:write`; event `agent.status.changed`.
- `agent:launch`, `terminal:read` and `workspace:write` need `engines.orca` `>=1.4.248`: `orca plugin validate` refuses the manifest with `>=1.4.246`, the value this repository's manifest has today.
- The worker handlers were called with `orca plugin dev request`; the panel was captured with `orca plugin shot`.

## Results

| Done-when item | Result | Observed |
|---|---|---|
| Worker Node and path | pass | `process.versions.node` 24.22.3, `process.versions.electron` 45.4.1; `process.execPath` is Orca's Electron helper (`Orca.app/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper`), not a `node` binary. The machine's own Node on `PATH` is 26.13.0 and is not used. |
| Spawn `cedarloom --version` | partial | The CLI is not installed on the trial machine: the child's `error` event gives `ENOENT` (`spawn cedarloom ENOENT`) and the worker keeps running. As a control, `git --version` resolved through `PATH` and exited 0: the worker gets the login shell's `PATH` (Homebrew and user bin folders included). A run with the CLI installed is still open. |
| Child alive across two requests | pass | A `cat` child answered two requests with the same pid (spawned on the first, reused on the second). `orca plugin restart` ended the child with the worker; the next request had to spawn a new one. |
| Frame loads a two-file bundle | pass | HTML panel `frame/index.html` loads the module `app.js`, which imports `./chunk.js`; both ran, and the frame's `orca.plugin.request` reached the worker (its log shows the mark set by `chunk.js`). |
| Prompt flow of #2, as written | fails at the send | See the timeline below: `terminal.sendText` is refused for a terminal outside the focused workspace. |
| Prompt flow with focus | pass | After `terminal.focus` and a wait until `workspace.readContext` lists the terminal, the send was accepted, the terminal turned `working` and Claude answered. |
| Copy fallback | pass (rendered) | For the refused delivery the panel shows "not confirmed (send refused)", the exact prompt and a Copy button, in the scratch plugin's HTML panel. The Copy click and the clipboard write were not exercised (`orca plugin shot --act` refuses HTML panels), and this repository's `ui: "components"` panel was not tried: both are open. |

## Prompt delivery timeline

One Claude, launched with `agent.launch` and no prompt in the scratch workspace; prompt `Reply with the word ready and nothing else.`. Times are from the `agent.launch` call unless stated.

| Time | Step |
|---|---|
| 70 ms | `agent.launch` returns the `terminalId`. |
| 1.84 s | First `agent.status.changed` for that terminal: `done`, title "Claude Code". `terminal.read` a few seconds later showed Claude idle at its input prompt; no folder-trust dialog appeared in the new folder. |
| 1.85 s | `terminal.sendText` (single line, `enter: true`) rejected: `action_failed`, "terminal is outside the active worktree". Another workspace was focused in Orca's window. |

Second attempt on the same terminal:

| Time after `terminal.focus` | Step |
|---|---|
| 0 ms | `terminal.focus` answers `{ focused: true }`. A send 86 ms later, in an earlier try, was still refused with the same error. |
| 310 ms | `workspace.readContext` lists the terminal (scratch workspace focused). `terminal.sendText` answers `{ accepted: true }`. |
| 1.08 s | `agent.status.changed`: `working` (774 ms after the send). |
| 2.2 s | `agent.status.changed`: `done`, title "Ready"; the terminal shows the prompt and the reply `ready`. |

Afterwards `workspace.open` with the earlier focused workspace's id (as `workspace.readContext` gave it) showed that workspace again, and `terminal.close` stopped the plugin-launched terminal although its workspace was no longer focused. The Claude ran for about 84 seconds.

## Other observations

- `agent.status.changed` reaches the worker for every agent on the host, including events without a `terminalId`; a delivery must match its own `terminalId`.
- Whether the first `done` (1.84 s) already means Claude takes input is open: the refused send left nothing in the terminal, and the accepted send came about a minute later.
- An open HTML panel kept its page across `orca plugin dev reload` and file edits; it ran the new code only after `orca plugin dev unload` and `dev load`.
- A new handler in a saved worker file answered `unknown_method` until `orca plugin dev reload`.
- Orca 1.4.283's manifest rule reserves ids starting with `orca-` for its official catalog, so the id `orca-cedarloom` could not be installed from another catalog; the plugin id is now `cedarloom` on main (#9). This comes from Orca's rule, not from an install in this trial (the scratch plugin used the id `p0b-scratch`). `orca plugin validate` does not report it: it accepts `orca-cedarloom`.
- `agent.launch` with a `prompt` (documented as sent once the agent is ready) was not tested in this trial, which launched one agent only. On 1.4.283 it is the candidate that avoids the focus step below.

## Consequences for #1 to #4

- #1: the plugin id is `cedarloom`, no longer `orca-cedarloom`, since ids starting with `orca-` install only from Orca's official catalog; the rename is on main (#9). The worker runs on Orca's Electron helper with Node 24 and the login `PATH`. A missing CLI is a spawn `ENOENT` with no `--json` output, so it needs its own refusal (for example "CLI not found"). A worker restart ends any child, so the worker starts the CLI per request or again on demand.
- #2: the flow needs a focus step: launch without a prompt, wait for `done` or `waiting` of that `terminalId`, `terminal.focus`, wait until `workspace.readContext` lists the terminal, `terminal.sendText`, confirm `working`. This needs the capabilities `agent:launch` (`agent.launch`), `agent:read` (`agent.status.changed`), `workspace:read` (`workspace.readContext`), `workspace:write` (`terminal.focus`) and `terminal:send` (`terminal.sendText`), and `engines.orca` `>=1.4.248`; it switches the person's window to the new chat. An `action_failed` refusal is handled like a timeout: the panel shows the prompt with Copy.
- #3: nothing in this trial changes it.
- #4: the Setup command delivers its prompt as in #2, so it needs the same focus step and the same capabilities, `agent:launch` and `agent:read` included. Status events cover all agents on the host and are filtered per workspace and terminal.
