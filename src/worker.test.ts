// The worker over a fake gh: what each state gives the panels and the status bar item.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { DoctorRunner } from './claude-doctor'
import type { DoctorResult } from './protocol'
import type { GhFailure, GhResult, GhRunner } from './gh-runner'
import { isAllowed } from './gh-shapes'
import type { CedarloomRunner } from './work'
import { start } from './worker'

const NOW = Date.parse('2026-06-01T12:00:00Z')

/** gh answers by subcommand and label; `fail` makes one kind of call fail. */
function fakeGh(fail: Record<string, GhFailure> = {}, override: Record<string, string> = {}): { run: GhRunner; seen: string[][] } {
  const seen: string[][] = []
  const answers: Record<string, string> = {
    'needs-owner': '[{"number":7,"title":"Older","createdAt":"2026-05-30T12:00:00Z"},{"number":9,"title":"Newer","createdAt":"2026-05-31T12:00:00Z"}]',
    'cl:ready-for-agent': '[{"number":1},{"number":2}]',
    pr: '[{"number":5,"title":"A change","isDraft":false,"reviewDecision":"APPROVED","statusCheckRollup":[{"__typename":"CheckRun","status":"COMPLETED","conclusion":"FAILURE"}]}]',
    repo: '{"defaultBranchRef":{"name":"main"}}',
    run: '[{"workflowName":"Checks","status":"in_progress","conclusion":"","createdAt":"2026-05-31T12:00:00Z"},{"workflowName":"Checks","status":"completed","conclusion":"failure","createdAt":"2026-05-31T11:00:00Z"}]',
    ...override
  }
  const run = async (args: readonly string[]): Promise<GhResult> => {
    seen.push([...args])
    assert.equal(isAllowed(args), true, args.join(' '))
    const label = args.find((a) => a.startsWith('--label='))?.slice('--label='.length)
    const kind = label ?? args[0] ?? ''
    const failure = fail[kind]
    return failure === undefined ? { ok: true, stdout: answers[kind] ?? '' } : { ok: false, failure }
  }
  return { run, seen }
}

const noClaude: DoctorRunner = () => Promise.reject(new Error('claude must not run'))
const noCedarloom: CedarloomRunner = () => Promise.reject(new Error('cedarloom must not run'))

const ok = (output: string): DoctorResult => ({ failure: null, exitStatus: 0, output })

/** `cedarloom watch list --json` output, in the shape the CLI prints. */
const watchList = (repos: readonly string[]): string => JSON.stringify({ repos: repos.map((repo) => ({ repo, paused: false, merge: true })) })

/** `watch` answers `cedarloom watch list --json` (the names, or a failed run); any other cedarloom call goes to `cedarloom`. */
async function mountWith(gh: GhRunner, watch: readonly string[] | DoctorResult, tab = 'runs', commands: { doctor?: DoctorRunner; cedarloom?: CedarloomRunner } = {}) {
  const host = mockHost({ storage: { tab } })
  const other = commands.cedarloom ?? noCedarloom
  const cedarloom: CedarloomRunner = async (args, signal) => {
    if (args[0] !== 'watch') return other(args, signal)
    assert.deepEqual(args, ['watch', 'list', '--json'])
    return 'failure' in watch ? watch : ok(watchList(watch))
  }
  const deps = { run: gh, doctor: noClaude, ...commands, cedarloom, now: () => NOW, every: () => () => undefined }
  const main = { default: (orca: OrcaWorkerApi) => start(orca, deps) }
  return mountWorker(main, { host, commands: ['cedarloom.showInbox'] })
}

const TOOLTIP = {
  'gh-missing': 'CedarLoom: the GitHub CLI (gh) was not found',
  'signed-out': 'CedarLoom: the GitHub CLI is signed out',
  'rate-limited': 'CedarLoom: GitHub rate limit reached, refresh again in an hour'
}

function lastStatusBar(worker: Awaited<ReturnType<typeof mountWith>>): unknown {
  return worker.host.callsOf('statusBar.update').at(-1)
}

void test('reads every watched repository and shows the inbox count', async () => {
  const worker = await mountWith(fakeGh().run, ['example-org/lantern'])
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(snapshot.inbox.map((i) => i.number), [9, 7])
  assert.deepEqual(snapshot.runs, [
    {
      repo: 'example-org/lantern',
      branch: { name: 'main', result: 'failing', running: true },
      pulls: [{ number: 5, title: 'A change', draft: false, checks: 'failing', review: 'approved' }],
      ready: 2
    }
  ])
  assert.deepEqual(snapshot.failures, [])
  assert.equal(snapshot.refreshedAt, NOW)
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '2', tone: 'warning', tooltip: 'CedarLoom: open questions for you' })
  assert.equal(worker.posts.at(-1)?.event, 'cedarloom.updated')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

