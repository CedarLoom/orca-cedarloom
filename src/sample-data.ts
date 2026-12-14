// Invented data for src/panel.check.ts and the panel tests: no real repository, issue or person.
import type { Snapshot, Work } from './protocol'

const HOUR = 60 * 60 * 1000

export function fixtureSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 2 * 60 * 1000,
    todo: [
      {
        kind: 'needs-owner',
        target: 'example-org/lantern#42',
        reason: 'labelled needs-owner: blocked: a required review missing',
        command: null
      },
      {
        kind: 'merge',
        target: 'example-org/harbor#7',
        reason: 'green and clean, merge is off',
        command: ['gh', 'pr', 'merge', '7', '-R', 'example-org/harbor', '--squash']
      },
      {
        kind: 'plugin-update',
        target: '',
        reason: 'cedarloom 0.37.0 is installed, 0.38.0 is released',
        command: ['cedarloom', 'update']
      }
    ],
    todoPartial: false,
    jobs: [
      {
        kind: 'coordinator',
        repo: 'example-org/lantern',
        numbers: [44, 46],
        titles: ['Cache parsed manifests', 'Split the settings page'],
        sessionProvider: 'plain',
        status: 'running',
        started: now - HOUR
      },
      {
        kind: 'follow-up',
        repo: 'example-org/harbor',
        numbers: [12],
        titles: ['Fix the flaky upload test'],
        sessionProvider: 'orca',
        status: 'needs-you',
        started: now - 10 * 60 * 1000
      }
    ],
    watcherRunning: true
  }
}

export function emptyOkSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 60 * 1000,
    todo: [],
    todoPartial: false,
    jobs: [],
    watcherRunning: true
  }
}

export function missingSnapshot(): Snapshot {
  return {
    status: 'cedarloom-failed',
    refreshedAt: null,
    todo: { command: 'todo', code: 'cedarloom-missing', exitStatus: null },
    todoPartial: false,
    jobs: { command: 'overview', code: 'cedarloom-missing', exitStatus: null },
    watcherRunning: false
  }
}

export function fixtureWork(now: number): Work {
  return {
    failure: null,
    watcherRunning: true,
    jobs: [
      { kind: 'coordinator', repo: 'example-org/lantern', numbers: [44, 46], titles: ['Cache parsed manifests', 'Split the settings page'], sessionProvider: 'plain', status: 'running', started: now - HOUR },
      { kind: 'follow-up', repo: 'example-org/harbor', numbers: [12], titles: ['Fix the flaky upload test'], sessionProvider: 'orca', status: 'needs-you', started: now - 10 * 60 * 1000 }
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
