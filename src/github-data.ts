// Reads the JSON gh prints into the shapes the panel shows. Anything unexpected throws
// BadOutput; nothing from GitHub is trusted beyond its type.
import type { BranchState, InboxItem, PullRequest } from './protocol'

export class BadOutput extends Error {}

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseList(stdout: string): Fields[] {
  const value: unknown = JSON.parse(stdout)
  if (!Array.isArray(value)) throw new BadOutput('not a list')
  return value.map((item: unknown) => {
    if (!isFields(item)) throw new BadOutput('not an object')
    return item
  })
}

function str(fields: Fields, key: string): string {
  const value = fields[key]
  if (typeof value !== 'string') throw new BadOutput(key)
  return value
}

function int(fields: Fields, key: string): number {
  const value = fields[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new BadOutput(key)
  return value
}

function time(fields: Fields, key: string): number {
  const value = Date.parse(str(fields, key))
  if (Number.isNaN(value)) throw new BadOutput(key)
  return value
}

export function parseInbox(repo: string, stdout: string): InboxItem[] {
  return parseList(stdout).map((f) => ({ repo, number: int(f, 'number'), title: str(f, 'title'), createdAt: time(f, 'createdAt') }))
}

export function parseCount(stdout: string): number {
  return parseList(stdout).length
}

export function parseDefaultBranch(stdout: string): string {
  const value: unknown = JSON.parse(stdout)
  const ref = isFields(value) ? value['defaultBranchRef'] : null
  if (!isFields(ref)) throw new BadOutput('defaultBranchRef')
  return str(ref, 'name')
}

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'ERROR', 'CANCELLED'])
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

/** One entry of statusCheckRollup: a check run (status, conclusion) or a commit status (state). */
function checkState(entry: Fields): PullRequest['checks'] {
  const state = typeof entry['state'] === 'string' ? entry['state'] : null
  const conclusion = typeof entry['conclusion'] === 'string' ? entry['conclusion'] : ''
  const outcome = state ?? (entry['status'] === 'COMPLETED' ? conclusion : 'PENDING')
  if (FAILED.has(outcome)) return 'failing'
  return PASSED.has(outcome) ? 'passing' : 'pending'
}

export function rollup(entries: unknown): PullRequest['checks'] {
  if (!Array.isArray(entries) || entries.length === 0) return 'none'
  const states = new Set(entries.map((e: unknown) => (isFields(e) ? checkState(e) : 'pending')))
  if (states.has('failing')) return 'failing'
  return states.has('pending') ? 'pending' : 'passing'
}

const REVIEWS: Record<string, PullRequest['review']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-requested',
  REVIEW_REQUIRED: 'review-required'
}

export function parsePulls(stdout: string): PullRequest[] {
  return parseList(stdout).map((f) => ({
    number: int(f, 'number'),
    title: str(f, 'title'),
    draft: f['isDraft'] === true,
    checks: rollup(f['statusCheckRollup']),
    review: REVIEWS[typeof f['reviewDecision'] === 'string' ? f['reviewDecision'] : ''] ?? 'none'
  }))
}

/** gh run list prints conclusions in lower case. */
const RUN_FAILED = new Set(['failure', 'timed_out', 'startup_failure'])

/** A cancelled or skipped run says nothing about the branch: the run before it decides. */
const RUN_UNDECIDED = new Set(['cancelled', 'skipped'])

/** gh lists the newest run first: the first deciding run per workflow decides that workflow. */
export function parseBranch(name: string, stdout: string): BranchState {
  const decided = new Map<string, string>()
  let running = false
  for (const run of parseList(stdout)) {
    const workflow = str(run, 'workflowName')
    const conclusion = str(run, 'status') === 'completed' ? str(run, 'conclusion') : null
    if (conclusion === null) running ||= !decided.has(workflow)
    else if (!decided.has(workflow) && !RUN_UNDECIDED.has(conclusion)) decided.set(workflow, conclusion)
  }
  const conclusions = [...decided.values()]
  if (conclusions.length === 0) return { name, result: 'none', running }
  return { name, result: conclusions.some((c) => RUN_FAILED.has(c)) ? 'failing' : 'passing', running }
}