/** The repositories gh was asked about. */
function askedRepos(seen: string[][]): Set<string> {
  const repos = seen.map((args) => args.find((a) => a.startsWith('--repo='))?.slice('--repo='.length) ?? args[args.indexOf('--') + 1] ?? '')
  return new Set(repos)
}

void test('repositories from cedarloom: gh reads exactly the watched ones', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, ['example-org/lantern', 'example-org/harbor', 'other-org/compass'])
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(askedRepos(gh.seen), new Set(['example-org/lantern', 'example-org/harbor', 'other-org/compass']))
  assert.deepEqual(snapshot.runs.map((r) => r.repo), ['example-org/lantern', 'example-org/harbor', 'other-org/compass'])
  await worker.deactivate()
})

void test('cedarloom missing: the refresh runs no gh and says why', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, { failure: 'cedarloom-missing', exitStatus: null, output: '' })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual([snapshot.status, snapshot.watchFailure], ['cedarloom-failed', { command: 'watch list', code: 'cedarloom-missing', exitStatus: null }])
  assert.deepEqual(gh.seen, [])
  const bar = lastStatusBar(worker)
  assert.equal(typeof bar === 'object' && bar !== null && 'text' in bar ? bar.text : null, '-')
  await worker.deactivate()
})

const WARNED = { command: 'watch list', code: 'failed', exitStatus: 1 } as const

void test('a watch list that warned (exit status 1) still gives its repositories, marked as maybe short', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, { failure: 'failed', exitStatus: 1, output: watchList(['example-org/lantern']) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual([snapshot.status, snapshot.watchFailure], ['ok', WARNED])
  assert.deepEqual(askedRepos(gh.seen), new Set(['example-org/lantern']))
  await worker.deactivate()
})

void test('a watch list that warned with no repositories is a failure, not an empty watch list', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, { failure: 'failed', exitStatus: 1, output: watchList([]) })
  const snapshot = await worker.request('cedarloom.refresh')
  assert.deepEqual([snapshot.status, snapshot.watchFailure], ['cedarloom-failed', WARNED])
  assert.deepEqual(gh.seen, [])
  await worker.deactivate()
})

void test('without repositories it runs no gh at all', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, [])
  assert.equal((await worker.request('cedarloom.refresh')).status, 'no-repos')
  assert.deepEqual(gh.seen, [])
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '-', tone: 'neutral', tooltip: 'CedarLoom: no repositories watched yet' })
  await worker.deactivate()
})

for (const failure of ['gh-missing', 'signed-out', 'rate-limited'] as const) {
  void test(`${failure} stops the refresh with one state`, async () => {
    const gh = fakeGh({ 'needs-owner': failure })
    const worker = await mountWith(gh.run, ['example-org/lantern', 'example-org/harbor'])
    const snapshot = await worker.request('cedarloom.refresh')
    assert.deepEqual([snapshot.status, snapshot.inbox, snapshot.runs], [failure, [], []])
    // The refresh stops at the first repository.
    assert.equal(gh.seen.some((args) => args.some((a) => a.includes('example-org/harbor'))), false)
    assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '-', tone: 'neutral', tooltip: TOOLTIP[failure] })
    await worker.deactivate()
  })
}

void test('a failed call is reported with its repository and code, the rest still shows', async () => {
  const worker = await mountWith(fakeGh({ pr: 'timeout', repo: 'not_found' }).run, ['example-org/lantern'])
  const snapshot = await worker.request('cedarloom.refresh')
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(snapshot.failures, [
    { repo: 'example-org/lantern', part: 'pulls', code: 'timeout' },
    { repo: 'example-org/lantern', part: 'branch', code: 'not_found' }
  ])
  assert.deepEqual(snapshot.runs[0], { repo: 'example-org/lantern', branch: null, pulls: [], ready: 2 })
  assert.equal(snapshot.inbox.length, 2)
  // The inbox read itself succeeded, so its count is complete.
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '2', tone: 'warning', tooltip: 'CedarLoom: open questions for you' })
  await worker.deactivate()
})

