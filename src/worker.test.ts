// The worker over a fake cedarloom CLI: refresh (`todo` + `overview`), status bar count,
// `cedarloom.showInbox`, and the Work tab (`overview` + `queue` + `tasks` + `run list` + `usage`); and its own update
// over a fake `orca`.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { runOrca, type CedarloomRunner, type CommandResult } from './cedarloom-runner'
import { createUpdater, type UpdateDeps } from './update'
import { start, type WorkerDeps } from './worker'
import { parseAnswerInput } from './work'

const NOW = Date.parse('2026-06-01T12:00:00Z')

const ok = (output: string): CommandResult => ({ failure: null, exitStatus: 0, output })

// Shaped from `cedarloom todo --json` (with owner-issue steps), names and numbers replaced with invented ones.
const TODO = JSON.stringify({
  steps: [
    { kind: 'plugin-update', target: '', reason: 'cedarloom 0.37.0 is installed, 0.38.0 is released', command: ['cedarloom', 'update'] },
    { kind: 'merge', target: 'example-org/harbor#7', reason: 'green and clean, merge is off', command: ['gh', 'pr', 'merge', '7', '-R', 'example-org/harbor', '--squash'] },
    { kind: 'needs-owner', target: 'example-org/lantern#42', reason: 'labelled needs-owner: blocked: a required review missing', page: 'https://github.com/example-org/lantern/pull/42' },
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'labelled cl:needs-human: Choose the cache directory', page: 'https://github.com/example-org/compass/issues/9' }
  ]
})

// Shaped from `cedarloom overview --json` (with branch and worktree), names, numbers, titles and ids replaced with invented ones.
const OVERVIEW = `{
  "since": "2026-06-01T11:59:00Z",
  "health": { "running": true, "pid": 4120, "polled": "2026-06-01T11:58:10.000Z", "ended": null, "sessionProvider": "plain", "maxWorkers": "auto", "log": "watcher.log" },
  "inProgress": [
    { "kind": "coordinator", "repo": "example-org/lantern", "numbers": [12, 15], "titles": ["Cache parsed manifests", "Add a dark theme"], "sessionProvider": "plain", "branch": "feat/12-cache", "worktree": "/work/plain/lantern-12", "started": "2026-06-01T11:00:00.000Z", "status": "running", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000001", "metrics": { "tokens": { "used": 152400, "cap": 2000000 } } },
    { "kind": "follow-up", "repo": "example-org/harbor", "numbers": [40], "titles": [""], "sessionProvider": "orca", "branch": "fix/40-upload", "worktree": "/work/orca/harbor-40/", "started": "2026-06-01T11:30:00.000Z", "status": "needs-you", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000002", "metrics": {} }
  ],
  "pullRequests": [
    { "repo": "example-org/harbor", "number": 40, "title": "Fix the flaky upload test", "url": "https://github.com/example-org/harbor/pull/40", "checks": "pending", "mergeState": "unstable", "watcher": "skip: its follow-up worker runs", "followUps": 1, "needsOwner": null }
  ],
  "merged": [],
  "held": [
    { "at": "example-org/lantern#18", "time": "2026-06-01T10:00:00.000Z", "reason": "not picked: it waits for the next batch (readyIssues.batch 2), behind example-org/lantern#15" },
    { "at": "example-org/compass ready issues", "time": "2026-06-01T09:00:00.000Z", "reason": "held: paused" }
  ],
  "next": []
}`

const QUEUE = `{
  "starts": [
    { "class": "ready", "source": "queue", "repo": "example-org/compass", "number": 3, "title": "Move the tests to Vitest", "priority": "high", "held": "not picked: it waits for room under the worker cap" },
    { "class": "ready", "source": "label", "repo": "example-org/harbor", "number": 15, "title": "Build on the next Node.js release", "priority": "low", "held": null }
  ],
  "unreached": ["example-org/lantern#21"]
}`

const TASKS = `[
  { "repo": "example-org/lantern", "issue": 12, "pr": 44, "outcome": "merged", "start": "2026-05-30T10:00:00.000Z", "end": "2026-05-30T11:30:00.000Z", "score": 100, "tokens": { "main": 270000, "subagents": 8000, "cacheReads": 5000000 } },
  { "repo": "example-org/compass", "issue": 3, "pr": null, "outcome": "failed", "start": "2026-05-31T08:00:00.000Z", "end": "2026-05-31T09:00:00.000Z", "score": 41, "tokens": null },
  { "repo": "example-org/harbor", "issue": null, "pr": 40, "outcome": "merged", "start": "2026-05-31T10:00:00.000Z", "end": "2026-06-01T12:00:00.000Z", "score": 67 },
  { "repo": "example-org/lantern", "issue": 21, "pr": null, "outcome": null, "start": "2026-06-01T09:00:00.000Z", "end": null, "score": null }
]`

// Shaped from `cedarloom run list --json`: the fields the worker reads, names and numbers invented.
const RUNS = JSON.stringify({
  runs: [
    { runId: 'run-3', repo: 'example-org/compass', tracker: null, issue: 3, pr: null, step: 'build', status: 'open', waiting: null },
    { runId: 'run-18', repo: 'example-org/lantern', tracker: null, issue: 18, pr: null, step: null, status: 'open', waiting: { kind: 'hold', reason: 'held: claude at its usage line' } },
    { runId: 'run-12', repo: 'example-org/lantern', tracker: null, issue: 12, pr: 44, step: 'merge', status: 'open', waiting: { kind: 'gate', reason: 'owner gate at this head' } }
  ],
  unreadable: [{ runId: 'run-9', error: 'the journal holds a torn line' }]
})

// Shaped from `cedarloom usage --json`.
const USAGE = JSON.stringify({
  agents: [
    {
      agent: 'claude',
      readAt: '2026-06-01T11:58:00.000Z',
      accounts: [{ account: 2, fiveHour: { pct: 74, resetsAt: '2026-06-01T14:00:00.000Z' }, sevenDay: { pct: 31.5, resetsAt: null }, lines: { fiveHour: 80, weekly: 90, from: 'account' } }]
    }
  ]
})

// Shaped from `cedarloom capabilities --json`, shortened to the fields the worker reads.
const CAPABILITIES = JSON.stringify({ active: true, version: '0.59.0', contract: { major: 7, minor: 0 }, githubHost: 'github.com', providers: { repository: 'github', issues: 'github' } })

