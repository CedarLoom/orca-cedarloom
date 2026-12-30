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
      { kind: 'needs-human', target: 'example-org/lantern#42', reason: HOSTILE, command: null, page: null },
      { kind: 'owner-issue', target: 'example-org/compass#9', reason: HOSTILE, command: null, page: null },
      { kind: 'login', target: '', reason: 'gh: not logged in', command: null, page: null }
    ],
    jobs: [
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [12], titles: [HOSTILE], sessionProvider: 'orca', status: 'needs-you', started: NOW, workspaceId: null, tokens: null },
      { kind: 'worker', repo: 'example-org/compass', numbers: [5], titles: ['Still running'], sessionProvider: 'plain', status: 'running', started: NOW, workspaceId: null, tokens: null }
    ]
  })
  const view = await mountWith(snapshot)
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.equal(view.find({ type: 'ListItem', label: 'Still running' }), null)
  assert.deepEqual([view.findAll({ type: 'Markdown' }).length, view.findAll({ type: 'Link' }).length], [0, 0])
  // Press the needs-you job, the needs-human pull request, and the owner-issue step.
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

const pageStep = (reason: string, page: string) => ({ kind: 'owner', target: '', reason, command: null, page })

void test('a step page on the checked host opens, and any other page shows as text', async () => {
  const view = await mountWith(state({ todo: [
    pageStep('on the host', 'https://github.com/example-org/lantern/actions/runs/1'),
    pageStep('another host', 'https://ci.example.com/run/1'),
    pageStep('not https', 'http://github.com/example-org/lantern')
  ] }))
  await view.press({ type: 'ListItem', label: 'on the host' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/lantern/actions/runs/1' }])
  assert.deepEqual(['another host', 'not https'].map((label) => view.find({ type: 'ListItem', label })?.props['onPress']), [undefined, undefined])
  assert.deepEqual(view.findAll({ type: 'Text' }).map((t) => t.text).filter((t) => t.startsWith('Page: ')), ['Page: https://github.com/example-org/lantern/actions/runs/1', 'Page: https://ci.example.com/run/1', 'Page: http://github.com/example-org/lantern'])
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

void test('a newer contract warns over the rows, with no answer button and no all-clear', async () => {
  const asked = { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'Choose cache path', command: null, page: null, hiddenQuestion: true as const }
  const view = await mountWith(state({ newerContract: '15.0', todo: [asked] }))
  const [notice, ...others] = view.findAll({ type: 'Callout' })
  assert.deepEqual([notice?.props['tone'], others.length], ['warning', 0])
  assert.match(notice?.text ?? '', /15\.0/)
  assert.deepEqual(view.findAll({ type: 'Button' }).map((b) => b.text), ['Update'])
  await view.press({ type: 'ListItem', label: 'Choose cache path' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/compass/issues/9' }])
  await view.unmount()
  const empty = await mountWith(state({ newerContract: '15.0' }))
  assert.equal(empty.find({ type: 'EmptyState' }), null)
  await empty.unmount()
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

void test('a finished task opens its pull request, or its issue without one, and no issue of an outside tracker', async () => {
  const base = fixtureWork(NOW)
  const outside = { repo: 'example-org/compass', tracker: 'example-org/plans', issue: 8, pr: null, outcome: 'failed', score: null, ended: NOW, toMerge: null, tokens: null }
  const work: Work = { ...base, finished: Array.isArray(base.finished) ? [...base.finished, outside] : base.finished }
  const host = mockHost({ requests: { 'cedarloom.snapshot': state(), 'cedarloom.refresh': state(), 'cedarloom.work': work }, storage: { tab: 'work' } })
  const view = await mount(panel, { host })
  await view.press({ type: 'ListItem', label: 'example-org/lantern issue #40, pull request #43' })
  await view.press({ type: 'ListItem', label: 'example-org/compass issue #2' })
  const row = view.find({ type: 'ListItem', label: 'example-org/compass issue #8' })
  assert.ok(row)
  assert.equal(row.props['onPress'], undefined)
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/lantern/pull/43' }, { url: 'https://github.com/example-org/compass/issues/2' }])
  await view.unmount()
})

void test('work rows follow the provider of their kind, and an alert start never links', async () => {
  const base = fixtureWork(NOW)
  const starts: Work['starts'] = [
    ...base.starts,
    { class: 'red', source: 'red', repo: 'example-org/compass', number: 7, title: 'main red at 1234567', priority: 'high', held: null },
    { class: 'follow-up', source: 'pr', repo: 'example-org/harbor', number: 19, title: 'Review follow-up', priority: 'normal', held: null },
    { class: 'alert', source: 'alert', repo: 'example-org/harbor', number: 5, title: 'dependabot alert', priority: 'high', held: null }
  ]
  const mountWork = (github: Work['github']) =>
    mount(panel, { host: mockHost({ requests: { 'cedarloom.snapshot': state(), 'cedarloom.refresh': state(), 'cedarloom.work': { ...base, starts, github } }, storage: { tab: 'work' } }) })

  // Issues on GitHub, pull requests elsewhere: issue rows open; job, hold, follow-up, alert and PR task stay inert.
  const issuesOnly = await mountWork({ issues: true, pulls: false, host: 'github.com' })
  const unlinked = ['Cache parsed manifests; Split the settings page', 'not picked: it waits for the next batch, behind example-org/lantern#46', 'Review follow-up', 'dependabot alert', 'example-org/lantern issue #40, pull request #43']
  assert.deepEqual(unlinked.map((label) => issuesOnly.find({ type: 'ListItem', label })?.props['onPress']), [undefined, undefined, undefined, undefined, undefined])
  await issuesOnly.press({ type: 'ListItem', label: 'Move the tests to Vitest' })
  await issuesOnly.press({ type: 'ListItem', label: 'main red at 1234567' })
  await issuesOnly.press({ type: 'ListItem', label: 'example-org/lantern#21' })
  await issuesOnly.press({ type: 'ListItem', label: 'example-org/compass issue #2' })
  assert.deepEqual(issuesOnly.host.callsOf('shell.openExternal'), [
    { url: 'https://github.com/example-org/compass/issues/3' },
    { url: 'https://github.com/example-org/compass/issues/7' },
    { url: 'https://github.com/example-org/lantern/issues/21' },
    { url: 'https://github.com/example-org/compass/issues/2' }
  ])
  await issuesOnly.unmount()

  // Pull requests on GitHub, issues elsewhere: follow-up opens its PR; issue rows stay inert.
  const pullsOnly = await mountWork({ issues: false, pulls: true, host: 'github.com' })
  assert.deepEqual(['Move the tests to Vitest', 'main red at 1234567', 'example-org/lantern#21', 'dependabot alert'].map((label) => pullsOnly.find({ type: 'ListItem', label })?.props['onPress']), [undefined, undefined, undefined, undefined])
  await pullsOnly.press({ type: 'ListItem', label: 'Review follow-up' })
  assert.deepEqual(pullsOnly.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/harbor/pull/19' }])
  await pullsOnly.unmount()

  // Both on a GitHub host other than github.com: issues and pull requests open there; an alert start still opens nothing.
  const both = await mountWork({ issues: true, pulls: true, host: 'github.example.com' })
  assert.equal(both.find({ type: 'ListItem', label: 'dependabot alert' })?.props['onPress'], undefined)
  await both.press({ type: 'ListItem', label: 'example-org/lantern#21' })
  await both.press({ type: 'ListItem', label: 'Review follow-up' })
  assert.deepEqual(both.host.callsOf('shell.openExternal'), [
    { url: 'https://github.example.com/example-org/lantern/issues/21' },
    { url: 'https://github.example.com/example-org/harbor/pull/19' }
  ])
  await both.unmount()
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

const TWO_OPTIONED_STEPS = [
  {
    kind: 'owner-issue',
    target: 'example-org/compass#9',
    reason: 'Choose cache directory',
    command: null,
    page: null,
    question: {
      id: 'IC_1',
      options: [
        { letter: 'A' as const, label: 'Use XDG cache', recommended: true },
        { letter: 'B' as const, label: 'Keep project folder', recommended: false }
      ]
    }
  },
  {
    kind: 'owner-issue',
    target: 'example-org/harbor#11',
    reason: 'Other question',
    command: null,
    page: null,
    question: {
      id: 'IC_4',
      options: [
        { letter: 'A' as const, label: 'Yes', recommended: true },
        { letter: 'B' as const, label: 'No', recommended: false }
      ]
    }
  }
]

void test('an Inbox question with lettered options asks to confirm before answering and keeps success feedback after row removal', async () => {
  const answered: { target: string; letter: string; questionId: string }[] = []
  const answerCall = deferred<{ ok: true; target: string; letter: 'B'; summary: string }>()
  const snapshot = state({ todo: TWO_OPTIONED_STEPS })
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': snapshot,
      'cedarloom.refresh': snapshot,
      'cedarloom.answer': (input) => {
        answered.push(input)
        answerCall.markStarted()
        return answerCall.promise
      }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })
  const firstRow = view.find({ type: 'ListItem', label: 'Choose cache directory' })
  assert.notEqual(firstRow, null)
  assert.equal(firstRow?.props['onPress'], undefined)
  await view.press({ type: 'Button', text: 'B: Keep project folder' })
  assert.deepEqual(answered, [])
  await view.press({ type: 'Button', text: 'Cancel' })
  assert.equal(view.find({ type: 'Button', text: 'Confirm' }), null)
  await view.press({ type: 'Button', text: 'B: Keep project folder' })
  const submitting = view.press({ type: 'Button', text: 'Confirm' })
  await answerCall.started
  await flush()
  assert.equal(view.find({ type: 'Spinner', label: 'Posting answer' })?.type, 'Spinner')
  assert.equal(view.find({ type: 'Button', text: 'A: Yes (Recommended)' })?.disabled, true)
  answerCall.resolve({ ok: true, target: 'example-org/compass#9', letter: 'B', summary: 'example-org/compass#9: answered B (Keep project folder)' })
  await submitting
  await view.post('cedarloom.updated', state({ todo: TWO_OPTIONED_STEPS.slice(1) }))
  assert.deepEqual(answered, [{ target: 'example-org/compass#9', letter: 'B', questionId: 'IC_1' }])
  assert.equal(view.find({ type: 'Callout' })?.props['tone'], 'success')
  assert.equal(view.find({ type: 'ListItem', label: 'Choose cache directory' }), null)
  await view.press({ type: 'IconButton', label: 'Open on GitHub' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/harbor/issues/11' }])
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

const UPDATED_QUESTION_STEP = {
  kind: 'owner-issue',
  target: 'example-org/compass#9',
  reason: 'Reset database?',
  command: null,
  page: null,
  question: {
    id: 'IC_2',
    options: [
      { letter: 'A' as const, label: 'Delete staging DB', recommended: false },
      { letter: 'B' as const, label: 'Keep DB', recommended: true }
    ]
  }
}

void test('a refreshed question clears a stale pending confirmation so the owner cannot confirm outdated option text', async () => {
  const answered: unknown[] = []
  const initial = state({ todo: TWO_OPTIONED_STEPS.slice(0, 1) })
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': initial,
      'cedarloom.refresh': initial,
      'cedarloom.answer': (input) => {
        answered.push(input)
        return { ok: true, target: input.target, letter: input.letter, summary: 'ok' }
      }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: 'A: Use XDG cache (Recommended)' })
  assert.notEqual(view.find({ type: 'Button', text: 'Confirm' }), null)
  await view.post('cedarloom.updated', state({ todo: [UPDATED_QUESTION_STEP] }))
  await flush()
  assert.equal(view.find({ type: 'Button', text: 'Confirm' }), null)
  // Also clears when only the question text changes while the id and option labels match.
  const sameIdStep = { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'Retry the job?', command: null, page: null, question: { id: 'IC_5', options: [{ letter: 'A' as const, label: 'Yes', recommended: true }, { letter: 'B' as const, label: 'No', recommended: false }] } }
  await view.post('cedarloom.updated', state({ todo: [sameIdStep] }))
  await view.press({ type: 'Button', text: 'A: Yes (Recommended)' })
  assert.notEqual(view.find({ type: 'Button', text: 'Confirm' }), null)
  await view.post('cedarloom.updated', state({ todo: [{ ...sameIdStep, reason: 'Delete staging DB?' }] }))
  assert.equal(view.find({ type: 'Button', text: 'Confirm' }), null)
  assert.deepEqual(answered, [])
  await view.unmount()
})

const HOSTILE_LABEL = '**bold** [click](https://example.invalid) `rm -rf ~`'
const HOSTILE_STEP = {
  kind: 'needs-human',
  target: 'example-org/lantern#42',
  reason: HOSTILE,
  command: null,
  page: null,
  question: {
    id: 'IC_3',
    options: [
      { letter: 'A' as const, label: HOSTILE_LABEL, recommended: false },
      { letter: 'B' as const, label: 'Skip', recommended: true }
    ]
  }
}

void test('a refused or host-failed answer shows plain text without Markdown and unmount ignores stale settlement', async () => {
  const firstCall = deferred<{ ok: false; target: string; letter: 'A'; code: 'refused'; exitStatus: 1; message: string }>()
  let callCount = 0
  const snapshot = state({ todo: [HOSTILE_STEP] })
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': snapshot,
      'cedarloom.refresh': snapshot,
      'cedarloom.answer': () => {
        callCount += 1
        if (callCount === 1) {
          firstCall.markStarted()
          return firstCall.promise
        }
        throw hostError('timeout', 'Error: at worker.ts:99:1')
      }
    },
    storage: { tab: 'inbox' }
  })
  const firstView = await mount(panel, { host })
  await firstView.press({ type: 'Button', text: `A: ${HOSTILE_LABEL}` })
  const pendingFirst = firstView.press({ type: 'Button', text: 'Confirm' })
  await firstCall.started
  const unmounting = firstView.unmount()
  firstCall.resolve({ ok: false, target: 'example-org/lantern#42', letter: 'A', code: 'refused', exitStatus: 1, message: HOSTILE })
  await Promise.all([unmounting, pendingFirst])

  const secondView = await mount(panel, { host })
  await flush()
  assert.equal(secondView.find({ type: 'Callout' }), null)

  await secondView.press({ type: 'Button', text: `A: ${HOSTILE_LABEL}` })
  await secondView.press({ type: 'Button', text: 'Confirm' })
  const callout = secondView.find({ type: 'Callout' })
  assert.equal(callout?.props['tone'], 'warning')
  assert.match(callout?.text ?? '', /timeout/)
  assert.match(callout?.text ?? '', /Check GitHub before retrying/)
  assert.equal(/worker\.ts/.test(callout?.text ?? ''), false)
  assert.deepEqual([secondView.findAll({ type: 'Markdown' }).length, secondView.findAll({ type: 'Link' }).length], [0, 0])
  assert.deepEqual([secondView.errors, secondView.refusals], [[], []])
  await secondView.unmount()
})

void test('Update asks the worker to update and shows the approve command it answers', async () => {
  const snapshot = state({ update: { command: 'orca plugin update cedarloom.cedarloom', release: '0.14.0' } })
  const command = 'orca plugin update cedarloom.cedarloom --approve ap1-0123456789abcdef0123456789abcdef'
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': snapshot,
      'cedarloom.refresh': snapshot,
      'cedarloom.update': { kind: 'approval', command, grants: ['Runs its own code'] }
    },
    storage: { tab: 'inbox' }
  })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: 'Update' })
  assert.equal(view.find({ type: 'Code' })?.text, command)
  await view.unmount()
})

void test('with Check for updates off a newer release shows no notice', async () => {
  const snapshot = state({ update: { command: 'orca plugin update cedarloom.cedarloom', release: '0.14.0' } })
  const host = mockHost({ requests: { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot }, storage: { tab: 'inbox', checkForUpdates: false } })
  const view = await mount(panel, { host })
  assert.equal(view.find({ type: 'Button', text: 'Update' }), null)
  await view.unmount()
})

void test('Show usage off reads no usage and hides token lines and accounts', async () => {
  const asked: unknown[] = []
  const snapshot = fixtureSnapshot(NOW)
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': snapshot,
      'cedarloom.refresh': snapshot,
      'cedarloom.work': (input) => {
        asked.push(input)
        return fixtureWork(NOW)
      }
    },
    storage: { tab: 'work', showUsage: false }
  })
  const view = await mount(panel, { host })
  const titles = view.findAll({ type: 'ListItem' }).map((item) => String(item.props['title']))
  assert.deepEqual(asked, [{ usage: false }])
  assert.equal(titles.includes('claude account 1'), false)
  assert.equal(view.findAll({ type: 'Text' }).some((text) => /tokens/.test(text.text)), false)
  await view.unmount()
})

