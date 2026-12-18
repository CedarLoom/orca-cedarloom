// The Work tab: what this machine's CedarLoom watcher runs and holds, its start order and its last
// finished tasks, from `cedarloom overview --json --since 1m`, `cedarloom queue --json` and
// `cedarloom tasks --json --since 30d`. Read when the tab opens and on Refresh.
import { atom, Badge, Callout, Heading, List, ListItem, plugin, read, RelativeTime, Row, set, Stack, Text, type OrcaNode } from 'orca'
import { gitHubOpener, parseRepoRef, type LinkKind } from './github-links'
import { errorCode } from './host-errors'
import { CLI_CONTRACT, type GitHubLinks, type Work, type WorkFailure, type WorkHold, type WorkJob, type WorkStart, type WorkTask } from './protocol'

type WorkView = { loading: boolean; work: Work | null; error: string | null }

const view = atom<WorkView>({ loading: false, work: null, error: null })

export function isWorkLoading(): boolean {
  return read(view).loading
}

export async function loadWork(): Promise<void> {
  if (read(view).loading) return
  set(view, { ...read(view), loading: true })
  try {
    set(view, { loading: false, work: await plugin.request('cedarloom.work', undefined, { timeoutMs: 120_000 }), error: null })
  } catch (error: unknown) {
    set(view, { ...read(view), loading: false, error: errorCode(error) })
  }
}

const READS = CLI_CONTRACT.majors.map((major) => `${major}.${CLI_CONTRACT.minor}`).join(' or ')
const NEWEST = Math.max(...CLI_CONTRACT.majors)

/** The JSON contract the CLI prints (null: none) does not fit the one this panel reads. */
function ContractFailure(props: { contract: string | null }) {
  const { contract } = props
  if (contract !== null && Number(contract.split('.')[0]) > NEWEST) {
    return (
      <Callout tone="warning" title="Update this panel">
        {`The CedarLoom command line prints JSON contract ${contract}, newer than the contracts ${READS} this panel reads. Update the CedarLoom Orca plugin, then press Refresh.`}
      </Callout>
    )
  }
  return (
    <Callout tone="warning" title="Update CedarLoom">
      {`This panel reads JSON contract ${READS}, or a later minor of either, of the CedarLoom command line, which prints ${contract === null ? 'no contract' : `contract ${contract}`}. Update it with cedarloom update, then press Refresh.`}
    </Callout>
  )
}

/** Why a `cedarloom` read failed; the Inbox tab shows it too. */
export function CedarloomFailure(props: { failure: WorkFailure }) {
  const { command, code, exitStatus, contract = null, message = '' } = props.failure
  if (code === 'contract') return <ContractFailure contract={contract} />
  if (code === 'cedarloom-missing') {
    return (
      <Callout tone="warning" title="CedarLoom command line not found">
        Install it with npm install --global @cedarloom/cli, then press Refresh.
      </Callout>
    )
  }
  if (command === 'capabilities') {
    return (
      <Callout tone="warning" title="cedarloom capabilities failed">
        {`${message === '' ? '' : `${message} `}Error code: ${code}. Run cedarloom update, which brings the command line and its plugin to one version, or cedarloom doctor to see why, then press Refresh.`}
      </Callout>
    )
  }
  return <Callout tone="danger" title={`cedarloom ${command} failed`}>{`Error code: ${code}. Exit status: ${exitStatus ?? 'none'}.`}</Callout>
}

let focusPress = 0

async function pressJob(workspaceId: string, open: (() => Promise<void>) | null): Promise<void> {
  const press = ++focusPress
  try {
    const { focused } = await plugin.request('cedarloom.focusTerminal', { workspaceId })
    if (focused || press !== focusPress) return
  } catch {
    if (press !== focusPress) return
  }
  await open?.()
}

function jobActionProps(job: WorkJob, github: GitHubLinks) {
  const firstNumber = job.numbers[0]
  const open = firstNumber === undefined ? null : gitHubOpener(github, job.repo, 'issue-or-pull', firstNumber)
  if (job.workspaceId !== null) {
    const { workspaceId } = job
    return { icon: 'terminal' as const, onPress: () => pressJob(workspaceId, open) }
  }
  return open === null ? {} : { icon: 'open-external' as const, onPress: open }
}

export function JobItem(props: { job: WorkJob; github: GitHubLinks }) {
  const { job, github } = props
  const items = job.numbers.map((n) => `#${n}`).join(', ')
  const refText = items === '' ? job.repo : `${job.repo} ${items}`
  return (
    <ListItem title={job.titles.filter((t) => t !== '').join('; ') || refText} description={`${job.kind}, ${refText}`} {...jobActionProps(job, github)}>
      <Row gap="xs" wrap>
        {job.status === 'needs-you' ? <Badge tone="warning">needs-you</Badge> : null}
        {job.sessionProvider === '' ? null : <Badge tone="neutral">{job.sessionProvider}</Badge>}
        {job.started === null ? null : <Text muted size="xs">Started <RelativeTime at={job.started} /></Text>}
      </Row>
    </ListItem>
  )
}

