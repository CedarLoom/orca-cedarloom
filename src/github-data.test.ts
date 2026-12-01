// Reading gh's JSON: check rollups, review decisions and the default branch state.
import { assert, test } from 'orca/testing'
import { parseBranch, parseInbox, parsePulls, rollup } from './github-data'

function run(state: string, conclusion: string) {
  return { __typename: 'CheckRun', status: state, conclusion }
}

function status(state: string) {
  return { __typename: 'StatusContext', state }
}

function runs(...list: [string, string, string][]): string {
  return JSON.stringify(list.map(([workflowName, state, conclusion]) => ({ workflowName, status: state, conclusion, createdAt: '2026-05-31T12:00:00Z' })))
}

void test('rolls up check runs and commit statuses', () => {
  assert.deepEqual(
    [
      rollup([]),
      rollup([run('COMPLETED', 'SUCCESS'), status('SUCCESS'), run('COMPLETED', 'SKIPPED')]),
      rollup([run('COMPLETED', 'SUCCESS'), run('IN_PROGRESS', '')]),
      rollup([status('PENDING'), run('COMPLETED', 'SUCCESS')]),
      rollup([run('IN_PROGRESS', ''), status('ERROR')]),
      rollup([run('COMPLETED', 'TIMED_OUT')])
    ],
    ['none', 'passing', 'pending', 'pending', 'failing', 'failing']
  )
})

void test('reads pull requests and their review decision', () => {
  const stdout = JSON.stringify([
    { number: 3, title: 'One', isDraft: true, reviewDecision: 'CHANGES_REQUESTED', statusCheckRollup: [] },
    { number: 4, title: 'Two', isDraft: false, reviewDecision: '', statusCheckRollup: null }
  ])
  assert.deepEqual(parsePulls(stdout), [
    { number: 3, title: 'One', draft: true, checks: 'none', review: 'changes-requested' },
    { number: 4, title: 'Two', draft: false, checks: 'none', review: 'none' }
  ])
})

void test('the newest deciding run of each workflow decides the branch', () => {
  assert.deepEqual(
    [
      parseBranch('main', runs(['Checks', 'completed', 'success'], ['Checks', 'completed', 'failure'])),
      parseBranch('main', runs(['Checks', 'completed', 'cancelled'], ['Checks', 'completed', 'failure'], ['Pages', 'completed', 'success'])),
      parseBranch('main', runs(['Checks', 'in_progress', ''], ['Checks', 'completed', 'success'])),
      parseBranch('main', runs(['Checks', 'queued', ''])),
      parseBranch('main', '[]')
    ],
    [
      { name: 'main', result: 'passing', running: false },
      { name: 'main', result: 'failing', running: false },
      { name: 'main', result: 'passing', running: true },
      { name: 'main', result: 'none', running: true },
      { name: 'main', result: 'none', running: false }
    ]
  )
})

void test('rejects output that is not the expected shape', () => {
  assert.throws(() => parseInbox('example-org/lantern', '{"number":1}'))
  assert.throws(() => parseInbox('example-org/lantern', '[{"number":"1","title":"x","createdAt":"2026-05-31T12:00:00Z"}]'))
  assert.throws(() => parseInbox('example-org/lantern', '[{"number":1,"title":"x","createdAt":"yesterday"}]'))
})