void test('a failed or capped inbox read marks the count as possibly short', async () => {
  const failedInbox = await mountWith(fakeGh({ 'needs-owner': 'timeout' }).run, ['example-org/lantern'])
  assert.deepEqual((await failedInbox.request('cedarloom.refresh')).failures, [{ repo: 'example-org/lantern', part: 'inbox', code: 'timeout' }])
  assert.deepEqual(lastStatusBar(failedInbox), {
    id: 'inbox',
    text: '0?',
    tone: 'warning',
    tooltip: 'CedarLoom: some reads failed, the count may be short'
  })
  assert.equal(await failedInbox.command('cedarloom.showInbox'), '0? open questions. The CedarLoom panel in the right sidebar shows them.')
  await failedInbox.deactivate()
  const full = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: 'Q', createdAt: '2026-05-30T12:00:00Z' })))
  const capped = await mountWith(fakeGh({}, { 'needs-owner': full }).run, ['example-org/lantern'])
  assert.deepEqual((await capped.request('cedarloom.refresh')).failures, [{ repo: 'example-org/lantern', part: 'inbox', code: 'capped' }])
  assert.deepEqual(lastStatusBar(capped), {
    id: 'inbox',
    text: '100?',
    tone: 'warning',
    tooltip: 'CedarLoom: some reads failed, the count may be short'
  })
  await capped.deactivate()
})

void test('the status bar command names an unknown state instead of a zero count', async () => {
  const worker = await mountWith(fakeGh({ 'needs-owner': 'signed-out' }).run, ['example-org/lantern'])
  await worker.request('cedarloom.refresh')
  assert.equal(await worker.command('cedarloom.showInbox'), 'CedarLoom: the GitHub CLI is signed out')
  await worker.deactivate()
})

void test('the status bar command selects the Inbox tab', async () => {
  const worker = await mountWith(fakeGh().run, ['example-org/lantern'])
  await worker.command('cedarloom.showInbox')
  assert.equal(worker.host.data().storage['tab'], 'inbox')
  await worker.deactivate()
})

/** claude answers `--version` with `version` and every other call with its arguments. */
function fakeClaude(version: string): { claude: DoctorRunner; seen: string[][] } {
  const seen: string[][] = []
  const claude: DoctorRunner = async (command, args) => {
    seen.push([command, ...args])
    return { failure: null, exitStatus: 0, output: args[0] === '--version' ? version : args.join(' ') }
  }
  return { claude, seen }
}

const SKILL_DOCTOR = ['-p', '/skill-doctor', '--no-session-persistence', '--permission-mode', 'plan', '--settings', '{"disableAllHooks":true}']
const RAN = { failure: null, exitStatus: 0, output: SKILL_DOCTOR.join(' ') }

const SKILL_DOCTOR_CASES = [
  ['2.1.251 (Claude Code)', { failure: 'too_old', exitStatus: null, output: '2.1.251 (Claude Code)' }, [['claude', '--version']]],
  ['2.1.252 (Claude Code)', RAN, [['claude', '--version'], ['claude', ...SKILL_DOCTOR]]],
  ['2.2.0 (Claude Code)', RAN, [['claude', '--version'], ['claude', ...SKILL_DOCTOR]]],
  ['1.9.999 (Claude Code)', { failure: 'too_old', exitStatus: null, output: '1.9.999 (Claude Code)' }, [['claude', '--version']]],
  ['Claude Code 3.0.0', { failure: 'failed', exitStatus: 0, output: 'Claude Code 3.0.0' }, [['claude', '--version']]]
] as const

for (const [version, result, calls] of SKILL_DOCTOR_CASES) {
  void test(`the skill doctor runs only after the version check (${version})`, async () => {
    const fake = fakeClaude(version)
    const worker = await mountWith(fakeGh().run, [], 'runs', { doctor: fake.claude })
    assert.deepEqual(await worker.request('cedarloom.doctor', 'skills'), result)
    assert.deepEqual(fake.seen, calls)
    await worker.deactivate()
  })
}

void test('the Claude Code doctor runs claude doctor; an unknown doctor runs nothing', async () => {
  const fake = fakeClaude('2.1.300 (Claude Code)')
  const worker = await mountWith(fakeGh().run, [], 'runs', { doctor: fake.claude })
  assert.deepEqual(await worker.request('cedarloom.doctor', 'claude'), { failure: null, exitStatus: 0, output: 'doctor' })
  await assert.rejects(worker.request('cedarloom.doctor', JSON.parse('"doctor --fix"')), (error) => error instanceof Error && 'code' in error && error.code === 'invalid_params')
  assert.deepEqual(fake.seen, [['claude', 'doctor']])
  await worker.deactivate()
})

