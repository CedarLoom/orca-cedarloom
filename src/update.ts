// The panel's own update: how this plugin is installed, whether a newer release exists, and `orca plugin update`
// for this plugin only. The plugin never passes `--approve`: an update that asks for more access stops at Orca, and
// the panel shows the approve command for the owner to read and run.
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { ORCA_COMMAND, type CedarloomRunner, type CommandResult } from './cedarloom-runner'
import type { UpdateOutcome } from './protocol'
import { firstSafeLine, safeLines } from './work'

export const VERSION_ARGS = ['--version'] as const
export const updateArgs = (key: string): readonly string[] => ['plugin', 'update', key, '--json']
const updateCommand = (key: string): string => `${ORCA_COMMAND} plugin update ${key}`

export const RELEASE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000
// A hanging `orca` or network gives up, so a later refresh can check again.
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
// A ref Orca reads as a commit pin, which `orca plugin update` never moves.
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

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

type Installed = { version: string; source: Json }

const jsonFile = async (path: string): Promise<unknown> => json(await readFile(path, 'utf8'))

/** This plugin's entry in Orca's install record (`<user data>/plugins/plugins.lock.json`), or null when it cannot be
 *  read. `orca plugin list` leaves out the requested ref, so it cannot tell a commit pin. */
async function installedEntry(userDataDir: string, key: string): Promise<Installed | null> {
  const lock = await jsonFile(join(userDataDir, 'plugins', 'plugins.lock.json')).catch(() => null)
  const entry = isObject(lock) && isObject(lock['plugins']) ? lock['plugins'][key] : null
  if (!isObject(entry) || typeof entry['version'] !== 'string' || !isObject(entry['source'])) return null
  return { version: entry['version'], source: entry['source'] }
}

/** The version Orca installs for a catalog install: from the catalog it came from (same URL and ref), the first
 *  release, newest first, whose `minimumOrca` the running Orca meets. Null when there is none. */
async function catalogRelease(deps: UpdateDeps, key: string, source: Json, signal: AbortSignal): Promise<string | null> {
  const folder = join(userData(deps.pluginDir), 'plugins-data', 'marketplaces')
  const sources = await jsonFile(join(folder, 'sources.json'))
  const recorded = isObject(source['marketplace']) ? source['marketplace'] : {}
  const own = listIn(isObject(sources) ? sources['sources'] : null).find(
    (s): s is Json => isObject(s) && isObject(s['source']) && s['source']['url'] === recorded['url'] && s['source']['ref'] === recorded['ref']
  )
  if (own === undefined) return null
  const snapshot = await jsonFile(join(folder, 'snapshots', `${String(own['id'])}.v2.json`))
  const orca = /^\d+\.\d+\.\d+/.exec((await deps.orca(VERSION_ARGS, signal)).output.trim())?.[0]
  if (orca === undefined) return null
  const fits = releasesOf(snapshot, key).find(
    (r): r is Json => isObject(r) && typeof r['minimumOrca'] === 'string' && !isNewer(r['minimumOrca'], orca)
  )
  return newestVersion([fits?.['version']])
}

/** The releases a catalog copy lists for `key`. */
function releasesOf(snapshot: unknown, key: string): unknown[] {
  const plugins = isObject(snapshot) && isObject(snapshot['marketplace']) ? listIn(snapshot['marketplace']['plugins']) : []
  const entries = plugins.filter((p): p is Json => isObject(p) && p['id'] === key)
  return entries.flatMap((entry) => listIn(entry['releases']))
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
  /** The command Update runs, or null when it could install nothing: a development folder or a commit pin. Reads
   *  only a local file and never throws. */
  command: () => Promise<string | null>
  /** The newer release Orca can install, or null. It may ask GitHub or `orca`, so the Inbox does not wait for it.
   *  Never throws. */
  release: (signal: AbortSignal) => Promise<string | null>
  update: (signal: AbortSignal) => Promise<UpdateOutcome>
}

// `<user data>/plugins/<key>/<content hash>/`
const userData = (pluginDir: string): string => dirname(dirname(dirname(pluginDir)))

const isCommitPin = ({ kind, ref }: Json): boolean => kind === 'git' && COMMIT.test(String(ref))

/** The newest release for an installed copy: a catalog install reads the catalog copy on disk, a GitHub install asks
 *  GitHub at most every 6 hours, failures included. */
async function latestRelease(deps: UpdateDeps & { store: Store }, key: string, entry: Installed, signal: AbortSignal): Promise<string | null> {
  const { kind, url } = entry.source
  if (kind === 'marketplace') return catalogRelease(deps, key, entry.source, signal)
  if (kind !== 'git') return null
  const { store } = deps
  const stored = await store.get(RELEASE_KEY)
  const last = isObject(stored) ? stored : {}
  const known = typeof last['latest'] === 'string' ? last['latest'] : null
  if (typeof last['checkedAt'] === 'number' && deps.now() - last['checkedAt'] < RELEASE_CHECK_EVERY_MS) return known
  const checkedAt = deps.now()
  // A failed request still counts as this window's one, and keeps what an earlier one found.
  const latest = await taggedRelease(String(url), deps.fetch, signal).catch(() => known)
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
  const read = (ownKey: string): Promise<Installed | null> => installedEntry(userData(deps.pluginDir), ownKey)
  const newer = async (signal: AbortSignal): Promise<string | null> => {
    if (key === null || (await store.get(CHECK_KEY)) === false) return null
    const installed = await read(key)
    if (installed === null || isCommitPin(installed.source)) return null
    const latest = await latestRelease({ ...deps, store }, key, installed, signal)
    return latest !== null && isNewer(latest, installed.version) ? latest : null
  }
  return {
    command: async () => {
      if (key === null) return null
      const installed = await read(key)
      return installed !== null && isCommitPin(installed.source) ? null : updateCommand(key)
    },
    release: (signal) =>
      newer(AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)])).catch((error: unknown) => {
        log(`release check failed: ${String(error)}`)
        return null
      }),
    update: async (signal) =>
      key === null
        ? { kind: 'failed', message: 'A development folder does not update itself.', command: null }
        : parseUpdate(await deps.orca(updateArgs(key), signal), key)
  }
}
