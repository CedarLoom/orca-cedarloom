// The panel over a stand-in worker: each state, untrusted titles, links and the tab order.
import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { RepoRuns, Snapshot } from './protocol'
import { fixtureWork, missingCedarloom, withoutTasks } from './sample-data'

const NOW = Date.parse('2026-06-01T12:00:00Z')

function state(status: Snapshot['status'], extra: Partial<Snapshot> = {}): Snapshot {
  return { status, refreshedAt: NOW, ignored: [], inbox: [], runs: [], failures: [], ...extra }
}

function mountWith(snapshot: Snapshot, tab = 'inbox') {
  const host = mockHost({
    requests: { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot },
    storage: { tab }
  })
  return mount(panel, { host })
}

const HOSTILE = '<img src=x onerror="alert(1)"> **bold** [click](https://example.invalid) `rm -rf ~`'

void test('untrusted titles render as plain text and links open github.com', async () => {
  const view = await mountWith(state('ok', { inbox: [{ repo: 'example-org/lantern', number: 42, title: HOSTILE, createdAt: NOW }] }))
  const item = view.find({ type: 'ListItem', label: HOSTILE })
  assert.notEqual(item, null)
  assert.deepEqual([view.findAll({ type: 'Markdown' }).length, view.findAll({ type: 'Link' }).length], [0, 0])
  await view.press({ type: 'ListItem', label: HOSTILE })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/lantern/issues/42' }])
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

void test('without repositories it shows the empty state and no tabs', async () => {
  const view = await mountWith(state('no-repos'))
  assert.notEqual(view.find({ type: 'EmptyState' }), null)
  assert.equal(view.find({ type: 'Tabs' }), null)
  await view.unmount()
})

for (const [status, tone] of [['gh-missing', 'danger'], ['signed-out', 'warning']] as const) {
  void test(`${status} shows one callout and no tabs`, async () => {
    const view = await mountWith(state(status))
    assert.deepEqual(view.findAll({ type: 'Callout' }).map((c) => c.props['tone']), [tone])
    assert.equal(view.find({ type: 'Tabs' }), null)
    // The doctors need no GitHub, so they stay in reach.
    assert.notEqual(view.find({ type: 'Button', text: /skill doctor/ }), null)
    await view.unmount()
  })
}

void test('a failed refresh shows its error code, never a stack', async () => {
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': state('ok'),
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
  await view.unmount()
})

function repo(name: string, result: 'passing' | 'failing'): RepoRuns {
  return { repo: name, branch: { name: 'main', result, running: false }, pulls: [], ready: 0 }
}

void test('the Runs tab puts a failing default branch first, in the danger tone', async () => {
  const runs = [repo('example-org/lantern', 'passing'), repo('example-org/harbor', 'failing')]
  const view = await mountWith(state('ok', { runs }), 'runs')
  assert.equal(view.valueOf({ type: 'Tabs' }), 'runs')
  const boxes = view.findAll({ type: 'Box' })
  assert.deepEqual(boxes.map((b) => b.props['border']), ['danger', true])
  assert.match(boxes[0]?.text ?? '', /example-org\/harbor/)
  await view.unmount()
})

void test('a failed doctor shows its exit status and its output as text', async () => {
  const output = '<b>bold</b> **not markdown**'
  const host = mockHost({
    requests: {
      'cedarloom.snapshot': state('ok'),
      'cedarloom.refresh': state('ok'),
      'cedarloom.doctor': (name) => ({ failure: name === 'skills' ? 'failed' : null, exitStatus: 2, output })
    },
    storage: { tab: 'maintenance' }
  })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: /skill doctor/ })
  assert.match(view.find({ type: 'Callout' })?.text ?? '', /Exit status: 2/)
  assert.equal(view.find({ type: 'CodeView' })?.props['code'], output)
  assert.equal(view.findAll({ type: 'Markdown' }).length, 0)
  await view.unmount()
})

void test('opening the Work tab reads the watcher; a start opens its issue on github.com', async () => {
  const work = fixtureWork(NOW)
  const [first] = work.starts
  assert.ok(first)
  const hostile = { ...work, starts: [{ ...first, title: HOSTILE }] }
  const host = mockHost({ requests: { 'cedarloom.snapshot': state('ok'), 'cedarloom.refresh': state('ok'), 'cedarloom.work': hostile } })
  const view = await mount(panel, { host })
  assert.equal(view.find({ type: 'ListItem', label: HOSTILE }), null)
  await view.select({ type: 'Tabs' }, 'work')
  await view.press({ type: 'ListItem', label: HOSTILE })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/compass/issues/3' }])
  assert.equal(view.findAll({ type: 'Markdown' }).length, 0)
  assert.deepEqual([view.errors, view.refusals], [[], []])
  await view.unmount()
})

void test('without the cedarloom command the Work tab says so and the Inbox still shows', async () => {
  const inbox = [{ repo: 'example-org/lantern', number: 42, title: 'A question', createdAt: NOW }]
  const host = mockHost({
    requests: { 'cedarloom.snapshot': state('ok', { inbox }), 'cedarloom.refresh': state('ok', { inbox }), 'cedarloom.work': missingCedarloom() },
    storage: { tab: 'work' }
  })
  const view = await mount(panel, { host })
  assert.deepEqual(view.findAll({ type: 'Callout' }).map((c) => c.props['tone']), ['warning'])
  await view.select({ type: 'Tabs' }, 'inbox')
  assert.notEqual(view.find({ type: 'ListItem', label: 'A question' }), null)
  await view.unmount()
})

void test('a finished task opens its pull request, or its issue without one', async () => {
  const host = mockHost({ requests: { 'cedarloom.snapshot': state('ok'), 'cedarloom.refresh': state('ok'), 'cedarloom.work': fixtureWork(NOW) }, storage: { tab: 'work' } })
  const view = await mount(panel, { host })
  await view.press({ type: 'ListItem', label: 'example-org/lantern issue #40, pull request #43' })
  await view.press({ type: 'ListItem', label: 'example-org/compass issue #2' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/lantern/pull/43' }, { url: 'https://github.com/example-org/compass/issues/2' }])
  await view.unmount()
})

void test('a CLI without the tasks command gets a note to update it and the rest of the Work tab still shows', async () => {
  const host = mockHost({ requests: { 'cedarloom.snapshot': state('ok'), 'cedarloom.refresh': state('ok'), 'cedarloom.work': withoutTasks(NOW) }, storage: { tab: 'work' } })
  const view = await mount(panel, { host })
  assert.equal(view.findAll({ type: 'Callout' }).length, 0)
  assert.notEqual(view.find({ type: 'Text', text: /cedarloom update/ }), null)
  assert.notEqual(view.find({ type: 'ListItem', label: 'Move the tests to Vitest' }), null)
  await view.unmount()
})