void test('the CedarLoom doctor runs cedarloom doctor', async () => {
  const fake = fakeClaude('2.1.300 (Claude Code)')
  const worker = await mountWith(fakeGh().run, [], 'runs', { doctor: fake.claude })
  assert.deepEqual(await worker.request('cedarloom.doctor', 'cedarloom'), { failure: null, exitStatus: 0, output: 'doctor' })
  assert.deepEqual(fake.seen, [['cedarloom', 'doctor']])
  await worker.deactivate()
})

void test('a second doctor request during a run is refused', async () => {
  // The first run waits until the test ends it; any later one would answer at once.
  const pending: (() => void)[] = []
  const claude: DoctorRunner = (_command, args) => {
    const result = { failure: null, exitStatus: 0, output: args.join(' ') }
    if (pending.length > 0) return Promise.resolve(result)
    return new Promise((resolve) => {
      pending.push(() => resolve(result))
    })
  }
  const worker = await mountWith(fakeGh().run, [], 'runs', { doctor: claude })
  const first = worker.request('cedarloom.doctor', 'claude')
  await assert.rejects(worker.request('cedarloom.doctor', 'claude'), (error) => error instanceof Error && 'code' in error && error.code === 'conflict')
  pending.forEach((finish) => finish())
  assert.deepEqual(await first, { failure: null, exitStatus: 0, output: 'doctor' })
  await worker.deactivate()
})

