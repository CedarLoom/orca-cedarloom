// The Maintenance tab: runs one doctor (Claude Code's or CedarLoom's) on click and shows its output as text.
import { atom, Button, Callout, CodeView, plugin, read, Row, set, Spinner, Stack, Text } from 'orca'
import { errorCode } from './host-errors'
import type { DoctorFailure, DoctorName, DoctorResult } from './protocol'

type DoctorRun = { name: DoctorName; running: boolean; result: DoctorResult | null; error: string | null }

const lastRun = atom<DoctorRun | null>(null)

const TITLES: Record<DoctorName, string> = { claude: 'Claude Code doctor', skills: 'Skill doctor', cedarloom: 'CedarLoom doctor' }

const FAILURES: Record<DoctorFailure, string> = {
  'claude-missing': 'Claude Code (claude) was not found.',
  'cedarloom-missing': 'The CedarLoom command line (cedarloom) was not found. Install it with npm install --global @cedarloom/cli.',
  timeout: 'The doctor did not finish within 55 seconds.',
  too_large: 'The output passed 128 KiB; it is cut off.',
  too_old: 'The skill doctor needs Claude Code 2.1.252 or later.',
  failed: 'The doctor failed.'
}

async function runDoctor(name: DoctorName): Promise<void> {
  set(lastRun, { name, running: true, result: null, error: null })
  try {
    // The most Orca allows; the worker's two claude calls of at most 55 s each fit in it.
    const result = await plugin.request('cedarloom.doctor', name, { timeoutMs: 120_000 })
    set(lastRun, { name, running: false, result, error: null })
  } catch (error: unknown) {
    set(lastRun, { name, running: false, result: null, error: errorCode(error) })
  }
}

function Outcome(props: { run: DoctorRun }) {
  const { run } = props
  if (run.running) return <Spinner label={`Running ${TITLES[run.name]}`} />
  if (run.error !== null) return <Callout tone="danger" title="Request failed">{`Error code: ${run.error}`}</Callout>
  if (run.result === null) return null
  const { failure, exitStatus, output } = run.result
  return (
    <Stack gap="sm">
      {failure === null ? null : (
        <Callout tone="danger" title={`${TITLES[run.name]} failed`}>
          {`${FAILURES[failure]} Exit status: ${exitStatus ?? 'none'}.`}
        </Callout>
      )}
      <CodeView code={output} label={`${TITLES[run.name]} output`} wrap maxHeight="lg" />
    </Stack>
  )
}

export function MaintenanceTab() {
  const run = read(lastRun)
  const busy = run?.running === true
  return (
    <Stack gap="md">
      <Text muted size="xs">The doctors apply no fix and edit none of your files. Claude Code still writes its own files, such as its plan file.</Text>
      <Row gap="sm" wrap>
        <Button icon="wrench" disabled={busy} onPress={() => runDoctor('claude')}>Run Claude Code doctor</Button>
        <Button icon="terminal" disabled={busy} onPress={() => runDoctor('skills')}>
          Run skill doctor (starts a Claude Code run)
        </Button>
        <Button icon="wrench" disabled={busy} onPress={() => runDoctor('cedarloom')}>Run CedarLoom doctor</Button>
      </Row>
      {run === null ? null : <Outcome run={run} />}
    </Stack>
  )
}
