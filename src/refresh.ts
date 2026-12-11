// One refresh: the watched repositories from `cedarloom watch list`, then each one's inbox, pull
// requests, ready count and default branch, read with gh. A failed gh call costs only its own part.
import { buildArgs, ISSUE_LIMIT, type GhQuery } from './gh-shapes'
import type { GhFailure, GhRunner, StopFailure } from './gh-runner'
import { parseBranch, parseCount, parseDefaultBranch, parseInbox, parsePulls } from './github-data'
import type { FailureCode, InboxItem, ReadPart, RepoFailure, RepoRuns, Snapshot } from './protocol'
import { readWatchList, type CedarloomRunner } from './work'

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

type PartFailure = { part: ReadPart; failure: GhFailure }

type RepoLoad = { inbox: InboxItem[]; runs: RepoRuns; failures: PartFailure[] }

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
  const outcomes: [ReadPart, Outcome<unknown>][] = [['inbox', inbox], ['ready', ready], ['pulls', pulls], ['branch', branch]]
  const failures = outcomes.flatMap(([part, o]): PartFailure[] => (o.ok ? [] : [{ part, failure: o.failure }]))
  const inboxSize = inbox.ok ? inbox.value.length : 0
  const readySize = ready.ok ? ready.value : 0
  if (inboxSize >= ISSUE_LIMIT) failures.push({ part: 'inbox', failure: 'capped' })
  if (readySize >= ISSUE_LIMIT) failures.push({ part: 'ready', failure: 'capped' })
  return {
    inbox: inbox.ok ? inbox.value : [],
    runs: { repo, branch: branch.ok ? branch.value : null, pulls: pulls.ok ? pulls.value : [], ready: ready.ok ? ready.value : null },
    failures
  }
}

export function emptySnapshot(status: Snapshot['status'], ignored: string[], refreshedAt: number | null): Snapshot {
  return { status, refreshedAt, watchFailure: null, ignored, inbox: [], runs: [], failures: [] }
}

function isRepoCode(failure: GhFailure): failure is FailureCode {
  return failure !== 'gh-missing' && failure !== 'signed-out' && failure !== 'rate-limited'
}

type Gathered = { stop: StopFailure | null; loads: { repo: string; load: RepoLoad }[] }

/** One repository after the other: each already runs its reads at once, and a stop failure
 *  (gh missing, signed out, rate limited) ends the run before the next repository's calls. */
function loadInTurn(run: GhRunner, repos: readonly string[]): Promise<Gathered> {
  const start: Promise<Gathered> = Promise.resolve({ stop: null, loads: [] })
  return repos.reduce(async (previous, repo) => {
    const gathered = await previous
    if (gathered.stop !== null) return gathered
    const load = await loadRepo(run, repo)
    const stop = load.failures.map((f) => f.failure).find((f): f is StopFailure => !isRepoCode(f))
    return stop === undefined ? { stop: null, loads: [...gathered.loads, { repo, load }] } : { stop, loads: gathered.loads }
  }, start)
}

export async function refresh(run: GhRunner, cedarloom: CedarloomRunner, now: () => number): Promise<Snapshot> {
  // Nothing cancels a refresh; runCommand still stops `cedarloom` after its timeout.
  const { list: watch, failure: watchFailure } = await readWatchList(cedarloom, new AbortController().signal)
  if (watch === null) return { ...emptySnapshot('cedarloom-failed', [], now()), watchFailure }
  if (watch.repos.length === 0) return emptySnapshot('no-repos', watch.ignored, now())
  const { stop, loads } = await loadInTurn(run, watch.repos)
  if (stop !== null) return emptySnapshot(stop, watch.ignored, now())
  const snapshot = { ...emptySnapshot('ok', watch.ignored, null), watchFailure }
  for (const { repo, load } of loads) {
    snapshot.inbox.push(...load.inbox)
    snapshot.runs.push(load.runs)
    for (const { part, failure } of load.failures) {
      if (isRepoCode(failure)) snapshot.failures.push({ repo, part, code: failure } satisfies RepoFailure)
    }
  }
  snapshot.inbox.sort((a, b) => b.createdAt - a.createdAt)
  snapshot.refreshedAt = now()
  return snapshot
}
