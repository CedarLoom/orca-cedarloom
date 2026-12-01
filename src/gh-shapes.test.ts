// The gh allowlist: only the fixed read-only shapes pass, and a bad name never reaches gh.
import { assert, test } from 'orca/testing'
import { runGh } from './gh-runner'
import { buildArgs, isAllowed } from './gh-shapes'
import { parseWatchList } from './repositories'

void test('builds the fixed argument shapes', () => {
  assert.deepEqual(buildArgs({ shape: 'inbox', repo: 'example-org/lantern' }), [
    'issue', 'list', '--repo=example-org/lantern', '--state=open', '--label=cl:needs-human', '--limit=100',
    '--json=number,title,createdAt'
  ])
  assert.deepEqual(buildArgs({ shape: 'default-branch', repo: 'example-org/lantern' }), [
    'repo', 'view', '--json=defaultBranchRef', '--', 'example-org/lantern'
  ])
  assert.deepEqual(buildArgs({ shape: 'runs', repo: 'example-org/lantern', branch: 'release/1.x' }), [
    'run', 'list', '--repo=example-org/lantern', '--branch=release/1.x', '--event=push', '--limit=100',
    '--json=workflowName,status,conclusion,createdAt'
  ])
  assert.equal(isAllowed(buildArgs({ shape: 'runs', repo: 'example-org/lantern', branch: 'v2+next' })), true)
  for (const shape of ['inbox', 'ready', 'pulls', 'default-branch'] as const) {
    assert.equal(isAllowed(buildArgs({ shape, repo: 'example-org/lantern' })), true)
  }
})

void test('refuses every other argument array', () => {
  const inbox = buildArgs({ shape: 'inbox', repo: 'example-org/lantern' })
  const refused: string[][] = [
    [],
    ['issue', 'comment', '--repo=example-org/lantern', '42', '--body=hi'],
    ['pr', 'merge', '--repo=example-org/lantern', '12'],
    ['api', 'repos/example-org/lantern'],
    ['auth', 'token'],
    [...inbox, '--web'],
    inbox.slice(0, -1),
    inbox.map((a) => (a.startsWith('--json=') ? '--json=number,title,body' : a)),
    inbox.map((a) => (a.startsWith('--label=') ? '--label=other' : a)),
    buildArgs({ shape: 'runs', repo: 'example-org/lantern', branch: '../main' }),
    buildArgs({ shape: 'runs', repo: 'example-org/lantern', branch: 'main --web' }),
    buildArgs({ shape: 'runs', repo: 'example-org/lantern', branch: 'main;x' })
  ]
  for (const args of refused) assert.equal(isAllowed(args), false, args.join(' '))
})

void test('a bad repository name never reaches gh', async () => {
  const bad = ['example-org/lantern; rm -rf ~', 'example-org', '$(whoami)/x', 'a/b/c', 'example-org/lan tern', '']
  for (const repo of bad) assert.equal(isAllowed(buildArgs({ shape: 'inbox', repo })), false, repo)
  // Refused before execFile: a spawned gh would answer gh-missing, gh_failed or output instead.
  const results = await Promise.all(bad.map((repo) => runGh(buildArgs({ shape: 'pulls', repo }))))
  assert.deepEqual(results, bad.map(() => ({ ok: false, failure: 'refused' })))
  assert.deepEqual(parseWatchList('example-org/lantern\n$(whoami)/x, example-org/harbor example-org/lantern'), {
    repos: ['example-org/lantern', 'example-org/harbor'],
    ignored: ['$(whoami)/x']
  })
})
