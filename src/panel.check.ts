// `orca plugin check` renders the panel once per scenario. Each scenario answers the panel's
// requests itself, so check never runs cedarloom; the data is invented (src/sample-data.ts).
import { defineCheck, hostError } from 'orca/testing'
import type { Snapshot } from './protocol'
import { emptyOkSnapshot, fixtureSnapshot, fixtureWork, missingCedarloom, missingSnapshot, withoutTasks } from './sample-data'

function answers(snapshot: Snapshot) {
  return { 'cedarloom.snapshot': snapshot, 'cedarloom.refresh': snapshot, 'cedarloom.focusTerminal': { focused: true } }
}

const now = Date.now()
const normal = fixtureSnapshot(now)
const partial: Snapshot = { ...normal, todoPartial: true }
const oldTodo: Snapshot = { ...normal, todo: { command: 'todo', code: 'too_old', exitStatus: 2 } }

export default defineCheck({
  inbox: { requests: answers(normal), storage: { tab: 'inbox' } },
  empty: { requests: answers(emptyOkSnapshot(now)), storage: { tab: 'inbox' } },
  work: { requests: { ...answers(normal), 'cedarloom.work': fixtureWork(now) }, storage: { tab: 'work' } },
  'work-old-cedarloom': { requests: { ...answers(normal), 'cedarloom.work': withoutTasks(now) }, storage: { tab: 'work' } },
  'todo-old-cedarloom': { requests: answers(oldTodo), storage: { tab: 'inbox' } },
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
