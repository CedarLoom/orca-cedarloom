// Reads the local watcher and inbox: `cedarloom todo --json` and `cedarloom overview --json --since 1m`
// on each refresh, and `cedarloom overview --json --since 1m`, `cedarloom queue --json`,
// `cedarloom tasks --json --since 30d`, `cedarloom run list --json` and `cedarloom usage --json` for the Work tab,
// each only after `cedarloom capabilities --json` prints a JSON contract no older than CLI_CONTRACT. Also runs the one write command,
// `cedarloom answer <owner/repo#n> <letter> --question <id>`, with a checked fixed argument array.
// Fixed argument arrays run through runCedarloom (src/cedarloom-runner.ts), never through a shell.
import { isAbsolute, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { CedarloomRunner, CommandResult } from './cedarloom-runner'
import { CLI_CONTRACT, NO_GITHUB, type AnswerRequest, type GitHubLinks, type AnswerOutcome, type Snapshot, type TodoStep, type TokenUse, type UsageWindow, type Work, type WorkAccount, type WorkFailure, type WorkHold, type WorkJob, type WorkRun, type WorkStart, type WorkTask } from './protocol'
import { isAnswerLetter, isSafeQuestionId, parseStepQuestion } from './question-options'
import { canonicalRepoRef } from './repo-ref'

/** A workspace row from Orca's `workspace.list`, narrowed to what path matching reads. */
export type WorkspaceEntry = { id: string; path: string; hostId: string | null }
export type WorkspaceLister = (signal: AbortSignal) => Promise<readonly WorkspaceEntry[]>

const CAPABILITIES_ARGS = ['capabilities', '--json'] as const
const TODO_ARGS = ['todo', '--json'] as const
// The panel shows no merges, so the overview reads those of the last minute only.
const OVERVIEW_ARGS = ['overview', '--json', '--since', '1m'] as const
const QUEUE_ARGS = ['queue', '--json'] as const
// The tasks that ended within 30 days; the command prints every unfinished task as well.
const TASKS_ARGS = ['tasks', '--json', '--since', '30d'] as const
// Open runs only: ended ones need --since.
const RUNS_ARGS = ['run', 'list', '--json'] as const
const USAGE_ARGS = ['usage', '--json'] as const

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

/** The question of a step, or that it asks one the panel offers no answer to. `answerable` is false with a newer contract, whose
 *  questions may mean something else. */
function questionOf(item: Json, answerable: boolean): Pick<TodoStep, 'question' | 'hiddenQuestion'> {
  if (item['question'] === undefined || item['question'] === null) return {}
  const question = answerable ? parseStepQuestion(item) : null
  return question === null ? { hiddenQuestion: true } : { question }
}

function todoStep(item: unknown, answerable: boolean): TodoStep | null {
  if (!isObject(item) || !isText(item['kind']) || item['kind'] === '' || !isText(item['target']) || !isText(item['reason'])) return null
  const command = optionalCommand(item['command'])
  const page = optionalText(item['page'])
  if (command === undefined || page === undefined) return null
  return { kind: item['kind'], target: item['target'], reason: item['reason'], command, page, ...questionOf(item, answerable) }
}

/** Optional string field: null when absent, null or empty; undefined when malformed. */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null
  return isText(value) ? value : undefined
}

type ParsedJob = Omit<WorkJob, 'workspaceId'> & { worktree: string | null }

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isCountOrNull = (value: unknown): value is number | null => value === null || isCount(value)

/** `metrics.tokens` of a job: null when the CLI prints none, undefined when malformed. */
function tokenUse(metrics: unknown): TokenUse | null | undefined {
  if (metrics === undefined) return null
  if (!isObject(metrics)) return undefined
  const tokens = metrics['tokens']
  if (tokens === undefined) return null
  if (!isObject(tokens) || !isCountOrNull(tokens['used']) || !isCountOrNull(tokens['cap'])) return undefined
  return { used: tokens['used'], cap: tokens['cap'] }
}