// A CLI whose contract fits unless `answers` gives `capabilities`; a command it does not answer exits 2.
function fakeCedarloom(answers: Record<string, CommandResult>): { cedarloom: CedarloomRunner; seen: string[][] } {
  const seen: string[][] = []
  const known: Record<string, CommandResult> = { capabilities: ok(CAPABILITIES), ...answers }
  const cedarloom: CedarloomRunner = async (args) => {
    seen.push([...args])
    return known[args[0] ?? ''] ?? { failure: 'failed', exitStatus: 2, output: '' }
  }
  return { cedarloom, seen }
}

const WORKSPACES = {
  workspaces: [
    // Same path as the plain job, on an SSH host: must not match a local worktree.
    { id: 'ws-remote', kind: 'worktree', name: 'lantern-12', path: '/work/plain/lantern-12', branch: 'feat/12-cache', hostId: 'ssh:devbox' },
    { id: 'ws-harbor', kind: 'worktree', name: 'harbor-40', path: '/work/orca/harbor-40', branch: 'fix/40-upload', hostId: 'local' }
  ],
  truncated: false
}

// A development folder: no Update button, no release check, no `orca` run.
const NO_UPDATES = {
  orca: async (): Promise<CommandResult> => ({ failure: 'failed', exitStatus: 1, output: '' }),
  pluginDir: '/work/dev/orca-cedarloom',
  fetch: async (): Promise<Response> => {
    throw new Error('no network in tests')
  }
}

async function mountWith(answers: Record<string, CommandResult>, tab = 'work', results: Record<string, unknown> = {}) {
  const fake = fakeCedarloom(answers)
  const host = mockHost({ storage: { tab }, results: { 'workspace.list': WORKSPACES, ...results } })
  const deps = { ...NO_UPDATES, cedarloom: fake.cedarloom, now: () => NOW, every: () => () => undefined }
  const main = { default: (orca: OrcaWorkerApi) => start(orca, deps) }
  const worker = await mountWorker(main, { host, commands: ['cedarloom.showInbox'] })
  return { worker, seen: fake.seen }
}

function lastStatusBar(worker: Awaited<ReturnType<typeof mountWith>>['worker']): { id?: unknown; text?: unknown; tone?: unknown } | null {
  const last = worker.host.callsOf('statusBar.update').at(-1)
  if (typeof last !== 'object' || last === null) return null
  return {
    id: 'id' in last ? last.id : undefined,
    text: 'text' in last ? last.text : undefined,
    tone: 'tone' in last ? last.tone : undefined
  }
}

void test('each refresh runs todo and overview and counts todo steps plus needs-you jobs', async () => {
  const { worker, seen } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) })
  await worker.request('cedarloom.refresh')
  seen.length = 0
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual(seen, [['capabilities', '--json'], ['todo', '--json'], ['overview', '--json', '--since', '1m']])
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.refreshedAt, NOW)
  assert.equal(snapshot.todoPartial, false)
  assert.deepEqual(snapshot.todo, [
    { kind: 'plugin-update', target: '', reason: 'cedarloom 0.37.0 is installed, 0.38.0 is released', command: ['cedarloom', 'update'] },
    { kind: 'merge', target: 'example-org/harbor#7', reason: 'green and clean, merge is off', command: ['gh', 'pr', 'merge', '7', '-R', 'example-org/harbor', '--squash'] },
    { kind: 'needs-owner', target: 'example-org/lantern#42', reason: 'labelled needs-owner: blocked: a required review missing', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'labelled cl:needs-human: Choose the cache directory', command: null }
  ])
  assert.deepEqual(snapshot.jobs, [
    { kind: 'coordinator', repo: 'example-org/lantern', numbers: [12, 15], titles: ['Cache parsed manifests', 'Add a dark theme'], sessionProvider: 'plain', status: 'running', started: Date.parse('2026-06-01T11:00:00Z'), workspaceId: null, tokens: { used: 152400, cap: 2000000 } },
    { kind: 'follow-up', repo: 'example-org/harbor', numbers: [40], titles: [''], sessionProvider: 'orca', status: 'needs-you', started: Date.parse('2026-06-01T11:30:00Z'), workspaceId: 'ws-harbor', tokens: null }
  ])
  // 4 todo steps + 1 needs-you job = 5 (the running job is not counted in the Inbox).
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '5', tone: 'warning' })
  assert.equal(worker.posts.at(-1)?.event, 'cedarloom.updated')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

void test('empty todo and no needs-you jobs show a neutral zero in the status bar', async () => {
  const runningOnly = JSON.stringify({
    health: { running: true },
    inProgress: [{ kind: 'worker', repo: 'example-org/lantern', numbers: [1], titles: ['Work'], sessionProvider: 'plain', status: 'running', started: '2026-06-01T11:00:00Z' }],
    held: []
  })
  const { worker } = await mountWith({ todo: ok('{"steps":[]}'), overview: ok(runningOnly) })
  await worker.request('cedarloom.refresh')
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '0', tone: 'neutral' })
  await worker.deactivate()
})

const missing: CommandResult = { failure: 'cedarloom-missing', exitStatus: null, output: '' }

void test('cedarloom missing: refresh fails cleanly and status bar shows a dash', async () => {
  const { worker } = await mountWith({ capabilities: missing })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'cedarloom-failed')
  assert.deepEqual(snapshot.todo, { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null, message: '' })
  assert.deepEqual(snapshot.jobs, snapshot.todo)
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '-', tone: 'neutral' })
  const reply = await worker.command('cedarloom.showInbox')
  assert.equal(typeof reply === 'string' && reply.length > 0 && !/\b0\b/.test(reply), true)
  await worker.deactivate()
})

void test('a todo read that warned (exit status 1) keeps its steps and marks the count as possibly short', async () => {
  const warnedTodo: CommandResult = { failure: 'failed', exitStatus: 1, output: TODO }
  const { worker } = await mountWith({ todo: warnedTodo, overview: ok(OVERVIEW) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.todoPartial, true)
  assert.equal(Array.isArray(snapshot.todo) ? snapshot.todo.length : 0, 4)
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '5?', tone: 'warning' })
  const reply = await worker.command('cedarloom.showInbox')
  assert.match(String(reply), /\b5\?/)
  await worker.deactivate()
})

