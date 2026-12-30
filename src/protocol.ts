// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** Why a `cedarloom` run failed. */
export type CommandFailure = 'cedarloom-missing' | 'timeout' | 'too_large' | 'failed'

/** The JSON contract of the `cedarloom` command the worker's parsers read (cli/README.md#json-contract in CedarLoom/cedarloom):
 *  a command whose `capabilities --json` prints a major from `oldest` to `newest` fits, as the fields the parsers read are the same in
 *  each. An older one is not read; a newer one is, with a warning and without answers (`Snapshot.newerContract`). The one place the versions are written: src/contract.test.ts fails when the pinned @cedarloom/cli prints another major. */
export const CLI_CONTRACT = { oldest: 7, newest: 14 } as const

/** Why a `cedarloom` read failed: a command failure, `bad_output` for JSON of another shape, or `contract` when the JSON contract
 *  `cedarloom capabilities --json` prints is older than `CLI_CONTRACT`; then `contract` holds it as `major.minor`, null for none.
 *  A failed `capabilities` carries the first safe line of what it printed as `message`. */
export type WorkFailure = {
  command: 'capabilities' | 'todo' | 'overview' | 'queue' | 'tasks' | 'run list' | 'usage'
  code: CommandFailure | 'bad_output' | 'contract'
  exitStatus: number | null
  contract?: string | null
  message?: string
}

/** Allowed option letters for `cedarloom answer <owner/repo#n> <letter>`. */
export type AnswerLetter = 'A' | 'B' | 'C' | 'D'

/** One lettered option on an Inbox question step. `label` is untrusted text. */
export type QuestionOption = {
  letter: AnswerLetter
  label: string
  recommended: boolean
}

/** Request payload to answer an owner question through `cedarloom answer`. */
export type AnswerRequest = {
  target: string
  letter: AnswerLetter
  questionId: string
}

/** Result of running `cedarloom answer <owner/repo#n> <letter>`. */
export type AnswerOutcome =
  | { ok: true; target: string; letter: AnswerLetter; summary: string }
  | {
      ok: false
      target: string
      letter: AnswerLetter
      code: CommandFailure | 'invalid-input' | 'refused' | 'in-flight'
      exitStatus: number | null
      message: string
    }

/** The open owner question of a step: the id its answer names, and its lettered options. */
export type StepQuestion = { id: string; options: QuestionOption[] }

/** One owner step from `cedarloom todo --json`. `target`, `reason`, `page` and option labels are untrusted text. */
export type TodoStep = {
  kind: string
  target: string
  reason: string
  command: string[] | null
  /** The URL where the owner does the step by hand, null for none. */
  page: string | null
  question?: StepQuestion
  /** Set when the step asks a question the panel offers no answer to: it could not read it, or the contract is newer. */
  hiddenQuestion?: true
}

/** A job the local watcher runs (`cedarloom overview --json`, `inProgress`): its issues or pull
 *  requests and their titles, untrusted text from GitHub. `started` is null when unreadable.
 *  `workspaceId` is the matched local Orca workspace id, or null when no workspace matches. */
export type WorkJob = {
  kind: string
  repo: string
  numbers: number[]
  titles: string[]
  sessionProvider: string
  status: string
  started: number | null
  workspaceId: string | null
  /** Its token use against its cap (`metrics.tokens`), or null when the CLI prints none. */
  tokens: TokenUse | null
}

/** `used` is null before the watcher's first read, `cap` is null without one. */
export type TokenUse = { used: number | null; cap: number | null }

/** An open flow run of `cedarloom run list --json`. `tracker` names an outside tracker whose issue `issue` is, else null.
 *  `waiting` is what the run waits for, null while nothing holds it; its `reason` is untrusted text. */
export type WorkRun = {
  runId: string
  repo: string
  tracker: string | null
  issue: number | null
  pr: number | null
  step: string | null
  waiting: { kind: 'gate' | 'question' | 'hold'; reason: string } | null
}

/** One usage window of an agent account: percent used, the line the watcher holds starts at, and its reset time. */
export type UsageWindow = { pct: number; line: number; resetsAt: number | null }

/** One agent account of `cedarloom usage --json`. */
export type WorkAccount = { agent: string; account: number; readAt: number; fiveHour: UsageWindow; sevenDay: UsageWindow }

/** A hold the watcher logged (`held`): `at` is `owner/repo#n` or another log key, `reason` its text. */
export type WorkHold = { at: string; time: number | null; reason: string }

/** One start of `cedarloom queue --json`, in start order. `held` is null once it started. */
export type WorkStart = {
  class: string
  source: string
  repo: string
  number: number | null
  title: string
  priority: string
  held: string | null
}

/** A finished task of `cedarloom tasks --json`: its issue and pull request (either may be null), its
 *  outcome (`merged`, `closed`, `failed` ...), score from 0 to 100 (null for one that ended in the queue), end time, and time to merge in ms (null unless merged). */
export type WorkTask = {
  repo: string
  /** The outside tracker whose issue `issue` is, null for one of `repo` and before contract 13, which does not say. */
  tracker: string | null
  issue: number | null
  pr: number | null
  outcome: string
  score: number | null
  ended: number
  toMerge: number | null
  /** Its main sessions' and subagents' tokens, without cache reads; null when the task has none. */
  tokens: number | null
}

