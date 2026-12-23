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
// A CLI whose JSON contract (null: none) does not fit: both tabs get the one failure.
function mismatch(contract: string | null, update = INSTALLED) {
  const failure: WorkFailure = { command: 'capabilities', code: 'contract', exitStatus: 0, contract }
  const snapshot: Snapshot = { status: 'cedarloom-failed', refreshedAt: now, todo: failure, todoPartial: false, jobs: failure, github: NO_GITHUB, update }
  return { ...answers(snapshot), 'cedarloom.work': { ...missingCedarloom(), failure } }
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
  'contract-older': { requests: mismatch(null), storage: { tab: 'inbox' } },
  'contract-newer': { requests: mismatch(`${CLI_CONTRACT.newest + 1}.0`), storage: { tab: 'work' } },
  'contract-newer-dev-folder': { requests: mismatch(`${CLI_CONTRACT.newest + 1}.0`, NO_UPDATE), storage: { tab: 'work' } },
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
