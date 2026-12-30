// The CedarLoom panel: an Inbox tab backed by `cedarloom todo --json` and `cedarloom overview
// --json --since 1m`, a Work tab over the local watcher (src/work-tab.tsx), the newer release notice and the two
// switches (src/settings.tsx).
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Callout,
  IconButton,
  plugin,
  read,
  RelativeTime,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  type PanelContext
} from 'orca'
import { errorCode } from './host-errors'
import { InboxTab, reconcileInboxAnswerState, resetInboxAnswerState } from './inbox-tab'
import { emptySnapshot, inboxOf, type Snapshot } from './protocol'
import { checkForUpdates, showUsage } from './settings'
import { panelUpdate, ReleaseNotice, resetUpdateState, UpdateControl } from './update-control'
import { isWorkLoading, loadWork, READS, resetWorkState, WorkTab } from './work-tab'

const snapshot = atom<Snapshot>(emptySnapshot())
const refreshing = atom(false)
/** The code of the last failed request, if the worker could not answer at all. */
const requestError = atom<string | null>(null)
/** In the plugin's storage, so the status bar item's command can pick the Inbox tab. */
const tab = atom('tab', 'inbox', { persist: 'storage' })

const activeTab = (): 'inbox' | 'work' => (read(tab) === 'work' ? 'work' : 'inbox')

function show(next: Snapshot): void {
  set(snapshot, next)
  set(panelUpdate, next.update)
  reconcileInboxAnswerState(next)
}

/** The snapshot, and the watcher's work while the Work tab shows. */
function refreshAll(): void {
  void refreshNow()
  if (activeTab() === 'work') void loadWork()
}

async function refreshNow(): Promise<void> {
  if (read(refreshing)) return
  set(refreshing, true)
  try {
    show(await plugin.request('cedarloom.refresh', undefined, { timeoutMs: 120_000 }))
    set(requestError, null)
  } catch (error: unknown) {
    set(requestError, errorCode(error))
  } finally {
    set(refreshing, false)
  }
}

export function setup(ctx: PanelContext): void {
  resetInboxAnswerState()
  resetUpdateState()
  resetWorkState()
  ctx.subscriptions.push(
    { dispose: resetInboxAnswerState },
    plugin.on('cedarloom.updated', (next) => {
      show(next)
      set(requestError, null)
    })
  )
  // The last snapshot shows at once; the refresh below replaces it.
  void plugin.request('cedarloom.snapshot').then(
    (last) => {
      if (read(snapshot).refreshedAt === null) show(last)
    },
    // A refresh that already answered shows its fresher state, not this failure.
    (error: unknown) => {
      if (read(snapshot).refreshedAt === null) set(requestError, errorCode(error))
    }
  )
  refreshAll()
}

function selectTab(value: string): void {
  const next = value === 'work' ? 'work' : 'inbox'
  set(tab, next)
  if (next === 'work') void loadWork()
}

function Header(props: { state: Snapshot }) {
  const busy = read(refreshing) || isWorkLoading()
  return (
    <Row justify="between" align="center">
      {busy ? <Spinner label="Refreshing" /> : <Updated at={props.state.refreshedAt} />}
      <IconButton icon="refresh" label="Refresh" disabled={busy} onPress={refreshAll} />
    </Row>
  )
}

function Updated(props: { at: number | null }) {
  if (props.at === null) return <Text muted size="xs">Not refreshed yet</Text>
  return <Text muted size="xs">Updated <RelativeTime at={props.at} /></Text>
}

function inboxLabel(state: Snapshot): string {
  if (state.status !== 'ok') return 'Inbox'
  const { count, partial } = inboxOf(state)
  return `Inbox (${partial ? `${count}?` : count})`
}

function Body(props: { state: Snapshot }) {
  const { state } = props
  if (state.status === 'not-loaded') return null
  return (
    <Tabs label="CedarLoom views" value={activeTab()} onChange={selectTab}>
      <Tab value="inbox" label={inboxLabel(state)} icon="bell">
        <InboxTab state={state} />
      </Tab>
      <Tab value="work" label="Work" icon="agent">
        <WorkTab />
      </Tab>
    </Tabs>
  )
}

function toggleUsage(on: boolean): void {
  set(showUsage, on)
  if (on && activeTab() === 'work') void loadWork()
}

function toggleUpdateCheck(on: boolean): void {
  set(checkForUpdates, on)
  if (on) void refreshNow()
}

function Settings() {
  return (
    <Stack gap="xs">
      <Separator />
      <Switch label="Show usage" checked={read(showUsage)} onChange={toggleUsage} />
      <Switch label="Check for updates" checked={read(checkForUpdates)} onChange={toggleUpdateCheck} />
    </Stack>
  )
}

/** Over both tabs: the command line prints a newer JSON contract than those this panel was tested with. */
function NewerNotice(props: { contract: string }) {
  return (
    <Callout tone="warning" title="CedarLoom is newer than this panel was tested with">
      <Stack gap="xs">
        <Text size="xs">{`The command line prints JSON contract ${props.contract}, and this panel was tested with ${READS}. Rows may be missing or wrong, and questions have no answer buttons here. Update the panel once a release reads it.`}</Text>
        <UpdateControl />
      </Stack>
    </Callout>
  )
}

export default function Panel() {
  const state = read(snapshot)
  const error = read(requestError)
  return (
    <Stack gap="md">
      <Header state={state} />
      {error === null ? null : <Callout tone="danger" title="Refresh failed">{`Error code: ${error}`}</Callout>}
      {state.newerContract === null ? null : <NewerNotice contract={state.newerContract} />}
      <Body state={state} />
      {state.status === 'not-loaded' ? null : <Settings />}
      {/* The newer notice holds the Update button already. */}
      {state.newerContract === null ? <ReleaseNotice /> : null}
    </Stack>
  )
}