void test('when todo fails but overview succeeds, needs-you jobs still appear with a partial count', async () => {
  const { worker } = await mountWith({ todo: { failure: 'failed', exitStatus: 2, output: '' }, overview: ok(OVERVIEW) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(snapshot.todo, { command: 'todo', code: 'failed', exitStatus: 2 })
  assert.equal(Array.isArray(snapshot.jobs) ? snapshot.jobs.length : 0, 2)
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '1?', tone: 'warning' })
  await worker.deactivate()
})

void test('when overview fails but todo succeeds, todo steps still appear with a partial count', async () => {
  const { worker } = await mountWith({ todo: ok(TODO), overview: { failure: 'timeout', exitStatus: null, output: '' } })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.equal(Array.isArray(snapshot.todo) ? snapshot.todo.length : 0, 4)
  assert.deepEqual(snapshot.jobs, { command: 'overview', code: 'timeout', exitStatus: null })
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '4?', tone: 'warning' })
  await worker.deactivate()
})

void test('malformed todo JSON is rejected as bad_output', async () => {
  const { worker } = await mountWith({
    todo: ok('{"steps":[{"kind":"merge","target":"a/b#1","reason":"ok","command":"not-an-array"}]}'),
    overview: ok(OVERVIEW)
  })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual(snapshot.todo, { command: 'todo', code: 'bad_output', exitStatus: 0 })
  await worker.deactivate()
})

void test('the status bar command selects the Inbox tab', async () => {
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) }, 'work')
  await worker.request('cedarloom.refresh')
  const reply = await worker.command('cedarloom.showInbox')
  assert.match(String(reply), /\b5\b/)
  assert.equal(worker.host.data().storage['tab'], 'inbox')
  await worker.deactivate()
})

void test('a CLI of contract 7.x fits, and the reads run', async () => {
  await Promise.all(
    [{ major: 7, minor: 0 }, { major: 7, minor: 3 }].map(async (contract) => {
      const { worker } = await mountWith({ capabilities: ok(JSON.stringify({ version: '0.50.0', contract })), todo: ok(TODO), overview: ok(OVERVIEW) })
      const snapshot = await worker.request('cedarloom.refresh')
      await worker.deactivate()
      assert.equal(snapshot.status, 'ok', JSON.stringify(contract))
    })
  )
})

void test('a CLI with another contract major or no contract gets the contract failure, and no read runs', async () => {
  const cases: [CommandResult, string | null][] = [
    [ok(JSON.stringify({ version: '2.0.0', contract: { major: 8, minor: 0 } })), '8.0'],
    [ok(JSON.stringify({ version: '0.58.0', contract: { major: 6, minor: 0 } })), '6.0'],
    [ok(JSON.stringify({ version: '0.54.0', contract: { major: 3, minor: 2 } })), '3.2'],
    [ok(JSON.stringify({ version: '0.40.0', contract: { major: 0, minor: 9 } })), '0.9'],
    [ok(JSON.stringify({ version: '0.46.0' })), null]
  ]
  await Promise.all(
    cases.map(async ([answer, contract]) => {
      const { worker, seen } = await mountWith({ capabilities: answer, todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
      // Joins the refresh the worker starts with, so the reads below are the only ones counted.
      await worker.request('cedarloom.refresh')
      seen.length = 0
      const snapshot = await worker.request('cedarloom.refresh')
      const work = await worker.request('cedarloom.work')
      await worker.deactivate()
      const failure = { command: 'capabilities', code: 'contract', exitStatus: answer.exitStatus, contract }
      assert.deepEqual([snapshot.status, snapshot.todo, snapshot.jobs, work.failure], ['cedarloom-failed', failure, failure, failure])
      assert.deepEqual(seen, [['capabilities', '--json'], ['capabilities', '--json']])
    })
  )
})

void test('the Work read runs its reads and passes on their rows, what waits for the owner first', async () => {
  const { worker, seen } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS), run: ok(RUNS), usage: ok(USAGE) })
  seen.length = 0
  assert.deepEqual(await worker.request('cedarloom.work', { usage: true }), {
    failure: null,
    watcherRunning: true,
    unreadableRuns: 1,
    runs: [
      { runId: 'run-12', repo: 'example-org/lantern', tracker: null, issue: 12, pr: 44, step: 'merge', waiting: { kind: 'gate', reason: 'owner gate at this head' } },
      { runId: 'run-18', repo: 'example-org/lantern', tracker: null, issue: 18, pr: null, step: null, waiting: { kind: 'hold', reason: 'held: claude at its usage line' } },
      { runId: 'run-3', repo: 'example-org/compass', tracker: null, issue: 3, pr: null, step: 'build', waiting: null }
    ],
    accounts: [
      {
        agent: 'claude',
        account: 2,
        readAt: Date.parse('2026-06-01T11:58:00Z'),
        fiveHour: { pct: 74, line: 80, resetsAt: Date.parse('2026-06-01T14:00:00Z') },
        sevenDay: { pct: 31.5, line: 90, resetsAt: null }
      }
    ],
    jobs: [
      { kind: 'coordinator', repo: 'example-org/lantern', numbers: [12, 15], titles: ['Cache parsed manifests', 'Add a dark theme'], sessionProvider: 'plain', status: 'running', started: Date.parse('2026-06-01T11:00:00Z'), workspaceId: null, tokens: { used: 152400, cap: 2000000 } },
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [40], titles: [''], sessionProvider: 'orca', status: 'needs-you', started: Date.parse('2026-06-01T11:30:00Z'), workspaceId: 'ws-harbor', tokens: null }
    ],
    held: [
      { at: 'example-org/lantern#18', time: Date.parse('2026-06-01T10:00:00Z'), reason: 'not picked: it waits for the next batch (readyIssues.batch 2), behind example-org/lantern#15' },
      { at: 'example-org/compass ready issues', time: Date.parse('2026-06-01T09:00:00Z'), reason: 'held: paused' }
    ],
    starts: [
      { class: 'ready', source: 'queue', repo: 'example-org/compass', number: 3, title: 'Move the tests to Vitest', priority: 'high', held: 'not picked: it waits for room under the worker cap' },
      { class: 'ready', source: 'label', repo: 'example-org/harbor', number: 15, title: 'Build on the next Node.js release', priority: 'low', held: null }
    ],
    unreached: ['example-org/lantern#21'],
    finished: [
      { repo: 'example-org/harbor', issue: null, pr: 40, outcome: 'merged', score: 67, ended: Date.parse('2026-06-01T12:00:00Z'), toMerge: 26 * 60 * 60 * 1000, tokens: null },
      { repo: 'example-org/compass', issue: 3, pr: null, outcome: 'failed', score: 41, ended: Date.parse('2026-05-31T09:00:00Z'), toMerge: null, tokens: null },
      { repo: 'example-org/lantern', issue: 12, pr: 44, outcome: 'merged', score: 100, ended: Date.parse('2026-05-30T11:30:00Z'), toMerge: 90 * 60 * 1000, tokens: 278000 }
    ],
    github: { issues: true, pulls: true, host: 'github.com' }
  })
  assert.deepEqual(seen, [['capabilities', '--json'], ['overview', '--json', '--since', '1m'], ['queue', '--json'], ['tasks', '--json', '--since', '30d'], ['run', 'list', '--json'], ['usage', '--json']])
  await worker.deactivate()
})

