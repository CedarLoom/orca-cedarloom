// The worker over a fake cedarloom CLI: refresh (`todo` + `overview`), status bar count,
// `cedarloom.showInbox`, and the Work tab (`overview` + `queue` + `tasks`).
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { CedarloomRunner, CommandResult } from './cedarloom-runner'
import { start } from './worker'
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
    { "kind": "coordinator", "repo": "example-org/lantern", "numbers": [12, 15], "titles": ["Cache parsed manifests", "Add a dark theme"], "sessionProvider": "plain", "branch": "feat/12-cache", "worktree": "/work/plain/lantern-12", "started": "2026-06-01T11:00:00.000Z", "status": "running", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000001" },
    { "kind": "follow-up", "repo": "example-org/harbor", "numbers": [40], "titles": [""], "sessionProvider": "orca", "branch": "fix/40-upload", "worktree": "/work/orca/harbor-40/", "started": "2026-06-01T11:30:00.000Z", "status": "needs-you", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000002" }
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
  { "repo": "example-org/lantern", "issue": 12, "pr": 44, "outcome": "merged", "start": "2026-05-30T10:00:00.000Z", "end": "2026-05-30T11:30:00.000Z", "score": 100 },
  { "repo": "example-org/compass", "issue": 3, "pr": null, "outcome": "failed", "start": "2026-05-31T08:00:00.000Z", "end": "2026-05-31T09:00:00.000Z", "score": 41 },
  { "repo": "example-org/harbor", "issue": null, "pr": 40, "outcome": "merged", "start": "2026-05-31T10:00:00.000Z", "end": "2026-06-01T12:00:00.000Z", "score": 67 },
  { "repo": "example-org/lantern", "issue": 21, "pr": null, "outcome": null, "start": "2026-06-01T09:00:00.000Z", "end": null, "score": null }
]`

// Shaped from `cedarloom capabilities --json`, shortened to the fields the worker reads.
const CAPABILITIES = JSON.stringify({ active: true, version: '0.47.0', contract: { major: 1, minor: 1 }, providers: { repository: 'github', issues: 'github' } })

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

async function mountWith(answers: Record<string, CommandResult>, tab = 'work', results: Record<string, unknown> = {}) {
  const fake = fakeCedarloom(answers)
  const host = mockHost({ storage: { tab }, results: { 'workspace.list': WORKSPACES, ...results } })
  const deps = { cedarloom: fake.cedarloom, now: () => NOW, every: () => () => undefined }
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
    { kind: 'coordinator', repo: 'example-org/lantern', numbers: [12, 15], titles: ['Cache parsed manifests', 'Add a dark theme'], sessionProvider: 'plain', status: 'running', started: Date.parse('2026-06-01T11:00:00Z'), workspaceId: null },
    { kind: 'follow-up', repo: 'example-org/harbor', numbers: [40], titles: [''], sessionProvider: 'orca', status: 'needs-you', started: Date.parse('2026-06-01T11:30:00Z'), workspaceId: 'ws-harbor' }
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

void test('a CLI of contract 1.x, 2.x or 3.x fits, and the reads run', async () => {
  await Promise.all(
    [{ major: 1, minor: 0 }, { major: 2, minor: 0 }, { major: 3, minor: 0 }].map(async (contract) => {
      const { worker } = await mountWith({ capabilities: ok(JSON.stringify({ version: '0.50.0', contract })), todo: ok(TODO), overview: ok(OVERVIEW) })
      const snapshot = await worker.request('cedarloom.refresh')
      await worker.deactivate()
      assert.equal(snapshot.status, 'ok', JSON.stringify(contract))
    })
  )
})

void test('a CLI with another contract major or no contract gets the contract failure, and no read runs', async () => {
  const cases: [CommandResult, string | null][] = [
    [ok(JSON.stringify({ version: '2.0.0', contract: { major: 4, minor: 0 } })), '4.0'],
    [ok(JSON.stringify({ version: '0.40.0', contract: { major: 0, minor: 9 } })), '0.9'],
    [ok(JSON.stringify({ version: '0.46.0' })), null],
    [{ failure: 'failed', exitStatus: 2, output: '' }, null]
  ]
  await Promise.all(
    cases.map(async ([answer, contract]) => {
      const { worker, seen } = await mountWith({ capabilities: answer, todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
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

void test('the Work read runs the overview, the queue and the tasks and passes on their rows', async () => {
  const { worker, seen } = await mountWith({ todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
  seen.length = 0
  assert.deepEqual(await worker.request('cedarloom.work'), {
    failure: null,
    watcherRunning: true,
    jobs: [
      { kind: 'coordinator', repo: 'example-org/lantern', numbers: [12, 15], titles: ['Cache parsed manifests', 'Add a dark theme'], sessionProvider: 'plain', status: 'running', started: Date.parse('2026-06-01T11:00:00Z'), workspaceId: null },
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [40], titles: [''], sessionProvider: 'orca', status: 'needs-you', started: Date.parse('2026-06-01T11:30:00Z'), workspaceId: 'ws-harbor' }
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
      { repo: 'example-org/harbor', issue: null, pr: 40, outcome: 'merged', score: 67, ended: Date.parse('2026-06-01T12:00:00Z'), toMerge: 26 * 60 * 60 * 1000 },
      { repo: 'example-org/compass', issue: 3, pr: null, outcome: 'failed', score: 41, ended: Date.parse('2026-05-31T09:00:00Z'), toMerge: null },
      { repo: 'example-org/lantern', issue: 12, pr: 44, outcome: 'merged', score: 100, ended: Date.parse('2026-05-30T11:30:00Z'), toMerge: 90 * 60 * 1000 }
    ],
    github: { issues: true, pulls: true, host: 'github.com' }
  })
  assert.deepEqual(seen, [['capabilities', '--json'], ['overview', '--json', '--since', '1m'], ['queue', '--json'], ['tasks', '--json', '--since', '30d']])
  await worker.deactivate()
})

void test('the GitHub links follow the providers the CLI reads issues and pull requests through, on the GitHub host it names', async () => {
  const providers = { repository: 'gitlab', issues: 'github' }
  const links = async (contract: { major: number; minor: number }, githubHost?: string) => {
    const capabilities = ok(JSON.stringify({ active: true, version: '0.50.0', contract, providers, githubHost }))
    const { worker } = await mountWith({ capabilities, todo: ok(TODO), overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
    const { github } = await worker.request('cedarloom.work')
    await worker.deactivate()
    return github
  }
  const none = { issues: false, pulls: false, host: 'github.com' }
  assert.deepEqual(
    await Promise.all([
      links({ major: 3, minor: 0 }, 'github.example.com'),
      links({ major: 3, minor: 0 }, 'github.example.com:8443'),
      links({ major: 2, minor: 0 }, 'github.example.com'),
      links({ major: 3, minor: 0 }),
      links({ major: 3, minor: 0 }, 'github.example.com/other'),
      links({ major: 3, minor: 0 }, 'GitHub.Example.com'),
      links({ major: 3, minor: 0 }, 'github.example.com:99999')
    ]),
    [
      { issues: true, pulls: false, host: 'github.example.com' },
      { issues: true, pulls: false, host: 'github.example.com:8443' },
      { issues: true, pulls: false, host: 'github.com' },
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

const EMPTY_WORK = { watcherRunning: false, jobs: [], held: [], starts: [], unreached: [], finished: [], github: { issues: false, pulls: false, host: 'github.com' } }

const WORK_FAILURES = [
  ['cedarloom missing', { capabilities: missing }, { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null, message: '' }],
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
        options: { A: { label: 'Use XDG cache', recommended: true }, B: { label: 'Keep local folder' } }
      }
    },
    {
      kind: 'owner-issue',
      target: 'example-org/compass#10',
      reason: 'Pick format',
      questionId: '2026-06-01T12:00:00Z',
      options: [
        { letter: 'A', label: 'JSON' },
        { letter: 'B', label: 'YAML', recommended: true }
      ]
    },
    {
      kind: 'needs-human',
      target: 'example-org/lantern#42',
      questionId: 'IC_kwDO456',
      reason: '```md\n- **A:** Ignored inside fence\n- **B:** Also ignored\n```\n`inline ```code``` ok`\nPick strategy\n\n- **A:** Retry once\n- **B:** Stop early (Recommended)   \n\n**Recommended (B):** Faster feedback'
    }
  ]
})

void test('todo steps parse structured question, options array, option map, and formatted reason options', async () => {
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
    },
    {
      kind: 'needs-human',
      target: 'example-org/lantern#42',
      reason: '```md\n- **A:** Ignored inside fence\n- **B:** Also ignored\n```\n`inline ```code``` ok`\nPick strategy\n\n- **A:** Retry once\n- **B:** Stop early (Recommended)   \n\n**Recommended (B):** Faster feedback',
      command: null,
      options: [
        { letter: 'A', label: 'Retry once', recommended: false },
        { letter: 'B', label: 'Stop early', recommended: true }
      ],
      questionId: 'IC_kwDO456'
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
        options: [{ letter: 'A', label: 'latency < 50ms' }, { letter: 'B', label: 'Skip' }]
      },
      {
        kind: 'owner-issue',
        target: 'example-org/compass#10',
        reason: '- **A:** One\n- **B:** Two\n- **C:** Three\n- **D:** Four\n- **E:** Five'
      },
      {
        kind: 'owner-issue',
        target: 'example-org/compass#11',
        reason: '- **A:** One\n- **B:** Two\n- **C:** '
      }
    ]
  })
  const { worker: safeWorker } = await mountWith({ todo: ok(unsafeContent), overview: ok(OVERVIEW) })
  const safeSnap = await safeWorker.request('cedarloom.refresh')
  assert.deepEqual(safeSnap.todo, [
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'Choose cache path', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#10', reason: '- **A:** One\n- **B:** Two\n- **C:** Three\n- **D:** Four\n- **E:** Five', command: null },
    { kind: 'owner-issue', target: 'example-org/compass#11', reason: '- **A:** One\n- **B:** Two\n- **C:** ', command: null }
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

void test('cedarloom.answer classifies refusals, missing CLI, too_old, timeout, too_large, and null exitStatus and redacts sensitive stderr', async () => {
  const cases: readonly [CommandResult, string, RegExp, boolean][] = [
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: '\u001b[31mexample-org/compass#9: not answered: a newer CedarLoom question exists\u001b[0m\n' }, 'refused', /newer CedarLoom question/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: 'Error: ghp_secretToken1234567890\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: 'file:///Users/dev/cedarloom/dist/cli.mjs:42\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: '    at runAnswer (/Users/dev/answer.js:42:10)\n' }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'failed', exitStatus: 1, output: '', stderr: "Error: ENOENT: open '/Users/dev/.config/gh/hosts.yml'\n" }, 'refused', /^cedarloom answer could not post the answer\.$/, false],
    [{ failure: 'cedarloom-missing', exitStatus: null, output: '' }, 'cedarloom-missing', /not found/, false],
    [{ failure: 'failed', exitStatus: 2, output: '', stderr: 'unknown command: answer' }, 'too_old', /cedarloom update/, false],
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
        { default: (orca: OrcaWorkerApi) => start(orca, { cedarloom, now: () => NOW, every: () => () => undefined }) },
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
    { default: (orca: OrcaWorkerApi) => start(orca, { cedarloom, now: () => NOW, every: () => () => undefined }) },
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