/** Whether the CLI reads issues and pull requests through GitHub (`providers` of `cedarloom capabilities --json`): the panel
 *  links an issue or pull request only then, on `host`, the GitHub host the CLI's links lead to. */
export type GitHubLinks = { issues: boolean; pulls: boolean; host: string }

/** `cedarloom-failed`: both `todo` and `overview` failed, or `capabilities` stopped both. With `ok`, one of them or `todoPartial`
 *  may still report a partial read. */
type SnapshotStatus = 'not-loaded' | 'ok' | 'cedarloom-failed'

/** How this panel can update itself. `command` is the `orca plugin update <key>` of this installed copy, null for a
 *  development folder, which shows no Update button. `release` is a newer release, null for none or with the check off. */
export type PanelUpdate = { command: string | null; release: string | null }

export const NO_UPDATE: PanelUpdate = { command: null, release: null }

/** What `orca plugin update` did. `command` is for the owner to read and run in a terminal: after `approval` it approves
 *  the new access that `grants`, Orca's own lines, lists; the plugin itself never approves. */
export type UpdateOutcome =
  | { kind: 'updated'; version: string }
  | { kind: 'unchanged'; message: string }
  | { kind: 'approval'; command: string; grants: string[] }
  | { kind: 'failed'; message: string; command: string | null }

export type Snapshot = {
  status: SnapshotStatus
  refreshedAt: number | null
  /** Open owner steps from `cedarloom todo --json`, or why reading them failed. */
  todo: TodoStep[] | WorkFailure
  /** True when `cedarloom todo --json` exited 1 with valid JSON, so some steps may be missing. */
  todoPartial: boolean
  /** Active jobs from `cedarloom overview --json --since 1m`, or why reading them failed. */
  jobs: WorkJob[] | WorkFailure
  /** The JSON contract as `major.minor` when it is newer than `CLI_CONTRACT`, else null: the rows may then be wrong or short. */
  newerContract: string | null
  github: GitHubLinks
  update: PanelUpdate
}

/** The Work tab's data. `unreached`: queued issues (`owner/repo#n`) the watcher's last poll did not reach.
 *  `finished`: the last ten finished tasks, newest first, or why their read failed. `runs` and `accounts` likewise;
 *  `accounts` is null with Show usage off, which does not read them. */
export type Work = {
  failure: WorkFailure | null
  watcherRunning: boolean
  runs: WorkRun[] | WorkFailure
  /** Runs `cedarloom run list` could not read, so `runs` leaves them out. */
  unreadableRuns: number
  accounts: WorkAccount[] | WorkFailure | null
  jobs: WorkJob[]
  held: WorkHold[]
  starts: WorkStart[]
  unreached: string[]
  finished: WorkTask[] | WorkFailure
  github: GitHubLinks
}

export const NO_GITHUB: GitHubLinks = { issues: false, pulls: false, host: 'github.com' }

export function emptySnapshot(): Snapshot {
  return { status: 'not-loaded', refreshedAt: null, todo: [], todoPartial: false, jobs: [], newerContract: null, github: NO_GITHUB, update: NO_UPDATE }
}

/** The Inbox items in a snapshot and whether a failed or warned read, or a newer contract, may have left items out. */
export function inboxOf(snapshot: Snapshot): { steps: TodoStep[]; needsYou: WorkJob[]; count: number; partial: boolean } {
  const steps = Array.isArray(snapshot.todo) ? snapshot.todo : []
  const needsYou = Array.isArray(snapshot.jobs) ? snapshot.jobs.filter((j) => j.status === 'needs-you') : []
  const partial = snapshot.newerContract !== null || snapshot.todoPartial || !Array.isArray(snapshot.todo) || !Array.isArray(snapshot.jobs)
  return { steps, needsYou, count: steps.length + needsYou.length, partial }
}

declare module 'orca' {
  interface PluginRequests {
    /** Runs `cedarloom capabilities --json`, then, unless its contract is too old, `cedarloom overview --json --since 1m`, `cedarloom queue --json`,
     *  `cedarloom tasks --json --since 30d`, `cedarloom run list --json` and, unless `usage` is false, `cedarloom usage --json` for the Work tab. */
    'cedarloom.work': { input: { usage: boolean }; output: Work }
    /** Runs `orca plugin update <this plugin's key> --json`. */
    'cedarloom.update': { output: UpdateOutcome }
    /** The last snapshot, without running cedarloom. */
    'cedarloom.snapshot': { output: Snapshot }
    /** Runs `cedarloom capabilities --json`, then, unless its contract is too old, `cedarloom todo --json` and `cedarloom overview --json --since 1m` (or joins the refresh already running). */
    'cedarloom.refresh': { output: Snapshot }
    /** Focuses the first terminal of an Orca workspace matched to a running job. */
    'cedarloom.focusTerminal': { input: { workspaceId: string }; output: { focused: boolean } }
    /** Runs `cedarloom answer <owner/repo#n> <letter>` with a fixed argument array. */
    'cedarloom.answer': { input: AnswerRequest; output: AnswerOutcome }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after each refresh. */
    'cedarloom.updated': Snapshot
  }
}
