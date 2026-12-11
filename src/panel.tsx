// The CedarLoom panel: an Inbox tab and a Runs tab over the snapshot the worker reads with gh for
// the repositories of `cedarloom watch list`,
// a Work tab over the local watcher (src/work-tab.tsx), and a Maintenance tab that runs Claude
// Code's doctors and `cedarloom doctor`.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Callout,
  EmptyState,
  IconButton,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext
} from 'orca'
import { errorCode } from './host-errors'
import { InboxTab } from './inbox-tab'
import { MaintenanceTab } from './maintenance-tab'
import type { Snapshot } from './protocol'
import { RunsTab } from './runs-tab'
import { CedarloomFailure, loadWork, WorkTab } from './work-tab'

const snapshot = atom<Snapshot>({ status: 'not-loaded', refreshedAt: null, watchFailure: null, ignored: [], inbox: [], runs: [], failures: [] })
const refreshing = atom(false)
/** The code of the last failed request, if the worker could not answer at all. */
const requestError = atom<string | null>(null)
/** In the plugin's storage, so the status bar item's command can pick the Inbox tab. */
const tab = atom('tab', 'inbox', { persist: 'storage' })

/** The snapshot, and the watcher's work while the Work tab shows. */
function refreshAll(): void {
  void refreshNow()
  if (read(tab) === 'work') void loadWork()
}

async function refreshNow(): Promise<void> {
  set(refreshing, true)
  try {
    set(snapshot, await plugin.request('cedarloom.refresh', undefined, { timeoutMs: 120_000 }))
    set(requestError, null)
  } catch (error: unknown) {
    set(requestError, errorCode(error))
  } finally {
    set(refreshing, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('cedarloom.updated', (next) => {
      set(snapshot, next)
      set(requestError, null)
    })
  )
  // The last snapshot shows at once; the refresh below replaces it.
  void plugin.request('cedarloom.snapshot').then(
    (last) => {
      if (read(snapshot).refreshedAt === null) set(snapshot, last)
    },
    (error: unknown) => set(requestError, errorCode(error))
  )
  refreshAll()
}

function selectTab(value: string): void {
  set(tab, value)
  if (value === 'work') void loadWork()
}

function Header(props: { state: Snapshot }) {
  const busy = read(refreshing)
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

const NOT_READY: Partial<Record<Snapshot['status'], { tone: 'danger' | 'warning'; title: string; text: string }>> = {
  'gh-missing': { tone: 'danger', title: 'GitHub CLI not found', text: 'Install gh, sign in with gh auth login, then refresh.' },
  'signed-out': { tone: 'warning', title: 'GitHub CLI signed out', text: 'Run gh auth login in a terminal, then refresh.' },
  'rate-limited': { tone: 'warning', title: 'GitHub rate limit reached', text: 'GitHub resets the limit within an hour: refresh again after that.' }
}

function Notices(props: { state: Snapshot }) {
  const { state } = props
  const error = read(requestError)
  const notReady = NOT_READY[state.status]
  return (
    <Stack gap="sm">
      {error === null ? null : <Callout tone="danger" title="Refresh failed">{`Error code: ${error}`}</Callout>}
      {notReady === undefined ? null : <Callout tone={notReady.tone} title={notReady.title}>{notReady.text}</Callout>}
      {state.status === 'ok' && state.watchFailure !== null ? (
        <Callout tone="warning" title="Watch list may be short">Run cedarloom watch list in a terminal to see which repositories it could not list.</Callout>
      ) : null}
      {state.ignored.length === 0 ? null : (
        <Callout tone="warning" title="Repositories not read">{`After the first 20 watched, or not an owner/name: ${state.ignored.join(', ')}`}</Callout>
      )}
      {state.failures.length === 0 ? null : (
        <Callout tone="danger" title="Incomplete reads">
          {state.failures.map((f) => `${f.repo} (${f.part}): ${f.code}`).join('\n')}
        </Callout>
      )}
    </Stack>
  )
}

/** Without the watch list, the Inbox and Runs tabs say why, as the Work tab does. */
const hasTabs = (state: Snapshot): boolean => state.status === 'ok' || state.status === 'cedarloom-failed'

function Body(props: { state: Snapshot }) {
  const { state } = props
  if (state.status === 'no-repos') {
    return (
      <EmptyState
        icon="terminal"
        title="No repositories watched"
        description="Watch one with cedarloom watch add owner/name in a terminal, then press Refresh."
      />
    )
  }
  if (state.status === 'not-loaded') return read(refreshing) ? <Spinner label="Loading" /> : null
  if (!hasTabs(state)) return null
  const failure = state.status === 'cedarloom-failed' ? state.watchFailure : null
  return (
    <Tabs label="CedarLoom views" value={read(tab)} onChange={selectTab}>
      <Tab value="inbox" label={failure === null ? `Inbox (${state.inbox.length})` : 'Inbox'} icon="bell">
        {failure === null ? <InboxTab items={state.inbox} /> : <CedarloomFailure failure={failure} />}
      </Tab>
      <Tab value="runs" label="Runs" icon="activity">
        {failure === null ? <RunsTab runs={state.runs} /> : <CedarloomFailure failure={failure} />}
      </Tab>
      <Tab value="work" label="Work" icon="agent">
        <WorkTab />
      </Tab>
      <Tab value="maintenance" label="Maintenance" icon="wrench">
        <MaintenanceTab />
      </Tab>
    </Tabs>
  )
}

export default function Panel() {
  const state = read(snapshot)
  return (
    <Stack gap="md">
      <Header state={state} />
      <Notices state={state} />
      <Body state={state} />
      {/* The doctors need no GitHub: without the tabs they show here. */}
      {hasTabs(state) || state.status === 'not-loaded' ? null : <MaintenanceTab />}
    </Stack>
  )
}
