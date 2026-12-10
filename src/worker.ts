// The plugin's worker. With a status bar item, Orca keeps it running while the plugin is enabled:
// it refreshes on start, every 5 minutes, when the repositories setting changes and when a panel
// asks. It only reads: gh list and view calls, the plugin's own settings and storage, the doctors
// (claude, cedarloom) and the Work tab's cedarloom reads when a panel asks for them.
import type { OrcaWorkerApi } from 'orca/worker'
import { isDoctorName, runCommand, runDoctor, type DoctorRunner } from './claude-doctor'
import { runGh, type GhRunner } from './gh-runner'
import type { DoctorName, Snapshot } from './protocol'
import { emptySnapshot, refresh } from './refresh'
import { parseWatchList } from './repositories'
import { readWork, type CedarloomRunner } from './work'

export const REFRESH_EVERY_MS = 5 * 60 * 1000
/** The setting that lists the watched repositories. */
export const REPOS_SETTING = 'repositories'
/** The storage key the panel's tab atom lives under (persist: 'storage'). */
export const TAB_KEY = 'tab'
const STATUS_ITEM = 'inbox'

/** Time, timers, gh and the doctor and cedarloom commands come in from outside, so tests run the worker without them. */
export type WorkerDeps = {
  run: GhRunner
  doctor: DoctorRunner
  cedarloom: CedarloomRunner
  now: () => number
  every: (tick: () => void, ms: number) => () => void
}

let stopTimer: (() => void) | null = null

const TOOLTIPS: Record<Snapshot['status'], string> = {
  'not-loaded': 'CedarLoom: loading',
  'no-repos': 'CedarLoom: no repositories watched yet',
  'gh-missing': 'CedarLoom: the GitHub CLI (gh) was not found',
  'signed-out': 'CedarLoom: the GitHub CLI is signed out',
  'rate-limited': 'CedarLoom: GitHub rate limit reached, refresh again in an hour',
  ok: 'CedarLoom: open questions for you'
}

/** After a failed or capped inbox read the count may be short: say so instead of a calm zero. */
function shownCount(snapshot: Snapshot): string {
  const partial = snapshot.failures.some((f) => f.part === 'inbox')
  return partial ? `${snapshot.inbox.length}?` : String(snapshot.inbox.length)
}

async function showCount(orca: OrcaWorkerApi, snapshot: Snapshot): Promise<void> {
  const count = snapshot.inbox.length
  const known = snapshot.status === 'ok'
  const shown = shownCount(snapshot)
  const partial = shown.endsWith('?')
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    text: known ? shown : '-',
    tone: known && (count > 0 || partial) ? 'warning' : 'neutral',
    tooltip: partial ? 'CedarLoom: some reads failed, the count may be short' : TOOLTIPS[snapshot.status]
  })
}

type Refresher = { latest: () => Snapshot; refresh: () => Promise<Snapshot>; invalidate: () => void }

/** At most one refresh runs: a caller during one gets that one's result. A setting change
 *  during a refresh queues one more, since the running one read the old list. */
function createRefresher(orca: OrcaWorkerApi, deps: WorkerDeps, onError: (error: unknown) => void): Refresher {
  let latest = emptySnapshot('not-loaded', [], null)
  let running: Promise<Snapshot> | null = null
  let stale = false
  const begin = (): Promise<Snapshot> => (running ??= once())
  const once = async (): Promise<Snapshot> => {
    try {
      latest = await refresh(deps.run, parseWatchList(await orca.settings.get(REPOS_SETTING)), deps.now)
    } finally {
      running = null
      if (stale) {
        stale = false
        begin().catch(onError)
      }
    }
    orca.panels.post('cedarloom.updated', latest)
    await showCount(orca, latest)
    return latest
  }
  const invalidate = (): void => {
    if (running === null) begin().catch(onError)
    else stale = true
  }
  return { latest: () => latest, refresh: begin, invalidate }
}

function hostError(code: string): Error {
  return Object.assign(new Error(code), { code })
}

/** One run of `task` at a time: a second request during one is refused. */
function oneAtATime<I, T>(task: (input: I, signal: AbortSignal) => Promise<T>): (input: I, signal: AbortSignal) => Promise<T> {
  let busy = false
  return async (input, signal) => {
    if (busy) throw hostError('conflict')
    busy = true
    try {
      return await task(input, signal)
    } finally {
      busy = false
    }
  }
}

/** One doctor at a time: the skill doctor is a Claude Code run, so a second click must not start
 *  another. One Work read at a time too. A closed panel or a timed-out request stops the process. */
function handleCommands(orca: OrcaWorkerApi, deps: WorkerDeps): void {
  const doctor = oneAtATime((name: DoctorName, signal) => runDoctor(name, deps.doctor, signal))
  orca.panels.handle('cedarloom.doctor', (name, { signal }) => {
    if (!isDoctorName(name)) throw hostError('invalid_params')
    return doctor(name, signal)
  })
  const work = oneAtATime((_input: undefined, signal) => readWork(deps.cedarloom, signal))
  orca.panels.handle('cedarloom.work', (_input, { signal }) => work(undefined, signal))
}

export function start(orca: OrcaWorkerApi, deps: WorkerDeps): void {
  const onError = (error: unknown): void => orca.log(`refresh failed: ${String(error)}`)
  const refresher = createRefresher(orca, deps, onError)
  const background = (): void => {
    refresher.refresh().catch(onError)
  }
  orca.panels.handle('cedarloom.snapshot', () => refresher.latest())
  orca.panels.handle('cedarloom.refresh', () => refresher.refresh())
  handleCommands(orca, deps)
  orca.commands.register('cedarloom.showInbox', async () => {
    await orca.storage.set(TAB_KEY, 'inbox')
    const latest = refresher.latest()
    if (latest.status !== 'ok') return TOOLTIPS[latest.status]
    return `${shownCount(latest)} open questions. The CedarLoom panel in the right sidebar shows them.`
  })
  orca.settings.onDidChange(({ key }) => {
    if (key === REPOS_SETTING) refresher.invalidate()
  })
  stopTimer?.()
  stopTimer = deps.every(background, REFRESH_EVERY_MS)
  background()
}

export default function activate(orca: OrcaWorkerApi): void {
  start(orca, {
    run: runGh,
    doctor: runCommand,
    cedarloom: (args, signal) => runCommand('cedarloom', args, signal, 'drop'),
    now: Date.now,
    every: (tick, ms) => {
      const timer = setInterval(tick, ms)
      return () => clearInterval(timer)
    }
  })
}

export function deactivate(): void {
  stopTimer?.()
  stopTimer = null
}
