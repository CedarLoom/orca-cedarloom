// The Update button, what `orca plugin update` answered and the newer release notice. The panel approves nothing: it
// shows the command for the owner to read and run.
import { atom, Button, Callout, Code, plugin, read, Row, set, Stack, Text } from 'orca'
import { errorCode } from './host-errors'
import { NO_UPDATE, type PanelUpdate, type UpdateOutcome } from './protocol'
import { checkForUpdates } from './settings'

/** From the last snapshot; src/panel.tsx sets it. */
export const panelUpdate = atom<PanelUpdate>(NO_UPDATE)
const updating = atom(false)
const outcome = atom<UpdateOutcome | null>(null)

export function resetUpdateState(): void {
  set(panelUpdate, NO_UPDATE)
  set(updating, false)
  set(outcome, null)
}

async function update(command: string): Promise<void> {
  if (read(updating)) return
  set(updating, true)
  set(outcome, null)
  try {
    set(outcome, await plugin.request('cedarloom.update', undefined, { timeoutMs: 120_000 }))
  } catch (error: unknown) {
    // Orca restarts the plugin when it installs the new release, which can cut this request off.
    set(outcome, { kind: 'failed', message: `Error code: ${errorCode(error)}. Reopen the panel; if it did not update, run:`, command })
  } finally {
    set(updating, false)
  }
}

function Outcome(props: { outcome: UpdateOutcome }) {
  const result = props.outcome
  if (result.kind === 'updated') return <Text size="xs">{`Updated to ${result.version}. Close and reopen the panel to load it.`}</Text>
  if (result.kind === 'unchanged') return <Text size="xs">{`Nothing was installed. ${result.message}`}</Text>
  const text = result.kind === 'approval' ? 'Nothing was installed: the new release asks for more access.' : result.message
  return (
    <Stack gap="xs">
      <Text size="xs">{text}</Text>
      {result.kind === 'approval' ? result.grants.map((line) => <Text muted size="xs">{line}</Text>) : null}
      {result.kind === 'approval' ? <Text size="xs">To approve it, run this in a terminal:</Text> : null}
      {result.command === null ? null : <Code block>{result.command}</Code>}
    </Stack>
  )
}

function UpdateButton() {
  const { command } = read(panelUpdate)
  if (command === null) return null
  return (
    <Row>
      <Button size="xs" variant="solid" tone="accent" tooltip={`Runs ${command}`} disabled={read(updating)} onPress={() => update(command)}>
        {read(updating) ? 'Updating' : 'Update'}
      </Button>
    </Row>
  )
}

/** The button and its answer; nothing for a development folder. */
export function UpdateControl() {
  const result = read(outcome)
  return (
    <Stack gap="xs">
      <UpdateButton />
      {result === null ? null : <Outcome outcome={result} />}
    </Stack>
  )
}

/** A newer release, or what Update answered: after an install the new worker reports no release, and the answer stays. */
export function ReleaseNotice() {
  const { release } = read(panelUpdate)
  const newer = read(checkForUpdates) ? release : null
  if (newer === null && read(outcome) === null && !read(updating)) return null
  return (
    <Callout tone="accent" title={newer === null ? 'Panel update' : `Panel update ${newer} available`}>
      <UpdateControl />
    </Callout>
  )
}