// Recorded from `cedarloom overview --json` and `cedarloom queue --json` (CLI 0.25.0), names,
// numbers, titles and ids replaced with invented ones.
const OVERVIEW = `{
  "since": "2026-06-01T11:59:00Z",
  "health": { "running": true, "pid": 4120, "polled": "2026-06-01T11:58:10.000Z", "ended": null, "sessionProvider": "plain", "maxWorkers": "auto", "log": "watcher.log" },
  "inProgress": [
    { "kind": "coordinator", "repo": "example-org/lantern", "numbers": [12, 15], "titles": ["Cache parsed manifests", "Add a dark theme"], "sessionProvider": "plain", "started": "2026-06-01T11:00:00.000Z", "status": "running", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000001" },
    { "kind": "follow-up", "repo": "example-org/harbor", "numbers": [40], "titles": [""], "sessionProvider": "terminal", "started": "2026-06-01T11:30:00.000Z", "status": "running", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000002" }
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

// Recorded from `cedarloom tasks --json` (CLI 0.28.0), oldest start first, names, numbers and
// account ids replaced with invented ones: a merged task, a failed one without a pull request,
// a merged pull request without an issue, and an unfinished one.
const TASKS = `[
  { "repo": "example-org/lantern", "issue": 12, "pr": 44, "outcome": "merged", "start": "2026-05-30T10:00:00.000Z", "end": "2026-05-30T11:30:00.000Z",
    "phases": { "queued": null, "claimed": null, "build": { "start": "2026-05-30T10:00:00.000Z", "end": "2026-05-30T10:40:00.000Z" }, "push": { "start": "2026-05-30T10:40:00.000Z", "end": "2026-05-30T10:40:00.000Z" }, "ci": [{ "start": "2026-05-30T10:40:10.000Z", "end": "2026-05-30T11:29:50.000Z", "result": "green" }], "review": [], "fix": [], "owner": [], "merge": { "start": "2026-05-30T11:29:50.000Z", "end": "2026-05-30T11:30:00.000Z" } },
    "counts": { "ciRed": 0, "ciGreen": 1, "findings": { "blocking": 0, "important": 0, "minor": 0 }, "followUps": 0, "conflicts": 0, "questions": 0 },
    "jobs": [{ "kind": "build", "start": "2026-05-30T10:00:00.000Z", "end": "2026-05-30T10:40:00.000Z", "outcome": null, "sessionProvider": "plain", "host": null, "tokens": null }],
    "score": 100, "shares": { "time": { "build": 0.444, "ci": 0.556 }, "tokens": null } },
  { "repo": "example-org/compass", "issue": 3, "pr": null, "outcome": "failed", "start": "2026-05-31T08:00:00.000Z", "end": "2026-05-31T09:00:00.000Z",
    "phases": { "queued": { "start": "2026-05-31T08:00:00.000Z", "end": "2026-05-31T08:50:00.000Z" }, "claimed": { "start": "2026-05-31T08:50:00.000Z", "end": "2026-05-31T09:00:00.000Z" }, "build": { "start": "2026-05-31T08:50:00.000Z", "end": "2026-05-31T09:00:00.000Z" }, "push": null, "ci": [], "review": [], "fix": [], "owner": [], "merge": null },
    "counts": { "ciRed": 0, "ciGreen": 0, "findings": { "blocking": 0, "important": 0, "minor": 0 }, "followUps": 0, "conflicts": 0, "questions": 0 },
    "jobs": [{ "kind": "build", "start": "2026-05-31T08:50:00.000Z", "end": "2026-05-31T09:00:00.000Z", "outcome": "failed", "sessionProvider": "plain", "host": null, "tokens": [{ "host": "claude", "model": "claude-opus-5-5", "account": "0a1b2c3d4e5f", "input_tokens": 40, "output_tokens": 8000, "cache_creation_input_tokens": 70000, "cache_read_input_tokens": 1000000 }] }],
    "score": 41, "shares": { "time": { "queued": 0.833, "build": 0.167 }, "tokens": { "build": 1 } } },
  { "repo": "example-org/harbor", "issue": null, "pr": 40, "outcome": "merged", "start": "2026-05-31T10:00:00.000Z", "end": "2026-06-01T12:00:00.000Z",
    "phases": { "queued": null, "claimed": null, "build": null, "push": null, "ci": [{ "start": "2026-05-31T10:00:00.000Z", "end": "2026-05-31T10:20:00.000Z", "result": "red" }], "review": [], "fix": [{ "start": "2026-05-31T10:20:00.000Z", "end": "2026-05-31T11:00:00.000Z", "kind": "follow-up" }], "owner": [], "merge": { "start": "2026-06-01T11:59:00.000Z", "end": "2026-06-01T12:00:00.000Z" } },
    "counts": { "ciRed": 1, "ciGreen": 1, "findings": { "blocking": 0, "important": 1, "minor": 2 }, "followUps": 1, "conflicts": 0, "questions": 0 },
    "jobs": [{ "kind": "follow-up", "start": "2026-05-31T10:20:00.000Z", "end": "2026-05-31T11:00:00.000Z", "outcome": null, "sessionProvider": "terminal", "host": null, "tokens": null }],
    "score": 67, "shares": { "time": { "ci": 0.5, "fix": 0.5 }, "tokens": null } },
  { "repo": "example-org/lantern", "issue": 21, "pr": null, "outcome": null, "start": "2026-06-01T09:00:00.000Z", "end": null,
    "phases": { "queued": { "start": "2026-06-01T09:00:00.000Z", "end": null }, "claimed": null, "build": null, "push": null, "ci": [], "review": [], "fix": [], "owner": [], "merge": null },
    "counts": { "ciRed": 0, "ciGreen": 0, "findings": { "blocking": 0, "important": 0, "minor": 0 }, "followUps": 0, "conflicts": 0, "questions": 0 },
    "jobs": [], "score": null, "shares": { "time": { "queued": 1 }, "tokens": null } }
]`

function fakeCedarloom(answers: Record<string, DoctorResult>): { cedarloom: CedarloomRunner; seen: string[][] } {
  const seen: string[][] = []
  const cedarloom: CedarloomRunner = async (args) => {
    seen.push([...args])
    return answers[args[0] ?? ''] ?? { failure: 'failed', exitStatus: 2, output: '' }
  }
  return { cedarloom, seen }
}

void test('the Work read runs the overview, the queue and the tasks and passes on their rows', async () => {
  const fake = fakeCedarloom({ overview: ok(OVERVIEW), queue: ok(QUEUE), tasks: ok(TASKS) })
  const worker = await mountWith(fakeGh().run, [], 'work', { cedarloom: fake.cedarloom })
  assert.deepEqual(await worker.request('cedarloom.work'), {
    failure: null,
    watcherRunning: true,
    jobs: [
      { kind: 'coordinator', repo: 'example-org/lantern', numbers: [12, 15], titles: ['Cache parsed manifests', 'Add a dark theme'], sessionProvider: 'plain', started: Date.parse('2026-06-01T11:00:00Z') },
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [40], titles: [''], sessionProvider: 'terminal', started: Date.parse('2026-06-01T11:30:00Z') }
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
    ]
  })
  assert.deepEqual(fake.seen, [['overview', '--json', '--since', '1m'], ['queue', '--json'], ['tasks', '--json', '--since', '30d']])
  await worker.deactivate()
})

void test('an overview that warned (exit status 1) still gives its rows', async () => {
  const warned = { failure: 'failed', exitStatus: 1, output: OVERVIEW } as const
  const worker = await mountWith(fakeGh().run, [], 'work', { cedarloom: fakeCedarloom({ overview: warned, queue: ok(QUEUE) }).cedarloom })
  const work = await worker.request('cedarloom.work')
  assert.deepEqual([work.failure, work.jobs.length, work.held.length, work.starts.length], [null, 2, 2, 2])
  await worker.deactivate()
})

const endedOn = (day: number) => ({ repo: 'example-org/lantern', issue: day, pr: null, outcome: 'failed', start: '2026-05-01T00:00:00.000Z', end: `2026-05-${String(day).padStart(2, '0')}T00:00:00.000Z`, score: 50 })

void test('the finished tasks are the newest ten', async () => {
  const tasks = ok(JSON.stringify([3, 1, 12, 7, 5, 9, 2, 11, 4, 8, 6, 10].map(endedOn)))
  const worker = await mountWith(fakeGh().run, [], 'work', { cedarloom: fakeCedarloom({ overview: ok(OVERVIEW), queue: ok(QUEUE), tasks }).cedarloom })
  const { finished } = await worker.request('cedarloom.work')
  assert.deepEqual(Array.isArray(finished) ? finished.map((t) => t.issue) : finished, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
  await worker.deactivate()
})

const TASKS_FAILURES = [
  ['a CLI without the tasks command (exit status 2)', { failure: 'failed', exitStatus: 2, output: '' }, { command: 'tasks', code: 'too_old', exitStatus: 2 }],
  ['a finished task without its score', ok('[{"repo": "example-org/lantern", "issue": 1, "pr": 2, "outcome": "merged", "start": "2026-05-30T10:00:00Z", "end": "2026-05-30T11:00:00Z"}]'), { command: 'tasks', code: 'bad_output', exitStatus: 0 }],
  ['tasks that timed out', { failure: 'timeout', exitStatus: null, output: '' }, { command: 'tasks', code: 'timeout', exitStatus: null }]
] as const

for (const [name, tasks, finished] of TASKS_FAILURES) {
  void test(`the rest of the Work read holds when the tasks read fails: ${name}`, async () => {
    const worker = await mountWith(fakeGh().run, [], 'work', { cedarloom: fakeCedarloom({ overview: ok(OVERVIEW), queue: ok(QUEUE), tasks }).cedarloom })
    const work = await worker.request('cedarloom.work')
    assert.deepEqual([work.failure, work.jobs.length, work.held.length, work.starts.length, work.finished], [null, 2, 2, 2, finished])
    await worker.deactivate()
  })
}

const EMPTY_WORK = { watcherRunning: false, jobs: [], held: [], starts: [], unreached: [], finished: [] }

const missing = { failure: 'cedarloom-missing', exitStatus: null, output: '' } as const

const WORK_FAILURES = [
  ['cedarloom missing', { overview: missing, queue: missing }, { command: 'overview', code: 'cedarloom-missing', exitStatus: null }],
  ['a start without its fields', { overview: ok(OVERVIEW), queue: ok('{"starts": [{"repo": "example-org/compass"}], "unreached": []}') }, { command: 'queue', code: 'bad_output', exitStatus: 0 }],
  ['an overview that is not JSON', { overview: ok('note: not JSON'), queue: ok(QUEUE) }, { command: 'overview', code: 'bad_output', exitStatus: 0 }],
  ['a queue that failed with no JSON', { overview: ok(OVERVIEW), queue: { failure: 'failed', exitStatus: 1, output: '' } }, { command: 'queue', code: 'failed', exitStatus: 1 }]
] as const

for (const [name, answers, failure] of WORK_FAILURES) {
  void test(`a Work read fails without rows: ${name}`, async () => {
    const worker = await mountWith(fakeGh().run, [], 'work', { cedarloom: fakeCedarloom(answers).cedarloom })
    assert.deepEqual(await worker.request('cedarloom.work'), { failure, ...EMPTY_WORK })
    await worker.deactivate()
  })
}
