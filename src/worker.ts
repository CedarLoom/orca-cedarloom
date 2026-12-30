// The plugin's worker. With a status bar item, Orca keeps it running while the plugin is enabled:
// it refreshes on start, every 5 minutes and when a panel asks. `cedarloom` runs read-only
// (`capabilities`, then `todo`, `overview`, `queue`, `tasks`, `run list`, `usage` unless its JSON contract is too old) plus the one confirmed write (`answer`); Orca's
// `workspace.list`, `terminal.list` and `terminal.focus` match a job's worktree to its Orca
// workspace and focus its first terminal. The other write is `orca plugin update` of this plugin, when the owner
// presses Update (src/update.ts).
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { runCedarloom, runOrca, type CedarloomRunner } from './cedarloom-runner'
import { emptySnapshot, inboxOf, type AnswerOutcome, type Snapshot } from './protocol'
import { createUpdater, type UpdateDeps, type Updater } from './update'
import { answerQuestion, parseAnswerInput, readSnapshot, readWork, type WorkspaceEntry, type WorkspaceLister } from './work'

const REFRESH_EVERY_MS = 5 * 60 * 1000
/** The storage key the panel's tab atom lives under (persist: 'storage'). */
const TAB_KEY = 'tab'
const STATUS_ITEM = 'inbox'

/** Time, timers, the commands, the plugin folder and the network come in from outside, so tests run the worker without them. */
export type WorkerDeps = UpdateDeps & {
  cedarloom: CedarloomRunner
  every: (tick: () => void, ms: number) => () => void
}

let stopTimer: (() => void) | null = null
const activeAborts = new Set<AbortController>()

function statusTooltip(snapshot: Snapshot, partial: boolean): string {
  if (snapshot.status === 'not-loaded') return 'CedarLoom: loading'
  if (snapshot.status === 'cedarloom-failed') {
    const code = Array.isArray(snapshot.todo) ? null : snapshot.todo.code
    if (code === 'cedarloom-missing') return 'CedarLoom: the CedarLoom command line was not found'
    if (code === 'contract') return 'CedarLoom: the command line is too old for this panel; open the panel'
    return 'CedarLoom: could not read the inbox with cedarloom'
  }
  if (snapshot.newerContract !== null) return 'CedarLoom: newer than this panel was tested with, the count may be short'
  return partial ? 'CedarLoom: some reads failed, the count may be short' : 'CedarLoom: open items for you'
}

/** After a failed or warned read the count may be short: say so instead of a calm zero. */
function shownCount(snapshot: Snapshot): string {
  const { count, partial } = inboxOf(snapshot)
  return partial ? `${count}?` : String(count)
}

async function showCount(orca: OrcaWorkerApi, snapshot: Snapshot): Promise<void> {
  const { count, partial } = inboxOf(snapshot)
  const known = snapshot.status === 'ok'
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    text: known ? shownCount(snapshot) : '-',
    tone: known && (count > 0 || partial) ? 'warning' : 'neutral',
    tooltip: statusTooltip(snapshot, partial)
  })
}

async function listWorkspaces(orca: OrcaWorkerApi, signal: AbortSignal): Promise<readonly WorkspaceEntry[]> {
  if (!orca.host.has('workspace.list') || !orca.host.has('terminal.list') || !orca.host.has('terminal.focus')) {
    return []
  }
  try {
    const { workspaces } = await orca.host.call('workspace.list', undefined, { signal })
    return workspaces
  } catch (error: unknown) {
    orca.log(`workspace.list failed: ${String(error)}`)
    return []
  }
}

function createTerminalFocuser(orca: OrcaWorkerApi): (workspaceId: string, signal: AbortSignal) => Promise<{ focused: boolean }> {
  let latest = 0
  return async (workspaceId, signal) => {
    const seq = ++latest
    if (!orca.host.has('terminal.list') || !orca.host.has('terminal.focus')) return { focused: false }
    try {
      const { terminals } = await orca.host.call('terminal.list', { workspaceId }, { signal })
      const first = terminals[0]
      if (first === undefined || seq !== latest) return { focused: false }
      return await orca.host.call('terminal.focus', { terminalId: first.id }, { signal })
    } catch (error: unknown) {
      orca.log(`terminal.focus failed: ${String(error)}`)
      return { focused: false }
    }
  }
}

function validWorkspaceId(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || !('workspaceId' in input)) return null
  const { workspaceId } = input as { workspaceId?: unknown }
  return typeof workspaceId === 'string' && workspaceId !== '' ? workspaceId : null
}

const wantsUsage = (input: unknown): boolean => !(typeof input === 'object' && input !== null && 'usage' in input && input.usage === false)

type Refresher = { latest: () => Snapshot; refresh: () => Promise<Snapshot>; refreshFresh: () => Promise<Snapshot> }

/** At most one refresh runs: a caller during one gets that one's result. `refreshFresh` runs a
 *  brand-new read after any active one settles, so post-write state is never masked by a stale poll. */