void test('with usage off the Work read runs no usage command', async () => {
  const { worker, seen } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS), run: ok(RUNS), usage: ok(USAGE) })
  seen.length = 0
  const work = await worker.request('cedarloom.work', { usage: false })
  assert.equal(work.accounts, null)
  assert.equal(seen.some((args) => args[0] === 'usage'), false)
  await worker.deactivate()
})

void test('a run list or usage read of another shape fails its own section and keeps the rest', async () => {
  const unknownWait = ok('{"runs": [{"runId": "r", "repo": null, "tracker": null, "issue": 1, "pr": null, "step": null, "waiting": {"kind": "other", "reason": ""}}]}')
  const noLines = ok('{"agents": [{"agent": "claude", "readAt": "2026-06-01T11:58:00Z", "accounts": [{"account": 1}]}]}')
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS), run: unknownWait, usage: noLines })
  const work = await worker.request('cedarloom.work', { usage: true })
  assert.deepEqual(
    [work.failure, work.jobs.length, work.runs, work.accounts],
    [null, 2, { command: 'run list', code: 'bad_output', exitStatus: 0 }, { command: 'usage', code: 'bad_output', exitStatus: 0 }]
  )
  await worker.deactivate()
})

void test('the GitHub links follow the providers the CLI reads issues and pull requests through, on the GitHub host it names', async () => {
  const providers = { repository: 'gitlab', issues: 'github' }
  const links = async (githubHost?: string) => {
    const capabilities = ok(JSON.stringify({ active: true, version: '0.58.0', contract: { major: 7, minor: 0 }, providers, githubHost }))
    const { worker } = await mountWith({ capabilities, todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
    const { github } = await worker.request('cedarloom.work')
    await worker.deactivate()
    return github
  }
  const none = { issues: false, pulls: false, host: 'github.com' }
  assert.deepEqual(
    await Promise.all([
      links('github.example.com'),
      links('github.example.com:8443'),
      links(),
      links('github.example.com/other'),
      links('GitHub.Example.com'),
      links('github.example.com:99999')
    ]),
    [
      { issues: true, pulls: false, host: 'github.example.com' },
      { issues: true, pulls: false, host: 'github.example.com:8443' },
      none,
      none,
      none,
      none
    ]
  )
})

void test('an overview that warned (exit status 1) still gives its rows', async () => {
  const warned = { failure: 'failed', exitStatus: 1, output: OVERVIEW } as const
  const { worker } = await mountWith({ todo: ok(TODO), overview: warned, queue: ok(QUEUE) })
  const work = await worker.request('cedarloom.work')
  assert.deepEqual([work.failure, work.jobs.length, work.held.length, work.starts.length], [null, 2, 2, 2])
  await worker.deactivate()
})

void test('a Work read reports watcherRunning: false when the watcher is not running', async () => {
  const stopped = JSON.stringify({ health: { running: false }, inProgress: [], held: [] })
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(stopped), queue: ok(QUEUE), tasks: ok(TASKS) })
  const work = await worker.request('cedarloom.work')
  const finishedCount = Array.isArray(work.finished) ? work.finished.length : work.finished
  assert.deepEqual([work.failure, work.watcherRunning, work.jobs.length, work.starts.length, finishedCount], [null, false, 0, 2, 3])
  await worker.deactivate()
})

const endedOn = (day: number) => ({ repo: 'example-org/lantern', issue: day, pr: null, outcome: 'failed', start: '2026-05-01T00:00:00.000Z', end: `2026-05-${String(day).padStart(2, '0')}T00:00:00.000Z`, score: 50 })

void test('the finished tasks are the newest ten', async () => {
  const tasks = ok(JSON.stringify([3, 1, 12, 7, 5, 9, 2, 11, 4, 8, 6, 10].map(endedOn)))
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks })
  const { finished } = await worker.request('cedarloom.work')
  assert.deepEqual(Array.isArray(finished) ? finished.map((t) => t.issue) : finished, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
  await worker.deactivate()
})

const TASKS_FAILURES = [
  ['tasks failing with a non-2 exit status', { failure: 'failed', exitStatus: 1, output: '' }, { command: 'tasks', code: 'failed', exitStatus: 1 }],
  ['a finished task without its score', ok('[{"repo": "example-org/lantern", "issue": 1, "pr": 2, "outcome": "merged", "start": "2026-05-30T10:00:00Z", "end": "2026-05-30T11:00:00Z"}]'), { command: 'tasks', code: 'bad_output', exitStatus: 0 }],
  ['tasks that timed out', { failure: 'timeout', exitStatus: null, output: '' }, { command: 'tasks', code: 'timeout', exitStatus: null }]
] as const

for (const [name, tasks, finished] of TASKS_FAILURES) {
  void test(`the rest of the Work read holds when the tasks read fails: ${name}`, async () => {
    const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks })
    const work = await worker.request('cedarloom.work')
    assert.deepEqual([work.failure, work.jobs.length, work.held.length, work.starts.length, work.finished], [null, 2, 2, 2, finished])
    await worker.deactivate()
  })
}

const EMPTY_WORK = { watcherRunning: false, runs: [], unreadableRuns: 0, accounts: null, jobs: [], held: [], starts: [], unreached: [], finished: [], github: { issues: false, pulls: false, host: 'github.com' } }