/** A row opens `at` on GitHub only when it names an issue or pull request of `kind` and the CLI reads it there; another is no button. */
function openProps(at: string, github: GitHubLinks, kind: LinkKind) {
  const ref = parseRepoRef(at)
  const open = ref === null ? null : gitHubOpener(github, ref.repo, kind, ref.number)
  return open === null ? {} : { onPress: open }
}

function HoldItem(props: { hold: WorkHold; github: GitHubLinks }) {
  const { hold } = props
  return (
    <ListItem title={hold.reason} description={hold.at} {...openProps(hold.at, props.github, 'issue-or-pull')}>
      {hold.time === null ? null : <Text muted size="xs">Since <RelativeTime at={hold.time} /></Text>}
    </ListItem>
  )
}

// Every non-alert start with a number opens it: ready and red are issues, follow-up is a pull request, and any other class needs both providers.
function startOpenProps(workClass: string, at: string, github: GitHubLinks) {
  if (workClass === 'alert') return {}
  if (workClass === 'ready' || workClass === 'red') return openProps(at, github, 'issues')
  if (workClass === 'follow-up') return openProps(at, github, 'pull')
  return openProps(at, github, 'issue-or-pull')
}

function StartItem(props: { start: WorkStart; position: number; github: GitHubLinks }) {
  const { start } = props
  const at = start.number === null ? start.repo : `${start.repo}#${start.number}`
  return (
    <ListItem title={start.title} description={`${props.position}. ${at}, ${start.class}, ${start.source}, ${start.priority} priority`} {...startOpenProps(start.class, at, props.github)}>
      <Text muted size="xs">{start.held ?? 'Started'}</Text>
    </ListItem>
  )
}

function TaskItem(props: { task: WorkTask; github: GitHubLinks }) {
  const { task } = props
  const refs = [task.issue === null ? '' : `issue #${task.issue}`, task.pr === null ? '' : `pull request #${task.pr}`].filter((r) => r !== '').join(', ')
  const toMerge = task.toMerge === null ? '' : `, ${(task.toMerge / 3_600_000).toFixed(1)} h to merge`
  // A task that ended without a pull request opens its issue; one with neither, or one GitHub does not serve, opens nothing.
  const [kind, number] = task.pr === null ? (['issues', task.issue] as const) : (['pull', task.pr] as const)
  const open = number === null ? null : gitHubOpener(props.github, task.repo, kind, number)
  return (
    <ListItem title={`${task.repo} ${refs}`.trimEnd()} description={`${task.outcome}, score ${task.score}${toMerge}`} disabled={open === null} {...(open === null ? {} : { onPress: open })}>
      <Text muted size="xs">Finished <RelativeTime at={task.ended} /></Text>
    </ListItem>
  )
}

function Finished(props: { finished: WorkTask[] | WorkFailure; github: GitHubLinks }) {
  const { finished, github } = props
  if (Array.isArray(finished)) {
    return <Section title="Recently finished" empty="No task finished in the last 30 days.">{finished.map((task) => <TaskItem task={task} github={github} />)}</Section>
  }
  return <CedarloomFailure failure={finished} />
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
  const { github } = work
  return (
    <Stack gap="md">
      {work.watcherRunning ? null : <Callout tone="warning" title="Watcher not running">Start it with cedarloom start in a terminal.</Callout>}
      <Section title="In progress" empty="No job runs.">{work.jobs.map((job) => <JobItem job={job} github={github} />)}</Section>
      <Section title="Held" empty="Nothing is held.">{work.held.map((hold) => <HoldItem hold={hold} github={github} />)}</Section>
      <Section title="Start order" empty="Nothing waits to start.">
        {work.starts.map((start, i) => <StartItem start={start} position={i + 1} github={github} />)}
      </Section>
      {work.unreached.length === 0 ? null : (
        <Section title="Queued, not reached by the last poll" empty="">
          {work.unreached.map((at) => <ListItem title={at} {...openProps(at, github, 'issues')} />)}
        </Section>
      )}
      <Finished finished={work.finished} github={github} />
    </Stack>
  )
}

function WorkContent(props: { work: Work }) {
  return props.work.failure === null ? <WorkLists work={props.work} /> : <CedarloomFailure failure={props.work.failure} />
}

export function WorkTab() {
  const { work, error } = read(view)
  if (work === null && error === null) return null
  return (
    <Stack gap="md">
      {error === null ? null : <Callout tone="danger" title="Request failed">{`Error code: ${error}`}</Callout>}
      {work === null ? null : <WorkContent work={work} />}
    </Stack>
  )
}
