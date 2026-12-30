// Invented data for src/panel.check.ts and the panel tests: no real repository, issue or person.
import { NO_GITHUB, NO_UPDATE, type GitHubLinks, type PanelUpdate, type Snapshot, type Work } from './protocol'

const HOUR = 60 * 60 * 1000
// A CLI that reads issues and pull requests through GitHub.
const GITHUB: GitHubLinks = { issues: true, pulls: true, host: 'github.com' }
/** An installed copy on the newest release. */
export const INSTALLED: PanelUpdate = { command: 'orca plugin update cedarloom.cedarloom', release: null }

function fixtureJobs(now: number): Snapshot['jobs'] & Work['jobs'] {
  return [
    { kind: 'coordinator', repo: 'example-org/lantern', numbers: [44, 46], titles: ['Cache parsed manifests', 'Split the settings page'], sessionProvider: 'plain', status: 'running', started: now - HOUR, workspaceId: null, tokens: { used: 152_000, cap: 2_000_000 } },
    { kind: 'follow-up', repo: 'example-org/harbor', numbers: [12], titles: ['Fix the flaky upload test'], sessionProvider: 'orca', status: 'needs-you', started: now - 10 * 60 * 1000, workspaceId: 'ws-harbor', tokens: { used: null, cap: 2_000_000 } }
  ]
}

export function fixtureSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 2 * 60 * 1000,
    todo: [
      { kind: 'needs-human', target: 'example-org/lantern#42', reason: 'labelled cl:needs-human: blocked: a required review missing', command: null, page: 'https://github.com/example-org/lantern/pull/42' },
      { kind: 'merge', target: 'example-org/harbor#7', reason: 'green and clean, merge is off', command: ['cedarloom', 'merge'], page: null },
      {
        kind: 'owner-issue',
        target: 'example-org/compass#9',
        reason: 'labelled cl:needs-human: Choose the cache directory',
        command: null,
        page: 'https://github.com/example-org/compass/issues/9',
        question: {
          id: 'IC_1',
          options: [
            { letter: 'A', label: 'Use XDG cache folder', recommended: true },
            { letter: 'B', label: 'Keep project local folder', recommended: false }
          ]
        }
      },
      { kind: 'plugin-update', target: '', reason: 'cedarloom 0.37.0 is installed, 0.38.0 is released', command: ['cedarloom', 'update'], page: null }
    ],
    todoPartial: false,
    jobs: fixtureJobs(now),
    newerContract: null,
    github: GITHUB,
    update: INSTALLED
  }
}

export function emptyOkSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 60 * 1000,
    todo: [],
    todoPartial: false,
    jobs: [],
    newerContract: null,
    github: GITHUB,
    update: INSTALLED
  }
}

export function missingSnapshot(): Snapshot {
  return {
    status: 'cedarloom-failed',
    refreshedAt: null,
    todo: { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null },
    todoPartial: false,
    jobs: { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null },
    newerContract: null,
    github: NO_GITHUB,
    update: NO_UPDATE
  }
}

export function fixtureWork(now: number): Work {
  return {
    failure: null,
    watcherRunning: true,
    runs: [
      { runId: 'run-46', repo: 'example-org/lantern', tracker: null, issue: 46, pr: 47, step: 'review', waiting: { kind: 'gate', reason: 'an owner gate at this head: merge the pull request' } },
      { runId: 'run-3', repo: 'example-org/compass', tracker: null, issue: 3, pr: null, step: 'build', waiting: null }
    ],
    unreadableRuns: 0,
    accounts: [
      {
        agent: 'claude',
        account: 1,
        readAt: now - 3 * 60 * 1000,
        fiveHour: { pct: 74, line: 80, resetsAt: now + 2 * HOUR },
        sevenDay: { pct: 31, line: 80, resetsAt: now + 4 * 24 * HOUR }
      }
    ],
    jobs: fixtureJobs(now),
    held: [{ at: 'example-org/lantern#48', time: now - 2 * HOUR, reason: 'not picked: it waits for the next batch, behind example-org/lantern#46' }],
    starts: [
      { class: 'ready', source: 'queue', repo: 'example-org/compass', number: 3, title: 'Move the tests to Vitest', priority: 'high', held: 'not picked: it waits for room under the worker cap' },
      { class: 'ready', source: 'label', repo: 'example-org/harbor', number: 15, title: 'Build on the next Node.js release', priority: 'low', held: 'not picked: it waits for room under the worker cap' }
    ],
    unreached: ['example-org/lantern#21'],
    finished: [
      { repo: 'example-org/lantern', tracker: null, issue: 40, pr: 43, outcome: 'merged', score: 92, ended: now - 3 * HOUR, toMerge: 90 * 60 * 1000, tokens: 278_000 },
      { repo: 'example-org/compass', tracker: null, issue: 2, pr: null, outcome: 'failed', score: 41, ended: now - 20 * HOUR, toMerge: null, tokens: 912_000 },
      { repo: 'example-org/harbor', tracker: null, issue: null, pr: 11, outcome: 'merged', score: 67, ended: now - 2 * 24 * HOUR, toMerge: 26 * HOUR, tokens: null }
    ],
    github: GITHUB
  }
}

export function missingCedarloom(): Work {
  return {
    failure: { command: 'capabilities', code: 'cedarloom-missing', exitStatus: null },
    watcherRunning: false,
    runs: [],
    unreadableRuns: 0,
    accounts: null,
    jobs: [],
    held: [],
    starts: [],
    unreached: [],
    finished: [],
    github: NO_GITHUB
  }
}