const WORK_FAILURES = [
  ['cedarloom missing', { capabilities: missing }, { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null, message: '' }],
  ['a capabilities that exits 2', { capabilities: { failure: 'failed', exitStatus: 2, output: '' } }, { command: 'capabilities', code: 'failed', exitStatus: 2, message: '' }],
  ['a CLI that refuses capabilities', { capabilities: { failure: 'failed', exitStatus: 1, output: '', stderr: 'cedarloom 0.47.0 does not run cedarloom 0.46.0 in Claude Code; bring both to one version: cedarloom update\n' } }, { command: 'capabilities', code: 'failed', exitStatus: 1, message: 'cedarloom 0.47.0 does not run cedarloom 0.46.0 in Claude Code; bring both to one version: cedarloom update' }],
  ['a start without its fields', { todo: ok(TODO), overview: ok(OVERVIEW), queue: ok('{"starts": [{"repo": "example-org/compass"}], "unreached": []}') }, { command: 'queue', code: 'bad_output', exitStatus: 0 }],
  ['an overview that is not JSON', { todo: ok(TODO), overview: ok('note: not JSON'), queue: ok(QUEUE) }, { command: 'overview', code: 'bad_output', exitStatus: 0 }],
  ['a queue that failed with no JSON', { todo: ok(TODO), overview: ok(OVERVIEW), queue: { failure: 'failed', exitStatus: 1, output: '' } }, { command: 'queue', code: 'failed', exitStatus: 1 }]
] as const

for (const [name, answers, failure] of WORK_FAILURES) {
  void test(`a Work read fails without rows: ${name}`, async () => {
    const { worker } = await mountWith(answers)
    assert.deepEqual(await worker.request('cedarloom.work'), { failure, ...EMPTY_WORK })
    await worker.deactivate()
  })
}

void test('cedarloom.focusTerminal focuses the matched workspace first terminal', async () => {
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) }, 'inbox', {
    'terminal.list': { terminals: [{ id: 'term-1', title: 'Agent' }, { id: 'term-2', title: 'Shell' }], truncated: false },
    'terminal.focus': { focused: true }
  })
  assert.deepEqual(await worker.request('cedarloom.focusTerminal', { workspaceId: 'ws-harbor' }), { focused: true })
  assert.deepEqual(worker.host.callsOf('terminal.list'), [{ workspaceId: 'ws-harbor' }])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term-1' }])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

void test('cedarloom.focusTerminal returns focused: false when a workspace has no terminals', async () => {
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) }, 'inbox', {
    'terminal.list': { terminals: [], truncated: false }
  })
  assert.deepEqual(await worker.request('cedarloom.focusTerminal', { workspaceId: 'ws-harbor' }), { focused: false })
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [])
  await worker.deactivate()
})

void test('cedarloom.focusTerminal skips terminal.focus when a newer focus request supersedes it', async () => {
  let resolveFirst!: (value: { terminals: { id: string }[]; truncated: boolean }) => void
  let markFirstStarted!: () => void
  let markSecondFocused!: () => void
  const firstStarted = new Promise<void>((r) => {
    markFirstStarted = r
  })
  const secondFocused = new Promise<void>((r) => {
    markSecondFocused = r
  })
  const firstTerminals = new Promise<{ terminals: { id: string }[]; truncated: boolean }>((r) => {
    resolveFirst = r
  })
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) }, 'inbox', {
    'terminal.list': (params: { workspaceId: string }) => {
      if (params.workspaceId === 'ws-old') {
        markFirstStarted()
        return firstTerminals
      }
      return { terminals: [{ id: 'term-new' }], truncated: false }
    },
    'terminal.focus': () => {
      markSecondFocused()
      return { focused: true }
    }
  })
  const first = worker.request('cedarloom.focusTerminal', { workspaceId: 'ws-old' })
  await firstStarted
  const second = worker.request('cedarloom.focusTerminal', { workspaceId: 'ws-new' })
  await secondFocused
  resolveFirst({ terminals: [{ id: 'term-old' }], truncated: false })
  assert.deepEqual(await Promise.all([first, second]), [{ focused: false }, { focused: true }])
  assert.deepEqual(worker.host.callsOf('terminal.focus'), [{ terminalId: 'term-new' }])
  await worker.deactivate()
})

void test('malformed overview worktree is rejected as bad_output', async () => {
  const badOverview = JSON.stringify({
    health: { running: true },
    inProgress: [{ kind: 'worker', repo: 'example-org/lantern', numbers: [1], titles: ['Work'], worktree: 42 }],
    held: []
  })
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(badOverview) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual(snapshot.jobs, { command: 'overview', code: 'bad_output', exitStatus: 0 })
  await worker.deactivate()
})

void test('workspace.list failure leaves jobs readable with null workspaceId', async () => {
  const { worker } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW) }, 'inbox', {
    'workspace.list': () => {
      throw hostError('unavailable')
    }
  })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(Array.isArray(snapshot.jobs) ? snapshot.jobs.map((j) => j.workspaceId) : null, [null, null])
  await worker.deactivate()
})

const flushWorker = (): Promise<void> => new Promise((r) => setImmediate(r))

const OPTIONED_TODO = JSON.stringify({
  steps: [
    {
      kind: 'owner-issue',
      target: 'example-org/compass#9',
      reason: 'Choose cache path',
      question: {
        id: 'IC_kwDO123',
        options: [
          { letter: 'A', label: 'Use XDG cache', recommended: true },
          { letter: 'B', label: 'Keep local folder' }
        ]
      }
    },
    {
      kind: 'owner-issue',
      target: 'example-org/compass#10',
      reason: 'Pick format',
      question: {
        id: '2026-06-01T12:00:00Z',
        recommended: 'B',
        options: [
          { letter: 'A', label: 'JSON' },
          { letter: 'B', label: 'YAML' }
        ]
      }
    }
  ]
})

