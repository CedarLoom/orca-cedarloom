// The panel's own update: how this plugin is installed, whether a newer release exists, and `orca plugin update`
// for this plugin only. The plugin never passes `--approve`: an update that asks for more access stops at Orca, and
// the panel shows the approve command for the owner to read and run.
import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { ORCA_COMMAND, type CedarloomRunner, type CommandResult } from './cedarloom-runner'
import { NO_UPDATE, type PanelUpdate, type UpdateOutcome } from './protocol'
import { firstSafeLine, safeLines } from './work'

export const LIST_ARGS = ['plugin', 'list', '--json'] as const
export const updateArgs = (key: string): readonly string[] => ['plugin', 'update', key, '--json']
const updateCommand = (key: string): string => `${ORCA_COMMAND} plugin update ${key}`

export const RELEASE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000
// The snapshot waits for the check, so a hanging `orca` or network gives up well before a `cedarloom` read would.
const CHECK_TIMEOUT_MS = 15_000
/** The storage keys of the release check's last answer and of the panel's Check for updates switch. */
export const RELEASE_KEY = 'releaseCheck'
export const CHECK_KEY = 'checkForUpdates'

// Orca installs a plugin to `<user data>/plugins/<publisher>.<id>/<content hash>/`; a development folder runs in place.
const PLUGIN_KEY = /^[a-z0-9][a-z0-9-]*\.cedarloom$/
const CONTENT_HASH = /^[0-9a-f]{32,64}$/
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/
const GITHUB_REPO = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/
const FINGERPRINT = /^ap1-[0-9a-f]{32}$/

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const listIn = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** This plugin's Orca key when `pluginDir` is an installed copy, else null. */
export function installedKey(pluginDir: string): string | null {
  const keyDir = dirname(pluginDir)
  const key = basename(keyDir)
  const installed = basename(dirname(keyDir)) === 'plugins' && PLUGIN_KEY.test(key) && CONTENT_HASH.test(basename(pluginDir))
  return installed ? key : null
}

/** The newest `vX.Y.Z` (or `X.Y.Z`) of `versions`, without its `v`, or null. */
export function newestVersion(versions: readonly unknown[]): string | null {
  let best: number[] | null = null
  for (const version of versions) {
    const match = typeof version === 'string' ? VERSION.exec(version) : null
    if (match === null) continue
    const parts = match.slice(1).map(Number)
    if (best === null || isNewer(parts.join('.'), best.join('.'))) best = parts
  }
  return best === null ? null : best.join('.')
}

/** Whether version `a` is newer than `b`; false when either is not a version. */
export function isNewer(a: string, b: string): boolean {
  const left = VERSION.exec(a)
  const right = VERSION.exec(b)
  if (left === null || right === null) return false
  for (let i = 1; i <= 3; i += 1) {
    const difference = Number(left[i]) - Number(right[i])
    if (difference !== 0) return difference > 0
  }
  return false
}

type Installed = { version: string; kind: string; url: string }

/** This plugin's entry in `orca plugin list --json`, or null when it cannot be read or is a development folder. */
function installedEntry(output: string, key: string): Installed | null {
  const data = json(output)
  const plugins = isObject(data) && isObject(data['result']) ? listIn(data['result']['plugins']) : []
  const entry = plugins.find((p): p is Json => isObject(p) && p['pluginKey'] === key)
  if (entry === undefined || entry['isDev'] === true || typeof entry['version'] !== 'string') return null
  const source = isObject(entry['source']) ? entry['source'] : {}
  return { version: entry['version'], kind: String(source['kind']), url: String(source['url']) }
}

/** The newest release of `key` in Orca's catalog copies on disk (`<user data>/plugins-data/marketplaces/snapshots`). */
async function catalogRelease(userDataDir: string, key: string): Promise<string | null> {
  const folder = join(userDataDir, 'plugins-data', 'marketplaces', 'snapshots')
  const files = await readdir(folder)
  const snapshots = await Promise.all(files.map(async (file) => json(await readFile(join(folder, file), 'utf8'))))
  return newestVersion(snapshots.flatMap((snapshot) => releasesOf(snapshot, key)))
}

/** The versions a catalog copy lists for `key`. */
function releasesOf(snapshot: unknown, key: string): unknown[] {
  const plugins = isObject(snapshot) && isObject(snapshot['marketplace']) ? listIn(snapshot['marketplace']['plugins']) : []
  const entries = plugins.filter((p): p is Json => isObject(p) && p['id'] === key)
  return entries.flatMap((entry) => listIn(entry['releases']).map((r) => (isObject(r) ? r['version'] : null)))
}

/** The newest version tag of a GitHub repository, asked without credentials. */
async function taggedRelease(url: string, request: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const repo = GITHUB_REPO.exec(url)
  if (repo === null) return null
  const response = await request(`https://api.github.com/repos/${repo[1]}/${repo[2]}/tags?per_page=100`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'orca-cedarloom' },
    signal
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
  const tags: unknown = await response.json()
  return newestVersion(listIn(tags).map((tag) => (isObject(tag) ? tag['name'] : null)))
}

