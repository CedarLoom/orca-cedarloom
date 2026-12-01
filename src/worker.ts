// The plugin's worker. With a status bar item, Orca keeps it running while the plugin is enabled:
// it refreshes on start, every 5 minutes, when the repositories setting changes and when a panel
// asks. It only reads: gh list and view calls, and the plugin's own settings and storage.
import type { OrcaWorkerApi } from 'orca/worker'
import { runGh, type GhRunner } from './gh-runner'
import type { Snapshot } from './protocol'
import { emptySnapshot, refresh } from './refresh'
import { parseWatchList } from './repositories'

export const REFRESH_EVERY_MS = 5 * 60 * 1000
/** The setting that lists the watched repositories. */
export const REPOS_SETTING = 'repositories'
/** The storage key the panel's tab atom lives under (persist: 'storage'). */
export const TAB_KEY = 'tab'
const STATUS_ITEM = 'inbox'

/** Time, timers and gh come in from outside, so tests run the worker without them. */
export type WorkerDeps = {
  run: GhRunner
  now: () => number
  every: (tick: () => void, ms: number) => () => void
}

let stopTimer: (() => void) | null = null

const TOOLTIPS: Record<Snapshot['status'], string> = {
  'not-loaded': 'CedarLoom: loading',
  'no-repos': 'CedarLoom: no repositories watched yet',
  'gh-missing': 'CedarLoom: the GitHub CLI (gh) was not found',
  'signed-out': 'CedarLoom: the GitHub CLI is signed out',
  ok: 'CedarLoom: open questions for you'
}

async function showCount(orca: OrcaWorkerApi, snapshot: Snapshot): Promise<void> {
  const count = snapshot.inbox.length
  const known = snapshot.status === 'ok'
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    text: known ? String(count) : '-',
    tone: known && count > 0 ? 'warning' : 'neutral',
    tooltip: TOOLTIPS[snapshot.status]
  })
}

type Refresher = { latest: () => Snapshot; refresh: () => Promise<Snapshot> }

/** At most one refresh runs: a caller during one gets that one's result. */
function createRefresher(orca: OrcaWorkerApi, deps: WorkerDeps): Refresher {
  let latest = emptySnapshot('not-loaded', [], null)
  let running: Promise<Snapshot> | null = null
  const once = async (): Promise<Snapshot> => {
    try {
      latest = await refresh(deps.run, parseWatchList(await orca.settings.get(REPOS_SETTING)), deps.now)
    } finally {
      running = null
    }
    orca.panels.post('cedarloom.updated', latest)
    await showCount(orca, latest)
    return latest
  }
  return { latest: () => latest, refresh: () => (running ??= once()) }
}

export function start(orca: OrcaWorkerApi, deps: WorkerDeps): void {
  const refresher = createRefresher(orca, deps)
  const background = (): void => {
    refresher.refresh().catch((error: unknown) => orca.log(`refresh failed: ${String(error)}`))
  }
  orca.panels.handle('cedarloom.snapshot', () => refresher.latest())
  orca.panels.handle('cedarloom.refresh', () => refresher.refresh())
  orca.commands.register('cedarloom.showInbox', async () => {
    await orca.storage.set(TAB_KEY, 'inbox')
    return `${refresher.latest().inbox.length} open questions. The CedarLoom panel in the right sidebar shows them.`
  })
  orca.settings.onDidChange(({ key }) => {
    if (key === REPOS_SETTING) background()
  })
  stopTimer?.()
  stopTimer = deps.every(background, REFRESH_EVERY_MS)
  background()
}

export default function activate(orca: OrcaWorkerApi): void {
  start(orca, {
    run: runGh,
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
