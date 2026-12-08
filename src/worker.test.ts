// The worker over a fake gh: what each state gives the panels and the status bar item.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { DoctorRunner } from './claude-doctor'
import type { GhFailure, GhResult, GhRunner } from './gh-runner'
import { isAllowed } from './gh-shapes'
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

async function mountWith(gh: GhRunner, repositories: string, tab = 'runs', claude = noClaude) {
  const host = mockHost({ settings: { repositories }, storage: { tab } })
  const main = { default: (orca: OrcaWorkerApi) => start(orca, { run: gh, doctor: claude, now: () => NOW, every: () => () => undefined }) }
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
  const worker = await mountWith(fakeGh().run, 'example-org/lantern')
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

void test('without repositories it runs no gh at all', async () => {
  const gh = fakeGh()
  const worker = await mountWith(gh.run, '  \n')
  assert.equal((await worker.request('cedarloom.refresh')).status, 'no-repos')
  assert.deepEqual(gh.seen, [])
  assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '-', tone: 'neutral', tooltip: 'CedarLoom: no repositories watched yet' })
  await worker.deactivate()
})

for (const failure of ['gh-missing', 'signed-out', 'rate-limited'] as const) {
  void test(`${failure} stops the refresh with one state`, async () => {
    const gh = fakeGh({ 'needs-owner': failure })
    const worker = await mountWith(gh.run, 'example-org/lantern example-org/harbor')
    const snapshot = await worker.request('cedarloom.refresh')
    assert.deepEqual([snapshot.status, snapshot.inbox, snapshot.runs], [failure, [], []])
    // The refresh stops at the first repository.
    assert.equal(gh.seen.some((args) => args.some((a) => a.includes('example-org/harbor'))), false)
    assert.deepEqual(lastStatusBar(worker), { id: 'inbox', text: '-', tone: 'neutral', tooltip: TOOLTIP[failure] })
    await worker.deactivate()
  })
}

void test('a failed call is reported with its repository and code, the rest still shows', async () => {
  const worker = await mountWith(fakeGh({ pr: 'timeout', repo: 'not_found' }).run, 'example-org/lantern')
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
  const failedInbox = await mountWith(fakeGh({ 'needs-owner': 'timeout' }).run, 'example-org/lantern')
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
  const capped = await mountWith(fakeGh({}, { 'needs-owner': full }).run, 'example-org/lantern')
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
  const worker = await mountWith(fakeGh({ 'needs-owner': 'signed-out' }).run, 'example-org/lantern')
  await worker.request('cedarloom.refresh')
  assert.equal(await worker.command('cedarloom.showInbox'), 'CedarLoom: the GitHub CLI is signed out')
  await worker.deactivate()
})

void test('the status bar command selects the Inbox tab', async () => {
  const worker = await mountWith(fakeGh().run, 'example-org/lantern')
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
    const worker = await mountWith(fakeGh().run, '', 'runs', fake.claude)
    assert.deepEqual(await worker.request('cedarloom.doctor', 'skills'), result)
    assert.deepEqual(fake.seen, calls)
    await worker.deactivate()
  })
}

void test('the Claude Code doctor runs claude doctor; an unknown doctor runs nothing', async () => {
  const fake = fakeClaude('2.1.300 (Claude Code)')
  const worker = await mountWith(fakeGh().run, '', 'runs', fake.claude)
  assert.deepEqual(await worker.request('cedarloom.doctor', 'claude'), { failure: null, exitStatus: 0, output: 'doctor' })
  await assert.rejects(worker.request('cedarloom.doctor', JSON.parse('"doctor --fix"')), (error) => error instanceof Error && 'code' in error && error.code === 'invalid_params')
  assert.deepEqual(fake.seen, [['claude', 'doctor']])
  await worker.deactivate()
})

void test('the CedarLoom doctor runs cedarloom doctor', async () => {
  const fake = fakeClaude('2.1.300 (Claude Code)')
  const worker = await mountWith(fakeGh().run, '', 'runs', fake.claude)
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
  const worker = await mountWith(fakeGh().run, '', 'runs', claude)
  const first = worker.request('cedarloom.doctor', 'claude')
  await assert.rejects(worker.request('cedarloom.doctor', 'claude'), (error) => error instanceof Error && 'code' in error && error.code === 'conflict')
  pending.forEach((finish) => finish())
  assert.deepEqual(await first, { failure: null, exitStatus: 0, output: 'doctor' })
  await worker.deactivate()
})
