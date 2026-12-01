// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** One open issue labeled `cl:needs-human`. `title` is untrusted text from GitHub. */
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

export type SnapshotStatus = 'not-loaded' | 'no-repos' | 'gh-missing' | 'signed-out' | 'rate-limited' | 'ok'

export type Snapshot = {
  status: SnapshotStatus
  refreshedAt: number | null
  /** Setting entries that are not `owner/name` or come after the first 20; never passed to gh. */
  ignored: string[]
  inbox: InboxItem[]
  runs: RepoRuns[]
  failures: RepoFailure[]
}

declare module 'orca' {
  interface PluginRequests {
    /** The last snapshot, without running gh. */
    'cedarloom.snapshot': { output: Snapshot }
    /** Runs gh for every watched repository (or joins the refresh already running). */
    'cedarloom.refresh': { output: Snapshot }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after each refresh. */
    'cedarloom.updated': Snapshot
  }
}