export type UpdateDeps = {
  orca: CedarloomRunner
  /** The folder this plugin runs from. */
  pluginDir: string
  now: () => number
  fetch: typeof fetch
}

type Store = { get: (key: string) => Promise<unknown>; set: (key: string, value: { checkedAt: number; latest: string | null }) => Promise<void> }

export type Updater = {
  /** What the panel shows about updating; never throws. */
  state: (signal: AbortSignal) => Promise<PanelUpdate>
  update: (signal: AbortSignal) => Promise<UpdateOutcome>
}

/** The newest release for an installed copy: a catalog install reads the catalog copy on disk, a GitHub install asks
 *  GitHub at most every 6 hours, failures included. */
async function latestRelease(deps: UpdateDeps & { store: Store }, key: string, entry: Installed, signal: AbortSignal): Promise<string | null> {
  if (entry.kind === 'marketplace') return catalogRelease(dirname(dirname(dirname(deps.pluginDir))), key)
  if (entry.kind !== 'git') return null
  const { store } = deps
  const stored = await store.get(RELEASE_KEY)
  const last = isObject(stored) ? stored : {}
  const known = typeof last['latest'] === 'string' ? last['latest'] : null
  if (typeof last['checkedAt'] === 'number' && deps.now() - last['checkedAt'] < RELEASE_CHECK_EVERY_MS) return known
  const checkedAt = deps.now()
  // A failed request still counts as this window's one, and keeps what an earlier one found.
  const latest = await taggedRelease(entry.url, deps.fetch, signal).catch(() => known)
  await store.set(RELEASE_KEY, { checkedAt, latest })
  return latest
}

/** Why `orca` answered nothing to read, or null when it did. */
function unanswered(failure: CommandResult['failure']): string | null {
  if (failure === 'cedarloom-missing') return `The ${ORCA_COMMAND} command was not found. Run this in a terminal:`
  if (failure === 'timeout') return `${ORCA_COMMAND} plugin update timed out. Check with ${ORCA_COMMAND} plugin list, or run:`
  return null
}

function done(result: Json): UpdateOutcome {
  const { status, version, reason } = result
  if (status === 'updated') return { kind: 'updated', version: String(version) }
  return { kind: 'unchanged', message: firstSafeLine(`${String(status)}: ${String(reason)}`) }
}

function parseUpdate(result: CommandResult, key: string): UpdateOutcome {
  const command = updateCommand(key)
  const silent = unanswered(result.failure)
  if (silent !== null) return { kind: 'failed', message: silent, command }
  const data = json(result.output)
  if (isObject(data) && data['ok'] === true && isObject(data['result'])) return done(data['result'])
  const error = isObject(data) && isObject(data['error']) ? data['error'] : {}
  return refused(error, command, result.stderr)
}

/** An update Orca refused: more access asked for, with the command that approves it, or any other error. */
function refused(error: Json, command: string, stderr: string | undefined): UpdateOutcome {
  const fingerprint = isObject(error['data']) ? error['data']['approvalFingerprint'] : undefined
  if (error['code'] === 'approval_required' && typeof fingerprint === 'string' && FINGERPRINT.test(fingerprint)) {
    return { kind: 'approval', command: `${command} --approve ${fingerprint}`, grants: safeLines(error['message']) }
  }
  const message = firstSafeLine(typeof error['message'] === 'string' ? error['message'] : stderr)
  return { kind: 'failed', message: message || `${ORCA_COMMAND} plugin update failed. Run it in a terminal to see why:`, command }
}

export function createUpdater(deps: UpdateDeps, store: Store, log: (message: string) => void): Updater {
  const key = installedKey(deps.pluginDir)
  // This worker runs one installed version until Orca restarts it, so one successful list read lasts.
  let entry: Installed | null = null
  const read = async (signal: AbortSignal): Promise<Installed | null> => {
    if (key !== null && entry === null) entry = installedEntry((await deps.orca(LIST_ARGS, signal)).output, key)
    return entry
  }
  const state = async (signal: AbortSignal): Promise<PanelUpdate> => {
    if (key === null) return NO_UPDATE
    const command = updateCommand(key)
    if ((await store.get(CHECK_KEY)) === false) return { command, release: null }
    const installed = await read(signal)
    const latest = installed === null ? null : await latestRelease({ ...deps, store }, key, installed, signal)
    return { command, release: installed !== null && latest !== null && isNewer(latest, installed.version) ? latest : null }
  }
  return {
    state: (signal) =>
      state(AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)])).catch((error: unknown) => {
        log(`release check failed: ${String(error)}`)
        return { command: key === null ? null : updateCommand(key), release: null }
      }),
    update: async (signal) =>
      key === null
        ? { kind: 'failed', message: 'A development folder does not update itself.', command: null }
        : parseUpdate(await deps.orca(updateArgs(key), signal), key)
  }
}
