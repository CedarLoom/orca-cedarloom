// `orca plugin check` renders the panel once per scenario. Each scenario answers the panel's
// requests itself, so check never runs cedarloom; the data is invented (src/sample-data.ts).
import { defineCheck, hostError } from 'orca/testing'
import { CLI_CONTRACT, NO_GITHUB, NO_UPDATE, type Snapshot, type WorkFailure } from './protocol'
import { emptyOkSnapshot, fixtureSnapshot, fixtureWork, INSTALLED, missingCedarloom, missingSnapshot } from './sample-data'

function answers(snapshot: Snapshot) {
  return { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot }
}

const now = Date.now()
const normal = fixtureSnapshot(now)
const partial: Snapshot = { ...normal, todoPartial: true }
const released: Snapshot = { ...normal, update: { ...INSTALLED, release: '0.14.0' } }
const work = { ...answers(normal), 'cedarloom.work': fixtureWork(now) }
// A CLI that reads issues and pull requests through another provider: no row links to GitHub.
const elsewhere = { ...answers({ ...normal, github: NO_GITHUB }), 'cedarloom.work': { ...fixtureWork(now), github: NO_GITHUB } }
// A CLI that prints no JSON contract: both tabs get the one failure.
const tooOld: WorkFailure = { command: 'capabilities', code: 'contract', exitStatus: 0, contract: null }
const older: Snapshot = { status: 'cedarloom-failed', refreshedAt: now, todo: tooOld, todoPartial: false, jobs: tooOld, newerContract: null, github: NO_GITHUB, update: INSTALLED }
// A CLI with a newer JSON contract: the rows show, and the question has no answer buttons.
const newer: Snapshot = {
  ...normal,
  newerContract: `${CLI_CONTRACT.newest + 1}.0`,
  todo: [{ kind: 'owner-issue', target: 'example-org/compass#9', reason: 'labelled cl:needs-human: Choose the cache directory', command: null, page: 'https://github.com/example-org/compass/issues/9', hiddenQuestion: true }]
}

/** @public `orca plugin check` loads it. */
export default defineCheck({
  inbox: { requests: answers(normal), storage: { tab: 'inbox' } },
  empty: { requests: answers(emptyOkSnapshot(now)), storage: { tab: 'inbox' } },
  work: { requests: work, storage: { tab: 'work' } },
  'work-without-usage': { requests: work, storage: { tab: 'work', showUsage: false } },
  'update-available': { requests: answers(released), storage: { tab: 'inbox' } },
  'update-check-off': { requests: answers(released), storage: { tab: 'inbox', checkForUpdates: false } },
  'inbox-elsewhere': { requests: elsewhere, storage: { tab: 'inbox' } },
  'work-elsewhere': { requests: elsewhere, storage: { tab: 'work' } },
  'contract-older': { requests: { ...answers(older), 'cedarloom.work': { ...missingCedarloom(), failure: tooOld } }, storage: { tab: 'inbox' } },
  'contract-newer': { requests: answers(newer), storage: { tab: 'inbox' } },
  'contract-newer-dev-folder': { requests: { ...work, ...answers({ ...newer, update: NO_UPDATE }) }, storage: { tab: 'work' } },
  'partial-inbox': { requests: answers(partial), storage: { tab: 'inbox' } },
  'no-cedarloom': { requests: { ...answers(missingSnapshot()), 'cedarloom.work': missingCedarloom() }, storage: { tab: 'inbox' } },
  'refresh-failed': {
    requests: {
      'cedarloom.snapshot': normal,
      'cedarloom.refresh': () => {
        throw hostError('unavailable')
      }
    }
  }
})
