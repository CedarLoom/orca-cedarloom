// The panel over a stand-in worker: Inbox items, untrusted text, links, Work tab and Refresh state.
import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { Snapshot, Work } from './protocol'
import { emptyOkSnapshot, fixtureSnapshot, fixtureWork, missingCedarloom, missingSnapshot } from './sample-data'

const NOW = Date.parse('2026-06-01T12:00:00Z')

function state(extra: Partial<Snapshot> = {}): Snapshot {
  return { ...emptyOkSnapshot(NOW), ...extra }
}

function mountWith(snapshot: Snapshot, tab = 'inbox') {
  const host = mockHost({
    requests: { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot },
    storage: { tab }
  })
  return mount(panel, { host })
}

const HOSTILE = '<img src=x onerror="alert(1)"> **bold** [click](https://example.invalid) `rm -rf ~`'

void test('untrusted inbox text renders as plain text and links open checked github.com URLs', async () => {
  const snapshot = state({
    todo: [
      { kind: 'needs-owner', target: 'example-org/lantern#42', reason: HOSTILE, command: null },
      { kind: 'owner-issue', target: 'example-org/compass#9', reason: HOSTILE, command: null },
      { kind: 'gh-login', target: '', reason: 'gh: not logged in', command: ['gh', 'auth', 'login'] }
    ],
    jobs: [
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [12], titles: [HOSTILE], sessionProvider: 'orca', status: 'needs-you', started: NOW, workspaceId: null },
      { kind: 'worker', repo: 'example-org/compass', numbers: [5], titles: ['Still running'], sessionProvider: 'plain', status: 'running', started: NOW, workspaceId: null }
    ]
  })
  const view = await mountWith(snapshot)
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.equal(view.find({ type: 'ListItem', label: 'Still running' }), null)
  assert.deepEqual([view.findAll({ type: 'Markdown' }).length, view.findAll({ type: 'Link' }).length], [0, 0])
  // Press the needs-you job, the needs-owner pull request, and the owner-issue step.
  const [jobItem, prItem, issueItem] = view.findAll({ type: 'ListItem', label: HOSTILE })
  assert.ok(jobItem && prItem && issueItem)
  await view.press(jobItem)
  await view.press(prItem)
  await view.press(issueItem)
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [
    { url: 'https://github.com/example-org/harbor/issues/12' },
    { url: 'https://github.com/example-org/lantern/pull/42' },
    { url: 'https://github.com/example-org/compass/issues/9' }
  ])
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

void test('empty inbox shows EmptyState and keeps only the Inbox and Work tabs', async () => {
  const view = await mountWith(state())
  assert.notEqual(view.find({ type: 'EmptyState' }), null)
  assert.deepEqual(view.findAll({ type: 'Tab' }).map((t) => t.props['value']), ['inbox', 'work'])
  await view.unmount()
})

void test('a partial empty inbox warns without showing the all-clear EmptyState', async () => {
  const view = await mountWith(state({ todo: [], todoPartial: true, jobs: [] }))
  assert.deepEqual(view.findAll({ type: 'Callout' }).map((c) => c.props['tone']), ['warning'])
  assert.equal(view.find({ type: 'EmptyState' }), null)
  await view.unmount()
})

void test('a legacy stored tab falls back to the Inbox tab', async () => {
  const view = await mountWith(fixtureSnapshot(NOW), 'runs')
  assert.equal(view.valueOf({ type: 'Tabs' }), 'inbox')
  await view.unmount()
})

void test('a failed refresh shows its error code, never a stack, and keeps the last inbox', async () => {
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': fixtureSnapshot(NOW),
      'cedarloom.refresh': () => {
        throw hostError('timeout', 'Error: at worker.ts:12:3')
      }
    }
  })
  const view = await mount(panel, { host })
  const callout = view.find({ type: 'Callout' })
  assert.equal(callout?.props['tone'], 'danger')
  assert.match(callout?.text ?? '', /timeout/)
  assert.equal(/worker\.ts/.test(callout?.text ?? ''), false)
  assert.equal(view.findAll({ type: 'ListItem' }).length, 5)
  await view.unmount()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let markStarted!: () => void
  const started = new Promise<void>((r) => {
    markStarted = r
  })
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve, started, markStarted }
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r))

void test('during Refresh the last Inbox and Work data stay shown, with the spinner in the header only', async () => {
  const initialSnapshot = fixtureSnapshot(NOW)
  const initialWork = fixtureWork(NOW)
  let nextRefresh = deferred<Snapshot>()
  let nextWork = deferred<Work>()
  let refreshCalls = 0
  let workCalls = 0
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': initialSnapshot,
      'cedarloom.refresh': () => {
        refreshCalls += 1
        if (refreshCalls === 1) return initialSnapshot
        nextRefresh.markStarted()
        return nextRefresh.promise
      },
      'cedarloom.work': () => {
        workCalls += 1
        if (workCalls === 1) return initialWork
        nextWork.markStarted()
        return nextWork.promise
      }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })

  // Refresh while on Inbox: last Inbox items stay shown, single spinner in header.
  const inboxRefresh = view.press({ type: 'IconButton', label: 'Refresh' })
  await nextRefresh.started
  await flush()
  assert.equal(view.findAll({ type: 'Spinner' }).length, 1)
  assert.equal(view.find({ type: 'IconButton', label: 'Refresh' })?.disabled, true)
  assert.equal(view.findAll({ type: 'ListItem' }).length, 5)
  nextRefresh.resolve(initialSnapshot)
  await inboxRefresh
  assert.equal(view.findAll({ type: 'Spinner' }).length, 0)

  // Switch to Work tab, then press Refresh: last Work data stays shown, single spinner in header only.
  await view.select({ type: 'Tabs' }, 'work')
  nextRefresh = deferred<Snapshot>()
  nextWork = deferred<Work>()
  const workRefresh = view.press({ type: 'IconButton', label: 'Refresh' })
  await Promise.all([nextRefresh.started, nextWork.started])
  await flush()
  assert.equal(view.findAll({ type: 'Spinner' }).length, 1)
  assert.equal(view.find({ type: 'IconButton', label: 'Refresh' })?.disabled, true)
  assert.notEqual(view.find({ type: 'ListItem', label: 'Move the tests to Vitest' }), null)
  nextRefresh.resolve(initialSnapshot)
  nextWork.resolve(initialWork)
  await workRefresh
  assert.equal(view.findAll({ type: 'Spinner' }).length, 0)
  await view.unmount()
})

