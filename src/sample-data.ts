// Invented data for src/panel.check.ts and the panel tests: no real repository, issue or person.
import type { Snapshot } from './protocol'

const HOUR = 60 * 60 * 1000

export function fixtureSnapshot(now: number): Snapshot {
  return {
    status: 'ok',
    refreshedAt: now - 2 * 60 * 1000,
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
  return { status, refreshedAt: null, ignored: [], inbox: [], runs: [], failures: [] }
}
