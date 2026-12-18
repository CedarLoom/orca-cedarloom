// Reads the local watcher and inbox: `cedarloom todo --json` and `cedarloom overview --json --since 1m`
// on each refresh, and `cedarloom overview --json --since 1m`, `cedarloom queue --json` and
// `cedarloom tasks --json --since 30d` for the Work tab, each only after `cedarloom capabilities --json`
// prints a JSON contract that fits CLI_CONTRACT. Also runs the one write command,
// `cedarloom answer <owner/repo#n> <letter>`, with a checked fixed argument array.
// Fixed argument arrays run through runCedarloom (src/cedarloom-runner.ts), never through a shell.
import { isAbsolute, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { CedarloomRunner, CommandResult } from './cedarloom-runner'
import { CLI_CONTRACT, NO_GITHUB, type AnswerLetter, type GitHubLinks, type AnswerOutcome, type Snapshot, type TodoStep, type Work, type WorkFailure, type WorkHold, type WorkJob, type WorkStart, type WorkTask } from './protocol'
import { isAnswerLetter, isSafeQuestionId, parseStepQuestion } from './question-options'
import { canonicalRepoRef } from './repo-ref'

/** A workspace row from Orca's `workspace.list`, narrowed to what path matching reads. */
export type WorkspaceEntry = { id: string; path: string; hostId: string | null }
export type WorkspaceLister = (signal: AbortSignal) => Promise<readonly WorkspaceEntry[]>

export const CAPABILITIES_ARGS = ['capabilities', '--json'] as const
export const TODO_ARGS = ['todo', '--json'] as const
// The panel shows no merges, so the overview reads those of the last minute only.
export const OVERVIEW_ARGS = ['overview', '--json', '--since', '1m'] as const
export const QUEUE_ARGS = ['queue', '--json'] as const
// The tasks that ended within 30 days; the command prints every unfinished task as well.
export const TASKS_ARGS = ['tasks', '--json', '--since', '30d'] as const

const FINISHED_SHOWN = 10

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const isNumberOrNull = (value: unknown): value is number | null => value === null || isNumber(value)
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

function optionalCommand(value: unknown): string[] | null | undefined {
  if (value === undefined) return null
  return Array.isArray(value) && value.every(isText) ? value : undefined
}

function todoStep(item: unknown): TodoStep | null {
  if (!isObject(item) || !isText(item['kind']) || item['kind'] === '' || !isText(item['target']) || !isText(item['reason'])) return null
  const command = optionalCommand(item['command'])
  if (command === undefined) return null
  const question = parseStepQuestion(item, item['reason'])
  const step: TodoStep = { kind: item['kind'], target: item['target'], reason: item['reason'], command }
  if (question !== null) {
    step.options = question.options
    if (question.questionId !== undefined) step.questionId = question.questionId
  }
  return step
}

/** Optional string field: null when absent, null or empty; undefined when malformed. */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null
  return isText(value) ? value : undefined
}

type ParsedJob = Omit<WorkJob, 'workspaceId'> & { worktree: string | null }