function createRefresher(orca: OrcaWorkerApi, deps: WorkerDeps, updater: Updater, signal: AbortSignal): Refresher {
  const workspaces: WorkspaceLister = (s) => listWorkspaces(orca, s)
  let latest = emptySnapshot()
  let running: Promise<Snapshot> | null = null
  let checking: Promise<void> | null = null
  // The release check asks `orca` or GitHub, so it follows the Inbox instead of holding it.
  const checkRelease = async (): Promise<void> => {
    const release = await updater.release(signal)
    if (signal.aborted || release === latest.update.release) return
    latest = { ...latest, update: { ...latest.update, release } }
    orca.panels.post('cedarloom.updated', latest)
  }
  const once = async (): Promise<Snapshot> => {
    try {
      const [read, command] = await Promise.all([readSnapshot(deps.cedarloom, deps.now, signal, workspaces), updater.command()])
      latest = { ...read, update: { command, release: latest.update.release } }
    } finally {
      running = null
    }
    if (!signal.aborted) {
      orca.panels.post('cedarloom.updated', latest)
      checking ??= checkRelease().finally(() => {
        checking = null
      })
      await showCount(orca, latest)
    }
    return latest
  }
  const refresh = (): Promise<Snapshot> => (running ??= once())
  const refreshFresh = async (): Promise<Snapshot> => {
    if (running !== null) await running.catch(() => undefined)
    return signal.aborted ? latest : refresh()
  }
  return { latest: () => latest, refresh, refreshFresh }
}

function createAnswerRunner(
  deps: WorkerDeps,
  refresher: Refresher,
  signal: AbortSignal,
  onError: (error: unknown) => void
): (input: unknown) => Promise<AnswerOutcome> {
  const inFlight = new Set<string>()
  return async (input) => {
    const parsed = parseAnswerInput(input)
    if (parsed === null) {
      return { ok: false, target: '', letter: 'A', code: 'invalid-input', exitStatus: null, message: 'Invalid answer target or option letter.' }
    }
    const key = parsed.target.toLowerCase()
    if (inFlight.has(key)) {
      return { ok: false, target: parsed.target, letter: parsed.letter, code: 'in-flight', exitStatus: null, message: `An answer for ${parsed.target} is already running.` }
    }
    inFlight.add(key)
    let outcome: AnswerOutcome
    try {
      outcome = await answerQuestion(deps.cedarloom, parsed, signal)
    } catch (error: unknown) {
      inFlight.delete(key)
      throw error
    }
    const mayHavePosted = outcome.ok || outcome.code === 'timeout' || outcome.code === 'too_large' || outcome.code === 'failed'
    if (!mayHavePosted) {
      inFlight.delete(key)
      return outcome
    }
    // Keep the target locked until a fresh post-answer snapshot lands; return the answer outcome
    // immediately so a slow refresh cannot time out the panel request after the write may have landed.
    void refresher
      .refreshFresh()
      .catch(onError)
      .finally(() => {
        inFlight.delete(key)
      })
    return outcome
  }
}

export function start(orca: OrcaWorkerApi, deps: WorkerDeps): void {
  const onError = (error: unknown): void => orca.log(`refresh failed: ${String(error)}`)
  const controller = new AbortController()
  activeAborts.add(controller)
  const workspaces: WorkspaceLister = (signal) => listWorkspaces(orca, signal)
  const focusFirstTerminal = createTerminalFocuser(orca)
  const updater = createUpdater(deps, orca.storage, (message) => orca.log(message))
  const refresher = createRefresher(orca, deps, updater, controller.signal)
  const runAnswer = createAnswerRunner(deps, refresher, controller.signal, onError)
  const background = (): void => {
    refresher.refresh().catch(onError)
  }
  orca.panels.handle('cedarloom.snapshot', () => refresher.latest())
  orca.panels.handle('cedarloom.refresh', () => refresher.refresh())
  // A deactivate stops these reads too, not only the panel's own abort.
  orca.panels.handle('cedarloom.work', (input, { signal }) => readWork(deps.cedarloom, AbortSignal.any([controller.signal, signal]), workspaces, wantsUsage(input)))
  // Its own signal: an update stops this worker, and that must not kill the command doing it.
  orca.panels.handle('cedarloom.update', () => updater.update(new AbortController().signal))
  orca.panels.handle('cedarloom.focusTerminal', (input, { signal }) => {
    const workspaceId = validWorkspaceId(input)
    return workspaceId === null ? { focused: false } : focusFirstTerminal(workspaceId, AbortSignal.any([controller.signal, signal]))
  })
  orca.panels.handle('cedarloom.answer', (input) => runAnswer(input))
  orca.commands.register('cedarloom.showInbox', async () => {
    await orca.storage.set(TAB_KEY, 'inbox')
    const latest = refresher.latest()
    const { partial } = inboxOf(latest)
    if (latest.status !== 'ok') return statusTooltip(latest, partial)
    return `${shownCount(latest)} open items. The CedarLoom panel in the right sidebar shows them.`
  })
  stopTimer?.()
  stopTimer = deps.every(background, REFRESH_EVERY_MS)
  background()
}

/** @public Orca loads it. */
export default function activate(orca: OrcaWorkerApi): void {
  start(orca, {
    cedarloom: runCedarloom,
    orca: runOrca,
    // Orca imports this file from the plugin's own folder.
    pluginDir: dirname(dirname(fileURLToPath(import.meta.url))),
    fetch,
    now: Date.now,
    every: (tick, ms) => {
      const timer = setInterval(tick, ms)
      return () => clearInterval(timer)
    }
  })
}

/** @public Orca calls it. */
export function deactivate(): void {
  stopTimer?.()
  stopTimer = null
  for (const controller of activeAborts) controller.abort()
  activeAborts.clear()
}
