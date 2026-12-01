// One refresh: every watched repository's inbox, pull requests, ready count and default branch,
// read with gh through the runner it is given. A failed call costs only its own part.
import { buildArgs, type GhQuery } from './gh-shapes'
import type { GhFailure, GhRunner } from './gh-runner'
import { parseBranch, parseCount, parseDefaultBranch, parseInbox, parsePulls } from './github-data'
import type { FailureCode, InboxItem, RepoFailure, RepoRuns, Snapshot } from './protocol'
import type { WatchList } from './repositories'

type Outcome<T> = { ok: true; value: T } | { ok: false; failure: GhFailure }

async function call<T>(run: GhRunner, query: GhQuery, parse: (stdout: string) => T): Promise<Outcome<T>> {
  const result = await run(buildArgs(query))
  if (!result.ok) return result
  try {
    return { ok: true, value: parse(result.stdout) }
  } catch {
    return { ok: false, failure: 'bad_output' }
  }
}

type RepoLoad = { inbox: InboxItem[]; runs: RepoRuns; failures: GhFailure[] }

async function loadBranch(run: GhRunner, repo: string): Promise<Outcome<RepoRuns['branch']>> {
  const name = await call(run, { shape: 'default-branch', repo }, parseDefaultBranch)
  if (!name.ok) return name
  return call(run, { shape: 'runs', repo, branch: name.value }, (stdout) => parseBranch(name.value, stdout))
}

async function loadRepo(run: GhRunner, repo: string): Promise<RepoLoad> {
  const [inbox, ready, pulls, branch] = await Promise.all([
    call(run, { shape: 'inbox', repo }, (stdout) => parseInbox(repo, stdout)),
    call(run, { shape: 'ready', repo }, parseCount),
    call(run, { shape: 'pulls', repo }, parsePulls),
    loadBranch(run, repo)
  ])
  const failures = [inbox, ready, pulls, branch].flatMap((o) => (o.ok ? [] : [o.failure]))
  return {
    inbox: inbox.ok ? inbox.value : [],
    runs: { repo, branch: branch.ok ? branch.value : null, pulls: pulls.ok ? pulls.value : [], ready: ready.ok ? ready.value : null },
    failures: [...new Set(failures)]
  }
}

export function emptySnapshot(status: Snapshot['status'], ignored: string[], refreshedAt: number | null): Snapshot {
  return { status, refreshedAt, ignored, inbox: [], runs: [], failures: [] }
}

function isRepoCode(failure: GhFailure): failure is FailureCode {
  return failure !== 'gh-missing' && failure !== 'signed-out'
}

export async function refresh(run: GhRunner, watch: WatchList, now: () => number): Promise<Snapshot> {
  if (watch.repos.length === 0) return emptySnapshot('no-repos', watch.ignored, now())
  const snapshot = emptySnapshot('ok', watch.ignored, null)
  for (const repo of watch.repos) {
    // oxlint-disable-next-line no-await-in-loop -- one repository at a time keeps gh processes few and stops early
    const load = await loadRepo(run, repo)
    const stop = load.failures.find((f) => !isRepoCode(f))
    if (stop === 'gh-missing' || stop === 'signed-out') return emptySnapshot(stop, watch.ignored, now())
    snapshot.inbox.push(...load.inbox)
    snapshot.runs.push(load.runs)
    snapshot.failures.push(...load.failures.filter(isRepoCode).map((code): RepoFailure => ({ repo, code })))
  }
  snapshot.inbox.sort((a, b) => b.createdAt - a.createdAt)
  snapshot.refreshedAt = now()
  return snapshot
}
