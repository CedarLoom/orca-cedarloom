// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** One open issue labeled `needs-owner`. `title` is untrusted text from GitHub. */
export type InboxItem = {
  repo: string
  number: number
  title: string
  createdAt: number
}

/** The default branch: the newest completed run of each workflow on it. */
export type BranchState = {
  name: string
  result: 'passing' | 'failing' | 'none'
  running: boolean
}

export type PullRequest = {
  number: number
  title: string
  draft: boolean
  checks: 'passing' | 'failing' | 'pending' | 'none'
  review: 'approved' | 'changes-requested' | 'review-required' | 'none'
}

/** Why one read for a repository failed, as a code, never a stack trace. `capped`: the list
 *  reached its limit, so more may exist. */
export type FailureCode = 'refused' | 'not_found' | 'timeout' | 'too_large' | 'bad_output' | 'gh_failed' | 'capped'

/** Which read of a repository: the inbox, the ready count, pull requests or the default branch. */
export type ReadPart = 'inbox' | 'ready' | 'pulls' | 'branch'

export type RepoFailure = { repo: string; part: ReadPart; code: FailureCode }

export type RepoRuns = {
  repo: string
  branch: BranchState | null
  pulls: PullRequest[]
  ready: number | null
}

/** `cedarloom-failed`: `cedarloom watch list` gave no repositories; `watchFailure` says why.
 *  With `ok`, a `watchFailure` means the CLI warned and the list may be short. */
export type SnapshotStatus = 'not-loaded' | 'cedarloom-failed' | 'no-repos' | 'gh-missing' | 'signed-out' | 'rate-limited' | 'ok'

export type Snapshot = {
  status: SnapshotStatus
  refreshedAt: number | null
  watchFailure: WorkFailure | null
  /** Watched names that are not `owner/name` or come after the first 20; never passed to gh. */
  ignored: string[]
  inbox: InboxItem[]
  runs: RepoRuns[]
  failures: RepoFailure[]
}

/** `claude`: `claude doctor`. `skills`: `claude -p "/skill-doctor"`, a Claude Code run.
 *  `cedarloom`: `cedarloom doctor`. */
export type DoctorName = 'claude' | 'skills' | 'cedarloom'

/** Why a doctor run failed. `too_old`: Claude Code is older than the skill doctor needs. */
export type DoctorFailure = 'claude-missing' | 'cedarloom-missing' | 'timeout' | 'too_large' | 'too_old' | 'failed'

/** `output` is the command's text (its stderr too on a failure), shown as text only. */
export type DoctorResult = { failure: DoctorFailure | null; exitStatus: number | null; output: string }

/** A job the local watcher runs (`cedarloom overview --json`, `inProgress`): its issues or pull
 *  requests and their titles, untrusted text from GitHub. `started` is null when unreadable. */
export type WorkJob = { kind: string; repo: string; numbers: number[]; titles: string[]; sessionProvider: string; started: number | null }

/** A hold the watcher logged (`held`): `at` is `owner/repo#n` or another log key, `reason` its text. */
export type WorkHold = { at: string; time: number | null; reason: string }

/** One start of `cedarloom queue --json`, in start order. `held` is null once it started. */
export type WorkStart = { class: string; source: string; repo: string; number: number | null; title: string; priority: string; held: string | null }

/** A finished task of `cedarloom tasks --json`: its issue and pull request (either may be null), its
 *  outcome (`merged`, `closed`, `failed` ...), score from 0 to 100, end time, and time to merge in ms (null unless merged). */
export type WorkTask = { repo: string; issue: number | null; pr: number | null; outcome: string; score: number; ended: number; toMerge: number | null }

/** Why a `cedarloom` read failed: a doctor failure of the command, or `bad_output` for JSON of another shape.
 *  `too_old`: the CLI has no `tasks` command yet. */
export type WorkFailure = { command: 'overview' | 'queue' | 'tasks' | 'watch list'; code: DoctorFailure | 'bad_output'; exitStatus: number | null }

/** The Work tab's data. `unreached`: queued issues (`owner/repo#n`) the watcher's last poll did not reach.
 *  `finished`: the last ten finished tasks, newest first, or why their read failed. */
export type Work = {
  failure: WorkFailure | null
  watcherRunning: boolean
  jobs: WorkJob[]
  held: WorkHold[]
  starts: WorkStart[]
  unreached: string[]
  finished: WorkTask[] | WorkFailure
}

declare module 'orca' {
  interface PluginRequests {
    /** Runs one doctor on click and answers with its text. */
    'cedarloom.doctor': { input: DoctorName; output: DoctorResult }
    /** Runs `cedarloom overview --json`, `cedarloom queue --json` and `cedarloom tasks --json` for the Work tab. */
    'cedarloom.work': { output: Work }
    /** The last snapshot, without running gh. */
    'cedarloom.snapshot': { output: Snapshot }
    /** Runs `cedarloom watch list --json`, then gh for every watched repository (or joins the refresh already running). */
    'cedarloom.refresh': { output: Snapshot }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after each refresh. */
    'cedarloom.updated': Snapshot
  }
}