void test('todo steps parse the question the CLI prints: its id, options and recommended letter', async () => {
  const { worker } = await mountWith({ todo: ok(OPTIONED_TODO), overview: ok(OVERVIEW) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual(snapshot.todo, [
    {
      kind: 'owner-issue',
      target: 'example-org/compass#9',
      reason: 'Choose cache path',
      command: null,
      options: [
        { letter: 'A', label: 'Use XDG cache', recommended: true },
        { letter: 'B', label: 'Keep local folder', recommended: false }
      ],
      questionId: 'IC_kwDO123'
    },
    {
      kind: 'owner-issue',
      target: 'example-org/compass#10',
      reason: 'Pick format',
      command: null,
      options: [
        { letter: 'A', label: 'JSON', recommended: false },
        { letter: 'B', label: 'YAML', recommended: true }
      ],
      questionId: '2026-06-01T12:00:00Z'
    }
  ])
  await worker.deactivate()
})

void test('unsafe or incompatible optional question metadata degrades to a plain row without dropping other steps', async () => {
  const unsafeContent = JSON.stringify({
    steps: [
      {
        kind: 'owner-issue',
        target: 'example-org/compass#9',
        reason: 'Choose cache path',
        question: { id: 'IC_kwDO123', options: [{ letter: 'A', label: 'latency < 50ms' }, { letter: 'B', label: 'Skip' }] }
      },
      { kind: 'owner-issue', target: 'example-org/compass#10', reason: 'Choose', question: { id: 'IC_kwDO124', options: [{ letter: 'A', label: 'One' }] } },
      {
        kind: 'owner-issue',
        target: 'example-org/compass#11',
        reason: 'Choose',
        question: { id: 'IC_kwDO125', options: ['A', 'B', 'C', 'D', 'E'].map((letter) => ({ letter, label: letter })) }
      },
      { kind: 'owner-issue', target: 'example-org/compass#12', reason: 'Choose', question: { id: 'IC_kwDO126', options: [{ letter: 'A', label: 'One' }, { letter: 'B', label: ' ' }] } },
      { kind: 'owner-issue', target: 'example-org/compass#13', reason: 'Choose', questionId: 'IC_kwDO127', options: [{ letter: 'A', label: 'One' }, { letter: 'B', label: 'Two' }] }
    ]
  })
  const { worker: safeWorker } = await mountWith({ todo: ok(unsafeContent), overview: ok(OVERVIEW) })
  const safeSnap = await safeWorker.request('cedarloom.refresh')
  assert.deepEqual(safeSnap.todo, [
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'Choose cache path', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#10', reason: 'Choose', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#11', reason: 'Choose', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#12', reason: 'Choose', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#13', reason: 'Choose', command: null }
  ])
  await safeWorker.deactivate()

  const badSchema = JSON.stringify({
    steps: [
      { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'x', question: 'not-an-object' },
      { kind: 'merge', target: 'example-org/harbor#12', reason: 'Ready to merge' }
    ]
  })
  const { worker: badWorker } = await mountWith({ todo: ok(badSchema), overview: ok(OVERVIEW) })
  const badSnap = await badWorker.request('cedarloom.refresh')
  assert.deepEqual(badSnap.todo, [
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'x', command: null },
    { kind: 'merge', target: 'example-org/harbor#12', reason: 'Ready to merge', command: null }
  ])
  await badWorker.deactivate()
})

void test('cedarloom.answer runs a fixed argument array with and without questionId and refreshes', async () => {
  const { worker, seen } = await mountWith({
    todo: ok(TODO),
    overview: ok(OVERVIEW),
    answer: ok('example-org/compass#9: answered B (Keep local folder) https://github.com/example-org/compass/issues/9#issuecomment-1\n')
  })
  await worker.request('cedarloom.refresh')
  seen.length = 0
  const withId = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'B', questionId: 'IC_kwDO123' })
  assert.deepEqual(withId, {
    ok: true,
    target: 'example-org/compass#9',
    letter: 'B',
    summary: 'example-org/compass#9: answered B (Keep local folder) https://github.com/example-org/compass/issues/9#issuecomment-1'
  })
  await flushWorker()
  assert.deepEqual(seen, [
    ['answer', 'example-org/compass#9', 'B', '--question', 'IC_kwDO123'],
    ['capabilities', '--json'],
    ['todo', '--json'],
    ['overview', '--json', '--since', '1m']
  ])
  seen.length = 0
  const withoutId = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'A' })
  assert.equal(withoutId.ok, true)
  await flushWorker()
  assert.deepEqual(seen[0], ['answer', 'example-org/compass#9', 'A'])
  await worker.deactivate()
})

void test('cedarloom.answer rejects invalid, flag-like, or traversal targets, bad letters, and unsafe question ids', async () => {
  const { worker, seen } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), answer: ok('ok') })
  await worker.request('cedarloom.refresh')
  seen.length = 0
  const results = await Promise.all([
    worker.request('cedarloom.answer', { target: '--help', letter: 'A' }),
    worker.request('cedarloom.answer', { target: '--help/repo#1', letter: 'A' }),
    worker.request('cedarloom.answer', { target: '-q/repo#1', letter: 'A' }),
    worker.request('cedarloom.answer', { target: 'owner/..#1', letter: 'A' }),
    worker.request('cedarloom.answer', { target: 'example-org/compass#0', letter: 'A' }),
    worker.request('cedarloom.answer', { target: 'example-org/compass#9; rm -rf ~', letter: 'A' }),
    worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'A', questionId: '--force' }),
    worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'A', questionId: 'a/../b' })
  ])
  for (const res of results) {
    assert.equal(res.ok, false)
    if (!res.ok) assert.equal(res.code, 'invalid-input')
  }
  assert.equal(parseAnswerInput({ target: 'example-org/compass#9', letter: 'E' }), null)
  assert.equal(parseAnswerInput({ target: 'example-org/compass#9', letter: 'a' }), null)
  assert.deepEqual(seen, [])
  await worker.deactivate()
})

