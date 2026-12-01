// The only gh command lines the worker may run: read-only list and view calls with fixed
// `--json` fields. Values go in `--flag=value` tokens (or after `--`), so none can become a flag.
import { isRepoName } from './repositories'

const BRANCH_PATTERN = /^[A-Za-z0-9._/+-]{1,255}$/

function isBranchName(value: string): boolean {
  return BRANCH_PATTERN.test(value) && !value.includes('..')
}

type Param = 'repo' | 'branch'
type Slot = string | { prefix: string; param: Param }

const REPO: Slot = { prefix: '--repo=', param: 'repo' }

/** The most issues one issue list returns; a list this long may be cut off. */
export const ISSUE_LIMIT = 100

const SHAPES = {
  inbox: ['issue', 'list', REPO, '--state=open', '--label=cl:needs-human', `--limit=${ISSUE_LIMIT}`, '--json=number,title,createdAt'],
  ready: ['issue', 'list', REPO, '--state=open', '--label=cl:ready-for-agent', `--limit=${ISSUE_LIMIT}`, '--json=number'],
  pulls: ['pr', 'list', REPO, '--state=open', '--limit=50', '--json=number,title,isDraft,reviewDecision,statusCheckRollup'],
  'default-branch': ['repo', 'view', '--json=defaultBranchRef', '--', { prefix: '', param: 'repo' }],
  runs: ['run', 'list', REPO, { prefix: '--branch=', param: 'branch' }, '--event=push', '--limit=100', '--json=workflowName,status,conclusion,createdAt']
} as const satisfies Record<string, readonly Slot[]>

export type ShapeName = keyof typeof SHAPES

export type GhQuery =
  | { shape: Exclude<ShapeName, 'runs'>; repo: string }
  | { shape: 'runs'; repo: string; branch: string }

const CHECKS: Record<Param, (value: string) => boolean> = { repo: isRepoName, branch: isBranchName }

function slotMatches(slot: Slot, token: string): boolean {
  if (typeof slot === 'string') return slot === token
  return token.startsWith(slot.prefix) && CHECKS[slot.param](token.slice(slot.prefix.length))
}

function shapeMatches(shape: readonly Slot[], args: readonly string[]): boolean {
  return shape.length === args.length && shape.every((slot, i) => slotMatches(slot, args[i] ?? ''))
}

/** True only for an argument array that is exactly one of SHAPES with valid values. */
export function isAllowed(args: readonly string[]): boolean {
  return Object.values(SHAPES).some((shape) => shapeMatches(shape, args))
}

/** The argument array for a query; the runner still checks it with isAllowed before gh sees it. */
export function buildArgs(query: GhQuery): string[] {
  const values: Record<Param, string> = {
    repo: query.repo,
    branch: query.shape === 'runs' ? query.branch : ''
  }
  return SHAPES[query.shape].map((slot) => (typeof slot === 'string' ? slot : slot.prefix + values[slot.param]))
}
