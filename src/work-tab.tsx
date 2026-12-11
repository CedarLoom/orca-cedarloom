// The Work tab: what this machine's CedarLoom watcher runs and holds, and its start order, from
// `cedarloom overview --json` and `cedarloom queue --json`. Read when the tab opens and on Refresh.
import { atom, Badge, Callout, Heading, List, ListItem, plugin, read, RelativeTime, Row, set, Spinner, Stack, Text, type OrcaNode } from 'orca'
import { openOnGitHub } from './github-links'
import { errorCode } from './host-errors'
import type { Work, WorkFailure, WorkHold, WorkJob, WorkStart } from './protocol'

type WorkView = { loading: boolean; work: Work | null; error: string | null }

const view = atom<WorkView>({ loading: false, work: null, error: null })

export async function loadWork(): Promise<void> {
  if (read(view).loading) return
  set(view, { ...read(view), loading: true })
  try {
    // The overview reads GitHub once through gh; it takes seconds, not minutes.
    set(view, { loading: false, work: await plugin.request('cedarloom.work', undefined, { timeoutMs: 120_000 }), error: null })
  } catch (error: unknown) {
    set(view, { loading: false, work: null, error: errorCode(error) })
  }
}

/** Opens `owner/repo#n` on GitHub; another log key opens nothing. */
function openKey(key: string): Promise<void> | undefined {
  const match = /^([^#\s]+)#(\d+)$/.exec(key)
  return match?.[1] === undefined ? undefined : openOnGitHub(match[1], 'issues', Number(match[2]))
}

/** Why a `cedarloom` read failed; the Inbox and Runs tabs show it too. */
export function CedarloomFailure(props: { failure: WorkFailure }) {
  const { command, code, exitStatus } = props.failure
  if (code === 'cedarloom-missing') {
    return (
      <Callout tone="warning" title="CedarLoom command line not found">
        Install it with npm install --global @cedarloom/cli, then press Refresh.
      </Callout>
    )
  }
  return <Callout tone="danger" title={`cedarloom ${command} failed`}>{`Error code: ${code}. Exit status: ${exitStatus ?? 'none'}.`}</Callout>
}

function JobItem(props: { job: WorkJob }) {
  const { job } = props
  const items = job.numbers.map((n) => `#${n}`).join(', ')
  return (
    <ListItem title={job.titles.filter((t) => t !== '').join('; ') || `${job.repo} ${items}`} description={`${job.kind}, ${job.repo} ${items}`} onPress={() => openOnGitHub(job.repo, 'issues', job.numbers[0] ?? 0)}>
      <Row gap="xs" wrap>
        {job.runtime === '' ? null : <Badge tone="neutral">{job.runtime}</Badge>}
        {job.started === null ? null : <Text muted size="xs">Started <RelativeTime at={job.started} /></Text>}
      </Row>
    </ListItem>
  )
}

function HoldItem(props: { hold: WorkHold }) {
  const { hold } = props
  return (
    <ListItem title={hold.reason} description={hold.at} onPress={() => openKey(hold.at)}>
      {hold.time === null ? null : <Text muted size="xs">Since <RelativeTime at={hold.time} /></Text>}
    </ListItem>
  )
}

function StartItem(props: { start: WorkStart; position: number }) {
  const { start } = props
  const at = start.number === null ? start.repo : `${start.repo}#${start.number}`
  return (
    <ListItem title={start.title} description={`${props.position}. ${at}, ${start.class}, ${start.source}, ${start.priority} priority`} onPress={() => openKey(at)}>
      <Text muted size="xs">{start.held ?? 'Started'}</Text>
    </ListItem>
  )
}

function Section(props: { title: string; empty: string; children: OrcaNode[] }) {
  return (
    <Stack gap="xs">
      <Heading level={3}>{`${props.title} (${props.children.length})`}</Heading>
      {props.children.length === 0 ? <Text muted size="xs">{props.empty}</Text> : <List label={props.title}>{props.children}</List>}
    </Stack>
  )
}

function WorkLists(props: { work: Work }) {
  const { work } = props
  return (
    <Stack gap="md">
      {work.watcherRunning ? null : <Callout tone="warning" title="Watcher not running">Start it with cedarloom start in a terminal.</Callout>}
      <Section title="In progress" empty="No job runs.">{work.jobs.map((job) => <JobItem job={job} />)}</Section>
      <Section title="Held" empty="Nothing is held.">{work.held.map((hold) => <HoldItem hold={hold} />)}</Section>
      <Section title="Start order" empty="Nothing waits to start.">
        {work.starts.map((start, i) => <StartItem start={start} position={i + 1} />)}
      </Section>
      {work.unreached.length === 0 ? null : (
        <Section title="Queued, not reached by the last poll" empty="">
          {work.unreached.map((at) => <ListItem title={at} onPress={() => openKey(at)} />)}
        </Section>
      )}
    </Stack>
  )
}

export function WorkTab() {
  const { loading, work, error } = read(view)
  if (loading) return <Spinner label="Reading the watcher" />
  if (error !== null) return <Callout tone="danger" title="Request failed">{`Error code: ${error}`}</Callout>
  if (work === null) return null
  return work.failure === null ? <WorkLists work={work} /> : <CedarloomFailure failure={work.failure} />
}