void test('cedarloom.answer classifies refusals, missing CLI, a usage error, timeout, too_large, and null exitStatus and redacts sensitive stderr', async () => {
  const cases: readonly [CommandResult, string, RegExp, boolean][] = [
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: '\u001b[31mexample-org/compass#9: not answered: a newer CedarLoom question exists\u001b[0m\n' }, 'refused', /newer CedarLoom question/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: 'Error: ghp_secretToken1234567890\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: 'file:///Users/dev/cedarloom/dist/cli.mjs:42\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: '    at runAnswer (/Users/dev/answer.js:42:10)\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: "Error: ENOENT: open '/Users/dev/.config/gh/hosts.yml'\n" }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'cedarloom-missing', exitStatus: null, output: '' }, 'cedarloom-missing', /not found/, false],
    [{ failure: 'failed', exitStatus: 2, output: '', stderr: 'usage: cedarloom answer <ref> <letter>' }, 'refused', /^usage: cedarloom answer/, false],
    [{ failure: 'timeout', exitStatus: null, output: '' }, 'timeout', /timed out/, true],
    [{ failure: 'too_large', exitStatus: null, output: '' }, 'too_large', /too large/, true],
    [{ failure: 'failed', exitStatus: null, output: '' }, 'failed', /did not complete/, true]
  ]
  const postTodo = JSON.stringify({ steps: [{ kind: 'merge', target: 'example-org/harbor#12', reason: 'Post-answer step' }] })
  const outcomes = await Promise.all(
    cases.map(async ([answerResult, expectedCode, expectedPattern, refreshes]) => {
      let currentTodo = TODO
      const seen: string[][] = []
      const cedarloom: CedarloomRunner = async (args) => {
        seen.push([...args])
        if (args[0] === 'answer') return answerResult
        if (args[0] === 'todo') return ok(currentTodo)
        return ok(args[0] === 'capabilities' ? CAPABILITIES : OVERVIEW)
      }
      const host = mockHost({ storage: { tab: 'inbox' }, results: { 'workspace.list': WORKSPACES } })
      const worker = await mountWorker(
        { default: (orca: OrcaWorkerApi) => start(orca, { ...NO_UPDATES, cedarloom, now: () => NOW, every: () => () => undefined }) },
        { host, commands: ['cedarloom.showInbox'] }
      )
      await worker.request('cedarloom.refresh')
      currentTodo = postTodo
      seen.length = 0
      const outcome = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'A' })
      await flushWorker()
      const snap = await worker.request('cedarloom.snapshot')
      await worker.deactivate()
      return { outcome, seen, snap, expectedCode, expectedPattern, refreshes }
    })
  )
  for (const { outcome, seen, snap, expectedCode, expectedPattern, refreshes } of outcomes) {
    assert.equal(outcome.ok, false)
    if (!outcome.ok) {
      assert.equal(outcome.code, expectedCode)
      assert.match(outcome.message, expectedPattern)
      assert.equal(/ghp_|\/Users\/|\[31m/.test(outcome.message), false)
    }
    assert.deepEqual(seen[0], ['answer', 'example-org/compass#9', 'A'])
    assert.equal(Array.isArray(snap.todo) && snap.todo.some((s) => s.reason === 'Post-answer step'), refreshes)
  }
})

function gate<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

void test('cedarloom.answer refuses a second concurrent submission for the same target and publishes a fresh refresh after an in-flight poll', async () => {
  const answerStarted = gate<void>()
  const pendingAnswer = gate<CommandResult>()
  const staleTodo = gate<CommandResult>()
  const postTodo = JSON.stringify({ steps: [{ kind: 'merge', target: 'example-org/harbor#12', reason: 'After answer refresh' }] })
  let todoStage = 0
  const cedarloom: CedarloomRunner = async (args) => {
    if (args[0] === 'answer') {
      if (todoStage < 3) {
        answerStarted.resolve()
        return pendingAnswer.promise
      }
      return ok('example-org/compass#9: answered B')
    }
    if (args[0] === 'todo') {
      todoStage += 1
      if (todoStage === 2) return staleTodo.promise
      if (todoStage >= 3) return ok(postTodo)
      return ok(TODO)
    }
    return ok(args[0] === 'capabilities' ? CAPABILITIES : OVERVIEW)
  }
  const host = mockHost({ storage: { tab: 'inbox' }, results: { 'workspace.list': WORKSPACES } })
  const worker = await mountWorker(
    { default: (orca: OrcaWorkerApi) => start(orca, { ...NO_UPDATES, cedarloom, now: () => NOW, every: () => () => undefined }) },
    { host, commands: ['cedarloom.showInbox'] }
  )
  await worker.request('cedarloom.refresh')
  const staleRefresh = worker.request('cedarloom.refresh')
  const first = worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'A' })
  await answerStarted.promise
  const second = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'B' })
  assert.equal(!second.ok && second.code, 'in-flight')
  pendingAnswer.resolve(ok('example-org/compass#9: answered A (Use XDG cache)'))
  assert.equal((await first).ok, true)
  const duringRefresh = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'B' })
  assert.equal(!duringRefresh.ok && duringRefresh.code, 'in-flight')
  staleTodo.resolve(ok(TODO))
  await staleRefresh
  await flushWorker()
  const refreshed = await worker.request('cedarloom.snapshot')
  assert.deepEqual(refreshed.todo, [{ kind: 'merge', target: 'example-org/harbor#12', reason: 'After answer refresh', command: null }])
  const afterUnlock = await worker.request('cedarloom.answer', { target: 'example-org/compass#9', letter: 'B' })
  assert.equal(afterUnlock.ok, true)
  await flushWorker()
  await worker.deactivate()
})

const KEY = 'cedarloom.cedarloom'
// Orca's command, which is another on Linux.
const CLI = process.platform === 'linux' ? 'orca-ide' : 'orca'
const COMMAND = `${CLI} plugin update cedarloom.cedarloom`
const HASH = 'a'.repeat(64)
const REPO = 'https://github.com/CedarLoom/orca-cedarloom'
const GIT = { kind: 'git', url: REPO, ref: 'v0.12.0' }

/** Orca's user data folder with this plugin 0.12.0 installed from `source`, and `files` beside its install record. */
async function withInstall(source: object, run: (pluginDir: string) => Promise<void>, files: Record<string, object> = {}): Promise<void> {
  const userData = mkdtempSync(join(tmpdir(), 'cedarloom-userdata-'))
  const all = { 'plugins/plugins.lock.json': { version: 1, plugins: { [KEY]: { pluginKey: KEY, version: '0.12.0', source } } }, ...files }
  try {
    for (const [name, value] of Object.entries(all)) {
      mkdirSync(join(userData, name, '..'), { recursive: true })
      writeFileSync(join(userData, name), JSON.stringify(value))
    }
    await run(join(userData, 'plugins', KEY, HASH))
  } finally {
    rmSync(userData, { recursive: true, force: true })
  }
}

/** A catalog copy listing this plugin's `releases` as [version, minimumOrca], newest first. */
const listing = (releases: readonly (readonly [string, string])[]) => ({
  marketplace: { plugins: [{ id: KEY, releases: releases.map(([version, minimumOrca]) => ({ version, minimumOrca })) }] }
})

/** The release rules alone, over `deps` and an in-memory plugin storage. */
function updaterOver(deps: Partial<UpdateDeps>, storage: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(storage))
  const store = {
    get: async (key: string) => values.get(key),
    set: async (key: string, value: unknown) => void values.set(key, value)
  }
  const updater = createUpdater({ ...NO_UPDATES, now: () => NOW, ...deps }, store, () => undefined)
  return { command: updater.command, release: () => updater.release(new AbortController().signal) }
}

