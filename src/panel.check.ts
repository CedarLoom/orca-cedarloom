// `orca plugin check` renders the panel once per scenario. Each scenario answers the panel's
// requests itself, so check never runs cedarloom; the data is invented (src/sample-data.ts).
import { defineCheck, hostError } from 'orca/testing'
import type { Snapshot, WorkFailure } from './protocol'
import { emptyOkSnapshot, fixtureSnapshot, fixtureWork, missingCedarloom, missingSnapshot } from './sample-data'

function answers(snapshot: Snapshot) {
  return { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot }
}

const now = Date.now()
const normal = fixtureSnapshot(now)
const partial: Snapshot = { ...normal, todoPartial: true }
// A CLI whose JSON contract (null: none) does not fit: both tabs get the one failure.
function mismatch(contract: string | null) {
  const failure: WorkFailure = { command: 'capabilities', code: 'contract', exitStatus: 0, contract }
  const snapshot: Snapshot = { status: 'cedarloom-failed', refreshedAt: now, todo: failure, todoPartial: false, jobs: failure }
  return { ...answers(snapshot), 'cedarloom.work': { ...missingCedarloom(), failure } }
}

export default defineCheck({
  inbox: { requests: answers(normal), storage: { tab: 'inbox' } },
  empty: { requests: answers(emptyOkSnapshot(now)), storage: { tab: 'inbox' } },
  work: { requests: { ...answers(normal), 'cedarloom.work': fixtureWork(now) }, storage: { tab: 'work' } },
  'contract-older': { requests: mismatch(null), storage: { tab: 'inbox' } },
  'contract-newer': { requests: mismatch('3.0'), storage: { tab: 'work' } },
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