function job(item: unknown): ParsedJob | null {
  if (!isObject(item) || !isText(item['repo'])) return null
  const { numbers, titles } = item
  if (!Array.isArray(numbers) || !numbers.every(isNumber) || !Array.isArray(titles) || !titles.every(isText)) return null
  const worktree = optionalText(item['worktree'])
  if (worktree === undefined) return null
  return {
    kind: textOr(item['kind'], 'job'),
    repo: item['repo'],
    numbers,
    titles,
    sessionProvider: textOr(item['sessionProvider'], ''),
    status: textOr(item['status'], ''),
    started: timeOf(item['started']),
    worktree
  }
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

function task(item: unknown): WorkTask | null {
  if (!isObject(item) || !isText(item['repo']) || !isText(item['outcome'])) return null
  const { issue, pr, score, outcome } = item
  const started = timeOf(item['start'])
  const ended = timeOf(item['end'])
  if (!isNumberOrNull(issue) || !isNumberOrNull(pr) || typeof score !== 'number' || started === null || ended === null) return null
  return { repo: item['repo'], issue, pr, outcome, score, ended, toMerge: outcome === 'merged' ? ended - started : null }
}

function json(output: string): unknown {
  try {
    return JSON.parse(output)
  } catch {
    return null
  }
}

function parseTodo(output: string): TodoStep[] | null {
  const data = json(output)
  return isObject(data) ? listOf(data['steps'], todoStep) : null
}

type ParsedOverview = { watcherRunning: boolean; jobs: ParsedJob[]; held: WorkHold[] }

function parseOverview(output: string): ParsedOverview | null {
  const data = json(output)
  if (!isObject(data) || !isObject(data['health'])) return null
  const jobs = listOf(data['inProgress'], job)
  const held = listOf(data['held'], hold)
  return jobs === null || held === null ? null : { watcherRunning: data['health']['running'] === true, jobs, held }
}

function localWorkspaceMap(workspaces: readonly WorkspaceEntry[]): Map<string, string> {
  const byPath = new Map<string, string>()
  for (const ws of workspaces) {
    if ((ws.hostId !== 'local' && ws.hostId !== null) || !isAbsolute(ws.path)) continue
    const key = resolve(ws.path)
    if (!byPath.has(key)) byPath.set(key, ws.id)
  }
  return byPath
}

/** Matches each job's local worktree path against Orca's local workspaces without leaking paths. */
async function attachWorkspaces(jobs: ParsedJob[], listWorkspaces: WorkspaceLister, signal: AbortSignal): Promise<WorkJob[]> {
  const hasAbsolute = jobs.some((j) => j.worktree !== null && isAbsolute(j.worktree))
  const byPath = hasAbsolute ? localWorkspaceMap(await listWorkspaces(signal)) : new Map<string, string>()
  return jobs.map(({ worktree, ...rest }) => ({
    ...rest,
    workspaceId: worktree !== null && isAbsolute(worktree) ? (byPath.get(resolve(worktree)) ?? null) : null
  }))
}

function parseQueue(output: string): Pick<Work, 'starts' | 'unreached'> | null {
  const data = json(output)
  if (!isObject(data)) return null
  const starts = listOf(data['starts'], start)
  const unreached = listOf(data['unreached'], (item) => (isText(item) ? item : null))
  return starts === null || unreached === null ? null : { starts, unreached }
}

/** The finished tasks (outcome set), newest first; an unfinished one has a null outcome. */
function parseTasks(output: string): WorkTask[] | null {
  const data = json(output)
  if (!Array.isArray(data)) return null
  const tasks = listOf(data.filter((item) => !isObject(item) || item['outcome'] !== null), task)
  if (tasks === null) return null
  tasks.sort((a, b) => b.ended - a.ended)
  return tasks.slice(0, FINISHED_SHOWN)
}

function failed(failure: WorkFailure): Work {
  return { failure, watcherRunning: false, jobs: [], held: [], starts: [], unreached: [], finished: [], github: NO_GITHUB }
}

/** The CLI warns on stderr and exits 1 when one of its reads (GitHub, the start order, an owner's
 *  repositories) failed, and still prints its JSON with that part empty: the rest is worth showing. */
const readable = (result: CommandResult): boolean => result.failure === null || (result.failure === 'failed' && result.exitStatus === 1)

function readTodo(result: CommandResult): { todo: TodoStep[] | WorkFailure; partial: boolean } {
  const steps = readable(result) ? parseTodo(result.output) : null
  if (steps !== null) return { todo: steps, partial: result.failure !== null }
  return { todo: { command: 'todo', code: result.failure ?? 'bad_output', exitStatus: result.exitStatus }, partial: false }
}

function readTasks(result: CommandResult): WorkTask[] | WorkFailure {
  const tasks = readable(result) ? parseTasks(result.output) : null
  return tasks ?? { command: 'tasks', code: result.failure ?? 'bad_output', exitStatus: result.exitStatus }
}

/** The JSON contract a `capabilities --json` document names, or null for none. */
function contractOf(data: Json): { major: number; minor: number } | null {
  const contract = data['contract']
  if (!isObject(contract)) return null
  const { major, minor } = contract
  return Number.isSafeInteger(major) && Number.isSafeInteger(minor) ? { major: Number(major), minor: Number(minor) } : null
}

// A host name in lower case, with an optional port, that a URL accepts (a port up to 65535): the only form `githubHost` may take in a link.
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$/

/** Whether `providers` of a `capabilities --json` document names GitHub for issues and for pull requests, and the GitHub host
 *  its `githubHost` names: contract 3 added it, and a CLI of an earlier contract links to github.com. No links for another host form. */
function githubOf(data: Json, major: number): GitHubLinks {
  const providers = data['providers']
  const host = major < 3 ? 'github.com' : data['githubHost']
  if (!isObject(providers) || typeof host !== 'string' || !HOST.test(host) || !URL.canParse(`https://${host}`)) return NO_GITHUB
  return { issues: providers['issues'] === 'github', pulls: providers['repository'] === 'github', host }
}

/** What `capabilities --json` says: why the CLI cannot be read (it failed to answer, or its JSON contract, none before the
 *  contract and a CLI without the command exits 2, does not fit CLI_CONTRACT), else where it reads issues and pull requests. */
async function readCapabilities(run: CedarloomRunner, signal: AbortSignal): Promise<{ failure: WorkFailure } | { github: GitHubLinks }> {
  const result = await run(CAPABILITIES_ARGS, signal)
  const { exitStatus } = result
  const old = result.failure === 'failed' && exitStatus === 2
  if (result.failure !== null && !old) return { failure: { command: 'capabilities', code: result.failure, exitStatus, message: firstSafeLine(result.stderr) } }
  const data = old ? {} : json(result.output)
  if (!isObject(data)) return { failure: { command: 'capabilities', code: 'bad_output', exitStatus } }
  const contract = contractOf(data)
  if (contract !== null && CLI_CONTRACT.majors.some((major) => major === contract.major) && contract.minor >= CLI_CONTRACT.minor) return { github: githubOf(data, contract.major) }
  return { failure: { command: 'capabilities', code: 'contract', exitStatus, contract: contract === null ? null : `${contract.major}.${contract.minor}` } }
}

export async function readSnapshot(run: CedarloomRunner, now: () => number, signal: AbortSignal, listWorkspaces: WorkspaceLister): Promise<Snapshot> {
  const capabilities = await readCapabilities(run, signal)
  if ('failure' in capabilities) {
    const { failure } = capabilities
    return { status: 'cedarloom-failed', refreshedAt: now(), todo: failure, todoPartial: false, jobs: failure, github: NO_GITHUB }
  }
  const [todoRes, overviewRes] = await Promise.all([run(TODO_ARGS, signal), run(OVERVIEW_ARGS, signal)])
  const { todo, partial } = readTodo(todoRes)
  const overview = readable(overviewRes) ? parseOverview(overviewRes.output) : null
  const jobs: WorkJob[] | WorkFailure =
    overview === null
      ? { command: 'overview', code: overviewRes.failure ?? 'bad_output', exitStatus: overviewRes.exitStatus }
      : await attachWorkspaces(overview.jobs, listWorkspaces, signal)
  const status: Snapshot['status'] = !Array.isArray(todo) && !Array.isArray(jobs) ? 'cedarloom-failed' : 'ok'
  return { status, refreshedAt: now(), todo, todoPartial: partial, jobs, github: capabilities.github }
}

export async function readWork(run: CedarloomRunner, signal: AbortSignal, listWorkspaces: WorkspaceLister): Promise<Work> {
  const capabilities = await readCapabilities(run, signal)
  if ('failure' in capabilities) return failed(capabilities.failure)
  const [overview, queue, tasks] = await Promise.all([run(OVERVIEW_ARGS, signal), run(QUEUE_ARGS, signal), run(TASKS_ARGS, signal)])
  const work = readable(overview) ? parseOverview(overview.output) : null
  if (work === null) return failed({ command: 'overview', code: overview.failure ?? 'bad_output', exitStatus: overview.exitStatus })
  const order = readable(queue) ? parseQueue(queue.output) : null
  if (order === null) return failed({ command: 'queue', code: queue.failure ?? 'bad_output', exitStatus: queue.exitStatus })
  const jobs = await attachWorkspaces(work.jobs, listWorkspaces, signal)
  return { failure: null, watcherRunning: work.watcherRunning, jobs, held: work.held, ...order, finished: readTasks(tasks), github: capabilities.github }
}

const MAX_MESSAGE_LENGTH = 240
const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const SENSITIVE_LINE = /\bfile:\/\/|\bat\s+(?:async\s+)?(?:\S+\s+)?\(?[^()\s]+:\d+|\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|Bearer\s+\S+)|(?:^|[\s'"([=,])(?:\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\)/i

function firstSafeLine(text: string | undefined): string {
  if (text === undefined) return ''
  for (const rawLine of stripVTControlCharacters(text).replace(/\r\n?/g, '\n').split('\n')) {
    const clean = rawLine.replace(CONTROL_CHARS, ' ').trim()
    if (clean === '') continue
    return SENSITIVE_LINE.test(clean) ? '' : clean.slice(0, MAX_MESSAGE_LENGTH)
  }
  return ''
}

export type ParsedAnswerInput = {
  target: string
  letter: AnswerLetter
  questionId?: string
}

export function parseAnswerInput(input: unknown): ParsedAnswerInput | null {
  if (!isObject(input) || !isText(input['target']) || !isAnswerLetter(input['letter'])) return null
  const target = canonicalRepoRef(input['target'])
  if (target === null) return null
  const rawQuestionId = input['questionId']
  if (rawQuestionId !== undefined) {
    if (!isSafeQuestionId(rawQuestionId)) return null
    return { target, letter: input['letter'], questionId: rawQuestionId }
  }
  return { target, letter: input['letter'] }
}

/** Fixed argument array for `cedarloom answer <owner/repo#n> <letter> [--question <id>]`. */
export function answerArgs(parsed: ParsedAnswerInput): readonly string[] {
  if (parsed.questionId !== undefined) {
    return ['answer', parsed.target, parsed.letter, '--question', parsed.questionId]
  }
  return ['answer', parsed.target, parsed.letter]
}

function answerFailureMessage(result: CommandResult): { code: Extract<AnswerOutcome, { ok: false }>['code']; message: string } {
  if (result.failure === 'cedarloom-missing') {
    return { code: 'cedarloom-missing', message: 'The CedarLoom command line was not found.' }
  }
  if (result.failure === 'timeout') {
    return { code: 'timeout', message: 'cedarloom answer timed out.' }
  }
  if (result.failure === 'too_large') {
    return { code: 'too_large', message: 'cedarloom answer output was too large.' }
  }
  if (result.exitStatus === null) {
    return { code: 'failed', message: 'cedarloom answer did not complete.' }
  }
  if (result.exitStatus === 2) {
    return { code: 'too_old', message: 'Update the CedarLoom command line with cedarloom update to answer questions.' }
  }
  const detail = firstSafeLine(result.stderr) || firstSafeLine(result.output)
  return { code: 'refused', message: detail || 'cedarloom answer could not post the answer.' }
}

export async function answerQuestion(run: CedarloomRunner, input: unknown, signal: AbortSignal): Promise<AnswerOutcome> {
  const parsed = parseAnswerInput(input)
  if (parsed === null) {
    return { ok: false, target: '', letter: 'A', code: 'invalid-input', exitStatus: null, message: 'Invalid answer target or option letter.' }
  }
  const result = await run(answerArgs(parsed), signal)
  if (result.failure === null && result.exitStatus === 0) {
    const summary = firstSafeLine(result.output) || `Answered ${parsed.letter} on ${parsed.target}.`
    return { ok: true, target: parsed.target, letter: parsed.letter, summary }
  }
  const { code, message } = answerFailureMessage(result)
  return { ok: false, target: parsed.target, letter: parsed.letter, code, exitStatus: result.exitStatus, message }
}