function job(item: unknown): ParsedJob | null {
  if (!isObject(item) || !isText(item['repo']) || !isText(item['status'])) return null
  const { numbers, titles } = item
  if (!Array.isArray(numbers) || !numbers.every(isNumber) || !Array.isArray(titles) || !titles.every(isText)) return null
  const worktree = optionalText(item['worktree'])
  const tokens = tokenUse(item['metrics'])
  if (worktree === undefined || tokens === undefined) return null
  return {
    kind: textOr(item['kind'], 'job'),
    repo: item['repo'],
    numbers,
    titles,
    sessionProvider: textOr(item['sessionProvider'], ''),
    status: item['status'],
    started: timeOf(item['started']),
    tokens,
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

const isScore = (value: unknown): value is number | null => value === null || typeof value === 'number'

const textOrNull = (value: unknown): string | null => optionalText(value) ?? null

function task(item: unknown): WorkTask | null {
  if (!isObject(item) || !isText(item['repo']) || !isText(item['outcome'])) return null
  const { issue, pr, score, outcome } = item
  const started = timeOf(item['start'])
  const ended = timeOf(item['end'])
  if (!isNumberOrNull(issue) || !isNumberOrNull(pr) || !isScore(score) || started === null || ended === null) return null
  return { repo: item['repo'], tracker: textOrNull(item['tracker']), issue, pr, outcome, score, ended, toMerge: outcome === 'merged' ? ended - started : null, tokens: taskTokens(item['tokens']) }
}

/** `tokens` of a task record: its main sessions' and subagents' tokens, cache reads left out; null without them. */
function taskTokens(value: unknown): number | null {
  if (!isObject(value)) return null
  const { main, subagents } = value
  return isCount(main) && isCount(subagents) ? main + subagents : null
}

const WAITS = ['gate', 'question', 'hold'] as const

function waitingOf(value: unknown): WorkRun['waiting'] | undefined {
  if (value === null) return null
  if (!isObject(value) || !isText(value['reason'])) return undefined
  const kind = WAITS.find((k) => k === value['kind'])
  return kind === undefined ? undefined : { kind, reason: value['reason'] }
}

const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value)

function flowRun(item: unknown): WorkRun | null {
  if (!isObject(item)) return null
  const { runId, repo, issue, pr, step, tracker } = item
  const waiting = waitingOf(item['waiting'])
  if (!isText(runId) || !isTextOrNull(repo) || !isTextOrNull(step) || !isTextOrNull(tracker)) return null
  if (!isNumberOrNull(issue) || !isNumberOrNull(pr) || waiting === undefined) return null
  return { runId, repo: repo ?? '', tracker, issue, pr, step, waiting }
}

// What waits for the owner comes first, then what is held, then what runs.
const WAIT_ORDER = { gate: 0, question: 0, hold: 1 } as const
const RANKS = [0, 1, 2] as const
const waitRank = (r: WorkRun): number => (r.waiting === null ? 2 : WAIT_ORDER[r.waiting.kind])

function parseRuns(output: string): WorkRun[] | null {
  const data = json(output)
  const runs = isObject(data) ? listOf(data['runs'], flowRun) : null
  return runs === null ? null : RANKS.flatMap((rank) => runs.filter((r) => waitRank(r) === rank))
}

function unreadableCount(output: string): number {
  const data = json(output)
  return isObject(data) && Array.isArray(data['unreadable']) ? data['unreadable'].length : 0
}

function usageWindow(value: unknown, line: unknown): UsageWindow | null {
  if (!isObject(value) || typeof value['pct'] !== 'number' || typeof line !== 'number') return null
  return { pct: value['pct'], line, resetsAt: timeOf(value['resetsAt']) }
}

function account(agent: string, readAt: number, item: unknown): WorkAccount | null {
  if (!isObject(item) || !isCount(item['account']) || !isObject(item['lines'])) return null
  const fiveHour = usageWindow(item['fiveHour'], item['lines']['fiveHour'])
  const sevenDay = usageWindow(item['sevenDay'], item['lines']['weekly'])
  return fiveHour === null || sevenDay === null ? null : { agent, account: item['account'], readAt, fiveHour, sevenDay }
}

function agentAccounts(item: unknown): WorkAccount[] | null {
  if (!isObject(item)) return null
  const { agent } = item
  const readAt = timeOf(item['readAt'])
  return isText(agent) && readAt !== null ? listOf(item['accounts'], (a) => account(agent, readAt, a)) : null
}

function parseUsage(output: string): WorkAccount[] | null {
  const data = json(output)
  return isObject(data) ? (listOf(data['agents'], agentAccounts)?.flat() ?? null) : null
}

function json(output: string): unknown {
  try {
    return JSON.parse(output)
  } catch {
    return null
  }
}

function parseTodo(output: string, answerable: boolean): TodoStep[] | null {
  const data = json(output)
  return isObject(data) ? listOf(data['steps'], (item) => todoStep(item, answerable)) : null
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
  return { failure, watcherRunning: false, runs: [], unreadableRuns: 0, accounts: null, jobs: [], held: [], starts: [], unreached: [], finished: [], github: NO_GITHUB }
}

/** The CLI warns on stderr and exits 1 when one of its reads (GitHub, the start order, an owner's
 *  repositories) failed, and still prints its JSON with that part empty: the rest is worth showing. */
const readable = (result: CommandResult): boolean => result.failure === null || (result.failure === 'failed' && result.exitStatus === 1)

function readTodo(result: CommandResult, answerable: boolean): { todo: TodoStep[] | WorkFailure; partial: boolean } {
  const steps = readable(result) ? parseTodo(result.output, answerable) : null
  if (steps !== null) return { todo: steps, partial: result.failure !== null }
  return { todo: { command: 'todo', code: result.failure ?? 'bad_output', exitStatus: result.exitStatus }, partial: false }
}

/** A read of one Work tab section: its rows, or why it failed, which leaves the other sections shown. */
function section<T>(command: WorkFailure['command'], result: CommandResult, parse: (output: string) => T[] | null): T[] | WorkFailure {
  const rows = readable(result) ? parse(result.output) : null
  return rows ?? { command, code: result.failure ?? 'bad_output', exitStatus: result.exitStatus }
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
 *  its `githubHost` names. No links for another host form. */
function githubOf(data: Json): GitHubLinks {
  const providers = data['providers']
  const host = data['githubHost']
  if (!isObject(providers) || typeof host !== 'string' || !HOST.test(host) || !URL.canParse(`https://${host}`)) return NO_GITHUB
  return { issues: providers['issues'] === 'github', pulls: providers['repository'] === 'github', host }
}

/** What `capabilities --json` says: why the CLI cannot be read (it failed to answer, or its JSON contract is older
 *  than CLI_CONTRACT), else where it reads issues and pull requests, and its contract when that is newer. */
async function readCapabilities(run: CedarloomRunner, signal: AbortSignal): Promise<{ failure: WorkFailure } | { github: GitHubLinks; newerContract: string | null }> {
  const result = await run(CAPABILITIES_ARGS, signal)
  const { exitStatus } = result
  if (result.failure !== null) return { failure: { command: 'capabilities', code: result.failure, exitStatus, message: firstSafeLine(result.stderr) } }
  const data = json(result.output)
  if (!isObject(data)) return { failure: { command: 'capabilities', code: 'bad_output', exitStatus } }
  const contract = contractOf(data)
  const version = contract === null ? null : `${contract.major}.${contract.minor}`
  if (contract === null || contract.major < CLI_CONTRACT.oldest) return { failure: { command: 'capabilities', code: 'contract', exitStatus, contract: version } }
  return { github: githubOf(data), newerContract: contract.major > CLI_CONTRACT.newest ? version : null }
}

export async function readSnapshot(run: CedarloomRunner, now: () => number, signal: AbortSignal, listWorkspaces: WorkspaceLister): Promise<Omit<Snapshot, 'update'>> {
  const capabilities = await readCapabilities(run, signal)
  if ('failure' in capabilities) {
    const { failure } = capabilities
    return { status: 'cedarloom-failed', refreshedAt: now(), todo: failure, todoPartial: false, jobs: failure, newerContract: null, github: NO_GITHUB }
  }
  const { github, newerContract } = capabilities
  const [todoRes, overviewRes] = await Promise.all([run(TODO_ARGS, signal), run(OVERVIEW_ARGS, signal)])
  const { todo, partial } = readTodo(todoRes, newerContract === null)
  const overview = readable(overviewRes) ? parseOverview(overviewRes.output) : null
  const jobs: WorkJob[] | WorkFailure =
    overview === null
      ? { command: 'overview', code: overviewRes.failure ?? 'bad_output', exitStatus: overviewRes.exitStatus }
      : await attachWorkspaces(overview.jobs, listWorkspaces, signal)
  const status: Snapshot['status'] = !Array.isArray(todo) && !Array.isArray(jobs) ? 'cedarloom-failed' : 'ok'
  return { status, refreshedAt: now(), todo, todoPartial: partial, jobs, newerContract, github }
}

export async function readWork(run: CedarloomRunner, signal: AbortSignal, listWorkspaces: WorkspaceLister, withUsage: boolean): Promise<Work> {
  const capabilities = await readCapabilities(run, signal)
  if ('failure' in capabilities) return failed(capabilities.failure)
  const [overview, queue, tasks, runs, usage] = await Promise.all([
    run(OVERVIEW_ARGS, signal),
    run(QUEUE_ARGS, signal),
    run(TASKS_ARGS, signal),
    run(RUNS_ARGS, signal),
    withUsage ? run(USAGE_ARGS, signal) : null
  ])
  const work = readable(overview) ? parseOverview(overview.output) : null
  if (work === null) return failed({ command: 'overview', code: overview.failure ?? 'bad_output', exitStatus: overview.exitStatus })
  const order = readable(queue) ? parseQueue(queue.output) : null
  if (order === null) return failed({ command: 'queue', code: queue.failure ?? 'bad_output', exitStatus: queue.exitStatus })
  return {
    failure: null,
    watcherRunning: work.watcherRunning,
    runs: section('run list', runs, parseRuns),
    unreadableRuns: unreadableCount(runs.output),
    accounts: usage === null ? null : section('usage', usage, parseUsage),
    jobs: await attachWorkspaces(work.jobs, listWorkspaces, signal),
    held: work.held,
    ...order,
    finished: section('tasks', tasks, parseTasks),
    github: capabilities.github
  }
}

const MAX_MESSAGE_LENGTH = 240
const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const SENSITIVE_LINE = /\bfile:\/\/|\bat\s+(?:async\s+)?(?:\S+\s+)?\(?[^()\s]+:\d+|\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|Bearer\s+\S+)|(?:^|[\s'"([=,])(?:\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\)/i

/** The lines of a command's message as plain text, control characters out. Nothing is cut: an owner reads the access an
 *  update asks for from these lines. */
export function safeLines(text: unknown): string[] {
  if (typeof text !== 'string') return []
  const lines = stripVTControlCharacters(text).replace(/\r\n?/g, '\n').split('\n')
  return lines.map((line) => line.replace(CONTROL_CHARS, ' ').trim()).filter((line) => line !== '')
}

export function firstSafeLine(text: string | undefined): string {
  if (text === undefined) return ''
  for (const rawLine of stripVTControlCharacters(text).replace(/\r\n?/g, '\n').split('\n')) {
    const clean = rawLine.replace(CONTROL_CHARS, ' ').trim()
    if (clean === '') continue
    return SENSITIVE_LINE.test(clean) ? '' : clean.slice(0, MAX_MESSAGE_LENGTH)
  }
  return ''
}

export function parseAnswerInput(input: unknown): AnswerRequest | null {
  if (!isObject(input) || !isText(input['target']) || !isAnswerLetter(input['letter']) || !isSafeQuestionId(input['questionId'])) return null
  const target = canonicalRepoRef(input['target'])
  return target === null ? null : { target, letter: input['letter'], questionId: input['questionId'] }
}

/** Fixed argument array for `cedarloom answer <owner/repo#n> <letter> --question <id>`. */
function answerArgs({ target, letter, questionId }: AnswerRequest): readonly string[] {
  return ['answer', target, letter, '--question', questionId]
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
