// `orca plugin check` renders the panel once per scenario. Each scenario answers the panel's
// requests itself, so check never runs gh; the data is invented (src/sample-data.ts).
import { defineCheck, hostError } from 'orca/testing'
import { fixtureSnapshot, fixtureWork, missingCedarloom, missingWatchList, stateSnapshot, withoutTasks } from './sample-data'
import type { Snapshot } from './protocol'

function answers(snapshot: Snapshot) {
  return { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot }
}

const now = Date.now()
const normal = fixtureSnapshot(now)
const partial: Snapshot = {
  ...normal,
  runs: normal.runs.filter((r) => r.repo !== 'example-org/compass'),
  failures: [{ repo: 'example-org/compass', part: 'branch', code: 'timeout' }],
  watchFailure: { command: 'watch list', code: 'failed', exitStatus: 1 },
  ignored: ['not a repository']
}

export default defineCheck({
  inbox: { requests: answers(normal), storage: { tab: 'inbox' } },
  runs: { requests: answers(normal), storage: { tab: 'runs' } },
  work: { requests: { ...answers(normal), 'cedarloom.work': fixtureWork(now) }, storage: { tab: 'work' } },
  'work-old-cedarloom': { requests: { ...answers(normal), 'cedarloom.work': withoutTasks(now) }, storage: { tab: 'work' } },
  'no-cedarloom': { requests: { ...answers(missingWatchList()), 'cedarloom.work': missingCedarloom() }, storage: { tab: 'inbox' } },
  maintenance: { requests: answers(normal), storage: { tab: 'maintenance' } },
  empty: { requests: answers(stateSnapshot('no-repos')) },
  'signed-out': { requests: answers(stateSnapshot('signed-out')) },
  'gh-missing': { requests: answers(stateSnapshot('gh-missing')) },
  'rate-limited': { requests: answers(stateSnapshot('rate-limited')) },
  'read-errors': { requests: answers(partial), storage: { tab: 'runs' } },
  'refresh-failed': {
    requests: {
      'cedarloom.snapshot': normal,
      'cedarloom.refresh': () => {
        throw hostError('unavailable')
      }
    }
  }
})