void test('opening the Work tab reads the watcher; a start opens its issue on github.com', async () => {
  const work = fixtureWork(NOW)
  const [first] = work.starts
  assert.ok(first)
  const hostile = { ...work, starts: [{ ...first, title: HOSTILE }] }
  const host = mockHost({ requests: { 'cedarloom.snapshot': state(), 'cedarloom.refresh': state(), 'cedarloom.work': hostile } })
  const view = await mount(panel, { host })
  assert.equal(view.find({ type: 'ListItem', label: HOSTILE }), null)
  await view.select({ type: 'Tabs' }, 'work')
  await view.press({ type: 'ListItem', label: HOSTILE })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/compass/issues/3' }])
  assert.equal(view.findAll({ type: 'Markdown' }).length, 0)
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

void test('cedarloom missing: both Inbox and Work tabs say how to install it once', async () => {
  const requests = { 'cedarloom.snapshot': missingSnapshot(), 'cedarloom.refresh': missingSnapshot(), 'cedarloom.work': missingCedarloom() }
  const showsHint = async (tab: string): Promise<void> => {
    const view = await mount(panel, { host: mockHost({ requests, storage: { tab } }) })
    assert.equal(view.valueOf({ type: 'Tabs' }), tab)
    assert.deepEqual(view.findAll({ type: 'Callout' }).map((c) => c.props['tone']), ['warning'], tab)
    assert.deepEqual([view.find({ type: 'EmptyState' }), view.find({ type: 'ListItem' })], [null, null], tab)
    await view.unmount()
  }
  await showsHint('inbox')
  await showsHint('work')
})

void test('a finished task opens its pull request, or its issue without one', async () => {
  const host = mockHost({ requests: { 'cedarloom.snapshot': state(), 'cedarloom.refresh': state(), 'cedarloom.work': fixtureWork(NOW) }, storage: { tab: 'work' } })
  const view = await mount(panel, { host })
  await view.press({ type: 'ListItem', label: 'example-org/lantern issue #40, pull request #43' })
  await view.press({ type: 'ListItem', label: 'example-org/compass issue #2' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/lantern/pull/43' }, { url: 'https://github.com/example-org/compass/issues/2' }])
  await view.unmount()
})

void test('a matched job row focuses its Orca terminal, falls back to GitHub when focus fails, and unmatched rows open GitHub', async () => {
  const focusedWorkspaces: string[] = []
  let focusResult = true
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': fixtureSnapshot(NOW),
      'cedarloom.refresh': fixtureSnapshot(NOW),
      'cedarloom.work': fixtureWork(NOW),
      'cedarloom.focusTerminal': ({ workspaceId }) => {
        focusedWorkspaces.push(workspaceId)
        return { focused: focusResult }
      }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })

  // Matched needs-you job in Inbox focuses its Orca terminal instead of opening GitHub.
  await view.press({ type: 'ListItem', label: 'Fix the flaky upload test' })
  assert.deepEqual(focusedWorkspaces, ['ws-harbor'])
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [])

  // When focusing fails (e.g. terminal closed), pressing falls back to GitHub.
  focusResult = false
  await view.press({ type: 'ListItem', label: 'Fix the flaky upload test' })
  assert.deepEqual(focusedWorkspaces, ['ws-harbor', 'ws-harbor'])
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/harbor/issues/12' }])

  // In Work tab, matched job focuses its terminal and unmatched plain job opens GitHub directly.
  focusResult = true
  await view.select({ type: 'Tabs' }, 'work')
  await view.press({ type: 'ListItem', label: 'Fix the flaky upload test' })
  await view.press({ type: 'ListItem', label: 'Cache parsed manifests; Split the settings page' })
  assert.deepEqual(focusedWorkspaces, ['ws-harbor', 'ws-harbor', 'ws-harbor'])
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [
    { url: 'https://github.com/example-org/harbor/issues/12' },
    { url: 'https://github.com/example-org/lantern/issues/44' }
  ])
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

void test('a superseded focus request returning focused: false does not open GitHub', async () => {
  const first = deferred<{ focused: boolean }>()
  const second = deferred<{ focused: boolean }>()
  let calls = 0
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': fixtureSnapshot(NOW),
      'cedarloom.refresh': fixtureSnapshot(NOW),
      'cedarloom.focusTerminal': () => {
        calls += 1
        if (calls === 1) {
          first.markStarted()
          return first.promise
        }
        second.markStarted()
        return second.promise
      }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })
  const firstPress = view.press({ type: 'ListItem', label: 'Fix the flaky upload test' })
  await first.started
  const secondPress = view.press({ type: 'ListItem', label: 'Fix the flaky upload test' })
  await second.started
  first.resolve({ focused: false })
  second.resolve({ focused: true })
  await Promise.all([firstPress, secondPress])
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [])
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})