async function mountUpdater(deps: Partial<WorkerDeps>, storage: Record<string, boolean> = {}) {
  const host = mockHost({ storage: { tab: 'inbox', ...storage }, results: { 'workspace.list': WORKSPACES } })
  const all = { ...NO_UPDATES, cedarloom: fakeCedarloom({ todo: ok('{"steps":[]}'), overview: ok(OVERVIEW) }).cedarloom, now: () => NOW, every: () => () => undefined, ...deps }
  return mountWorker({ default: (orca: OrcaWorkerApi) => start(orca, all) }, { host })
}

void test('Update runs orca plugin update for this plugin only and shows the approve command an update waits on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-orca-'))
  const fingerprint = `ap1-${'0123456789abcdef'.repeat(2)}`
  const answer = JSON.stringify({ ok: false, error: { code: 'approval_required', message: 'cedarloom.cedarloom 0.14.0 needs approval before it can run.\n- Store data', data: { approvalFingerprint: fingerprint } } })
  writeFileSync(join(dir, 'answer.json'), answer)
  writeFileSync(join(dir, CLI), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(dir, 'calls')}'\ncat '${join(dir, 'answer.json')}'\nexit 3\n`)
  chmodSync(join(dir, CLI), 0o755)
  const path = process.env['PATH']
  process.env['PATH'] = `${dir}:${path}`
  try {
    const worker = await mountUpdater({ orca: runOrca, pluginDir: `/data/plugins/${KEY}/${HASH}` }, { checkForUpdates: false })
    const outcome = await worker.request('cedarloom.update')
    await worker.deactivate()
    assert.deepEqual(outcome, {
      kind: 'approval',
      command: `${COMMAND} --approve ${fingerprint}`,
      grants: ['cedarloom.cedarloom 0.14.0 needs approval before it can run.', '- Store data']
    })
    assert.equal(readFileSync(join(dir, 'calls'), 'utf8'), 'plugin update cedarloom.cedarloom --json\n')
  } finally {
    process.env['PATH'] = path
    rmSync(dir, { recursive: true, force: true })
  }
})

void test('the refresh answers before the release check, which posts the release afterwards', async () => {
  await withInstall(GIT, async (pluginDir) => {
    const tags = gate<Response>()
    const worker = await mountUpdater({ pluginDir, fetch: async () => tags.promise })
    assert.deepEqual((await worker.request('cedarloom.refresh')).update, { command: COMMAND, release: null })
    tags.resolve(Response.json([{ name: 'v0.14.0' }]))
    const posted = async (turns: number): Promise<boolean> => {
      if (worker.posts.some((post) => JSON.stringify(post.payload).includes('"release":"0.14.0"'))) return true
      if (turns === 0) return false
      await flushWorker()
      return posted(turns - 1)
    }
    assert.equal(await posted(1000), true)
    await worker.deactivate()
  })
})

void test('a GitHub install offers the newest version tag, asked again only after 6 hours, and nothing with the check off', async () => {
  await withInstall(GIT, async (pluginDir) => {
    let tags = ['v0.12.0', 'v0.14.0', 'v0.13.0', 'nightly']
    let now = NOW
    const deps = { pluginDir, fetch: async () => Response.json(tags.map((name) => ({ name }))), now: () => now }
    const updater = updaterOver(deps)
    const releases = [await updater.release()]
    tags = ['v0.15.0']
    now = NOW + 5 * 60 * 60 * 1000
    releases.push(await updater.release())
    now = NOW + 7 * 60 * 60 * 1000
    releases.push(await updater.release())
    assert.deepEqual(releases, ['0.14.0', '0.14.0', '0.15.0'])
    assert.equal(await updaterOver(deps, { checkForUpdates: false }).release(), null)
  })
})

void test('a failed tag request keeps the release found before it', async () => {
  await withInstall(GIT, async (pluginDir) => {
    let reachable = true
    let now = NOW
    const updater = updaterOver({
      pluginDir,
      fetch: async () => (reachable ? Response.json([{ name: 'v0.14.0' }]) : new Response('rate limited', { status: 403 })),
      now: () => now
    })
    const first = await updater.release()
    reachable = false
    now = NOW + 7 * 60 * 60 * 1000
    assert.deepEqual([first, await updater.release()], ['0.14.0', '0.14.0'])
  })
})

void test('a commit-pinned install has no update command and is offered no release', async () => {
  await withInstall({ kind: 'git', url: REPO, ref: 'b'.repeat(40) }, async (pluginDir) => {
    const updater = updaterOver({ pluginDir, fetch: async () => Response.json([{ name: 'v0.14.0' }]) })
    assert.deepEqual([await updater.command(), await updater.release()], [null, null])
  })
})

void test('a catalog install is offered the newest release of its own catalog that this Orca can install', async () => {
  const CATALOG = 'https://github.com/example-org/plugins.git'
  const source = { kind: 'marketplace', marketplace: { url: CATALOG, ref: 'main' }, plugin: { url: REPO, ref: 'v0.12.0' } }
  const files = {
    'plugins-data/marketplaces/sources.json': {
      sources: [
        { id: 'other', source: { url: 'https://github.com/example-org/other.git', ref: 'main' } },
        { id: 'own', source: { url: CATALOG, ref: 'main' } }
      ]
    },
    'plugins-data/marketplaces/snapshots/own.v2.json': listing([['0.15.0', '9.0.0'], ['0.14.0', '1.4.252'], ['0.13.0', '1.4.0']]),
    'plugins-data/marketplaces/snapshots/other.v2.json': listing([['0.20.0', '1.4.0']])
  }
  await withInstall(source, async (pluginDir) => {
    const updater = updaterOver({ pluginDir, orca: async () => ok('1.4.287\n') })
    assert.deepEqual([await updater.command(), await updater.release()], [COMMAND, '0.14.0'])
  }, files)
})

void test('a development folder has no key and runs no orca update', async () => {
  const seen: string[][] = []
  const worker = await mountUpdater({
    orca: async (args) => {
      seen.push([...args])
      return ok('')
    }
  })
  assert.deepEqual((await worker.request('cedarloom.refresh')).update, { command: null, release: null })
  assert.equal((await worker.request('cedarloom.update')).kind, 'failed')
  assert.deepEqual(seen, [])
  await worker.deactivate()
})
