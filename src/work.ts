// Reads the local watcher: `cedarloom watch list --json` for each refresh, and for the Work tab
// `cedarloom overview --json` and `cedarloom queue --json`. Fixed argument arrays run by runCommand
// (src/claude-doctor.ts) on stdout alone. All only read; the JSON is checked field by field.
import type { DoctorResult, Work, WorkFailure, WorkHold, WorkJob, WorkStart } from './protocol'
import { capRepos, type WatchList } from './repositories'

/** Runs `cedarloom` with one of the arrays below; tests pass their own. */
export type CedarloomRunner = (args: readonly string[], signal: AbortSignal) => Promise<DoctorResult>

// The tab shows no merges, so the overview reads those of the last minute only.
export const OVERVIEW_ARGS = ['overview', '--json', '--since', '1m'] as const
export const QUEUE_ARGS = ['queue', '--json'] as const
export const WATCH_LIST_ARGS = ['watch', 'list', '--json'] as const

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const textOr = (value: unknown, fallback: string): string => (isText(value) ? value : fallback)

function timeOf(value: unknown): number | null {
  const time = isText(value) ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? null : time
}

/** Each row through `row`, or null when the list or any row is not of its shape. */
function listOf<T>(value: unknown, row: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null
  const rows = value.map(row).filter((r): r is T => r !== null)
  return rows.length === value.length ? rows : null
}

function job(item: unknown): WorkJob | null {
  if (!isObject(item) || !isText(item['repo'])) return null
  const { numbers, titles } = item
  if (!Array.isArray(numbers) || !numbers.every(isNumber) || !Array.isArray(titles) || !titles.every(isText)) return null
  const runtime = textOr(item['runtime'], '')
  return { kind: textOr(item['kind'], 'job'), repo: item['repo'], numbers, titles, runtime, started: timeOf(item['started']) }
}

function hold(item: unknown): WorkHold | null {
  if (!isObject(item) || !isText(item['at']) || !isText(item['reason'])) return null
  return { at: item['at'], time: timeOf(item['time']), reason: item['reason'] }
}

function start(item: unknown): WorkStart | null {
  if (!isObject(item) || !isText(item['repo']) || !isText(item['title'])) return null
  const { number, held } = item
  if (!(number === null || isNumber(number)) || !(held === null || isText(held))) return null
  const text = (key: string): string => textOr(item[key], '')
  return { class: text('class'), source: text('source'), repo: item['repo'], number, title: item['title'], priority: text('priority'), held }
}

function json(output: string): unknown {
  try {
    return JSON.parse(output)
  } catch {
    return null
  }
}

function parseOverview(output: string): Pick<Work, 'watcherRunning' | 'jobs' | 'held'> | null {
  const data = json(output)
  if (!isObject(data) || !isObject(data['health'])) return null
  const jobs = listOf(data['inProgress'], job)
  const held = listOf(data['held'], hold)
  return jobs === null || held === null ? null : { watcherRunning: data['health']['running'] === true, jobs, held }
}

function parseQueue(output: string): Pick<Work, 'starts' | 'unreached'> | null {
  const data = json(output)
  if (!isObject(data)) return null
  const starts = listOf(data['starts'], start)
  const unreached = listOf(data['unreached'], (item) => (isText(item) ? item : null))
  return starts === null || unreached === null ? null : { starts, unreached }
}

function parseWatchRepos(output: string): string[] | null {
  const data = json(output)
  return isObject(data) ? listOf(data['repos'], (item) => (isObject(item) && isText(item['repo']) ? item['repo'] : null)) : null
}

function failed(failure: WorkFailure): Work {
  return { failure, watcherRunning: false, jobs: [], held: [], starts: [], unreached: [] }
}

/** The CLI warns on stderr and exits 1 when one of its reads (GitHub, the start order, an owner's
 *  repositories) failed, and still prints its JSON with that part empty: the rest is worth showing. */
const readable = (result: DoctorResult): boolean => result.failure === null || (result.failure === 'failed' && result.exitStatus === 1)

export async function readWork(run: CedarloomRunner, signal: AbortSignal): Promise<Work> {
  const [overview, queue] = await Promise.all([run(OVERVIEW_ARGS, signal), run(QUEUE_ARGS, signal)])
  const work = readable(overview) ? parseOverview(overview.output) : null
  if (work === null) return failed({ command: 'overview', code: overview.failure ?? 'bad_output', exitStatus: overview.exitStatus })
  const order = readable(queue) ? parseQueue(queue.output) : null
  if (order === null) return failed({ command: 'queue', code: queue.failure ?? 'bad_output', exitStatus: queue.exitStatus })
  return { failure: null, ...work, ...order }
}

/** `failure` without a list: no repository could be read. With one: the CLI warned (exit status 1),
 *  for example when an owner's repositories could not be listed, so the list may be short. */
export type WatchRead = { list: WatchList | null; failure: WorkFailure | null }

export async function readWatchList(run: CedarloomRunner, signal: AbortSignal): Promise<WatchRead> {
  const result = await run(WATCH_LIST_ARGS, signal)
  const names = readable(result) ? parseWatchRepos(result.output) : null
  const failure: WorkFailure = { command: 'watch list', code: result.failure ?? 'bad_output', exitStatus: result.exitStatus }
  // An empty list after a warning is no sign that nothing is watched.
  if (names === null || (names.length === 0 && result.failure !== null)) return { list: null, failure }
  return { list: capRepos(names), failure: result.failure === null ? null : failure }
}
