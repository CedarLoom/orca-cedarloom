// Invented data for src/panel.check.ts and the panel tests: no real repository, issue or person.
import type { Snapshot, Work } from './protocol'

const HOUR = 60 * 60 * 1000

export function fixtureSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 2 * 60 * 1000,
    watchFailure: null,
    ignored: [],
    inbox: [
      { repo: 'example-org/lantern', number: 42, title: 'Which license should the sample data use?', createdAt: now - 3 * HOUR },
      { repo: 'example-org/harbor', number: 7, title: 'Approve the new release schedule', createdAt: now - 26 * HOUR },
      { repo: 'example-org/lantern', number: 31, title: 'Keep the old export format for one more release?', createdAt: now - 5 * 24 * HOUR }
    ],
    runs: [
      {
        repo: 'example-org/lantern',
        branch: { name: 'main', result: 'passing', running: true },
        pulls: [
          { number: 45, title: 'Add a dark theme to the settings page', draft: false, checks: 'passing', review: 'approved' },
          { number: 44, title: 'Cache parsed manifests', draft: true, checks: 'pending', review: 'none' }
        ],
        ready: 3
      },
      {
        repo: 'example-org/harbor',
        branch: { name: 'main', result: 'failing', running: false },
        pulls: [{ number: 12, title: 'Fix the flaky upload test', draft: false, checks: 'failing', review: 'changes-requested' }],
        ready: 1
      },
      { repo: 'example-org/compass', branch: { name: 'trunk', result: 'none', running: false }, pulls: [], ready: 0 }
    ],
    failures: []
  }
}

export function stateSnapshot(status: Snapshot['status']): Snapshot {
  return { status, refreshedAt: null, watchFailure: null, ignored: [], inbox: [], runs: [], failures: [] }
}

export function fixtureWork(now: number): Work {
  return {
    failure: null,
    watcherRunning: true,
    jobs: [
      { kind: 'coordinator', repo: 'example-org/lantern', numbers: [44, 46], titles: ['Cache parsed manifests', 'Split the settings page'], sessionProvider: 'plain', started: now - HOUR },
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [12], titles: ['Fix the flaky upload test'], sessionProvider: 'terminal', started: now - 10 * 60 * 1000 }
    ],
    held: [{ at: 'example-org/lantern#48', time: now - 2 * HOUR, reason: 'not picked: it waits for the next batch, behind example-org/lantern#46' }],
    starts: [
      { class: 'ready', source: 'queue', repo: 'example-org/compass', number: 3, title: 'Move the tests to Vitest', priority: 'high', held: 'not picked: it waits for room under the worker cap' },
      { class: 'ready', source: 'label', repo: 'example-org/harbor', number: 15, title: 'Build on the next Node.js release', priority: 'low', held: 'not picked: it waits for room under the worker cap' }
    ],
    unreached: ['example-org/lantern#21'],
    finished: [
      { repo: 'example-org/lantern', issue: 40, pr: 43, outcome: 'merged', score: 92, ended: now - 3 * HOUR, toMerge: 90 * 60 * 1000 },
      { repo: 'example-org/compass', issue: 2, pr: null, outcome: 'failed', score: 41, ended: now - 20 * HOUR, toMerge: null },
      { repo: 'example-org/harbor', issue: null, pr: 11, outcome: 'merged', score: 67, ended: now - 2 * 24 * HOUR, toMerge: 26 * HOUR }
    ]
  }
}

/** The watcher's work as a CLI without the `tasks` command gives it. */
export function withoutTasks(now: number): Work {
  return { ...fixtureWork(now), finished: { command: 'tasks', code: 'too_old', exitStatus: 2 } }
}

/** The refresh without the `cedarloom` command. */
export function missingWatchList(): Snapshot {
  return { ...stateSnapshot('cedarloom-failed'), watchFailure: { command: 'watch list', code: 'cedarloom-missing', exitStatus: null } }
}

export function missingCedarloom(): Work {
  return {
    failure: { command: 'overview', code: 'cedarloom-missing', exitStatus: null },
    watcherRunning: false,
    jobs: [],
    held: [],
    starts: [],
    unreached: [],
    finished: []
  }
}
