// The Work tab: what this machine's CedarLoom watcher runs, waits for and holds, its account usage, start order and
// last finished tasks, from `cedarloom overview --json --since 1m`, `cedarloom run list --json`, `cedarloom queue
// --json`, `cedarloom tasks --json --since 30d` and `cedarloom usage --json`. Read when the tab opens and on Refresh.
import { atom, Badge, Callout, Heading, List, ListItem, plugin, read, RelativeTime, Row, set, Stack, Text, type OrcaNode } from 'orca'
import { gitHubOpener, parseRepoRef, type LinkKind } from './github-links'
import { errorCode } from './host-errors'
import { CLI_CONTRACT, type GitHubLinks, type TokenUse, type UsageWindow, type Work, type WorkAccount, type WorkFailure, type WorkHold, type WorkJob, type WorkRun, type WorkStart, type WorkTask } from './protocol'
import { showUsage } from './settings'
import { UpdateControl } from './update-control'

type WorkView = { loading: boolean; work: Work | null; error: string | null }

const view = atom<WorkView>({ loading: false, work: null, error: null })

export function isWorkLoading(): boolean {
  return read(view).loading
}

export function resetWorkState(): void {
  set(view, { loading: false, work: null, error: null })
}

export async function loadWork(): Promise<void> {
  if (read(view).loading) return
  const usage = read(showUsage)
  set(view, { ...read(view), loading: true })
  try {
    set(view, { loading: false, work: await plugin.request('cedarloom.work', { usage }, { timeoutMs: 120_000 }), error: null })
  } catch (error: unknown) {
    set(view, { ...read(view), loading: false, error: errorCode(error) })
    return
  }
  // Show usage was switched on while a read without it ran.
  if (!usage && read(showUsage)) await loadWork()
}

const READS = `${CLI_CONTRACT.oldest} to ${CLI_CONTRACT.newest}`

export function isNewerContract(contract: string | null): boolean {
  return contract !== null && Number(contract.split('.')[0]) > CLI_CONTRACT.newest
}

/** The JSON contract the CLI prints (null: none) does not fit those this panel reads. */
function ContractFailure(props: { contract: string | null }) {
  const { contract } = props
  if (isNewerContract(contract)) {
    return (
      <Callout tone="warning" title="Update this panel">
        <Stack gap="xs">
          <Text size="xs">{`The CedarLoom command line prints JSON contract ${contract}, newer than the contracts ${READS} this panel reads. Update the CedarLoom Orca plugin, then press Refresh.`}</Text>
          <UpdateControl />
        </Stack>
      </Callout>
    )
  }
  return (
    <Callout tone="warning" title="Update CedarLoom">
      {`This panel reads the JSON contracts ${READS} of the CedarLoom command line, which prints ${contract === null ? 'no contract' : `contract ${contract}`}. Update it with cedarloom update, then press Refresh.`}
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

const thousands = (n: number): string => (n < 1000 ? String(n) : `${Math.round(n / 1000)}k`)

/** As `cedarloom list` prints it: `tokens 152k of 2000k`, `?` before a read, without `of` when uncapped. */
function tokenLine({ used, cap }: TokenUse): string {
  return `tokens ${used === null ? '?' : thousands(used)}${cap === null ? '' : ` of ${thousands(cap)}`}`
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
        {job.tokens === null || !read(showUsage) ? null : <Text muted size="xs">{tokenLine(job.tokens)}</Text>}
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

const refText = (issue: number | null, pr: number | null): string =>
  [issue === null ? '' : `issue #${issue}`, pr === null ? '' : `pull request #${pr}`].filter((r) => r !== '').join(', ')

// A run opens its pull request, else its issue; an outside tracker's issue number is no GitHub issue.
function runOpenProps(run: WorkRun, github: GitHubLinks) {
  let open: (() => Promise<void>) | null = null
  if (run.pr !== null) open = gitHubOpener(github, run.repo, 'pull', run.pr)
  else if (run.issue !== null && run.tracker === null) open = gitHubOpener(github, run.repo, 'issues', run.issue)
  return open === null ? {} : { onPress: open }
}

function RunState(props: { run: WorkRun }) {
  const { waiting, step } = props.run
  if (waiting === null) {
    return (
      <Row>
        <Badge tone="neutral">{step === null ? 'between steps' : 'running'}</Badge>
      </Row>
    )
  }
  return (
    <Row gap="xs" wrap>
      <Badge tone="warning">{waiting.kind === 'hold' ? 'held' : `waits: ${waiting.kind}`}</Badge>
      <Text muted size="xs">{waiting.reason}</Text>
    </Row>
  )
}

function RunItem(props: { run: WorkRun; github: GitHubLinks }) {
  const { run, github } = props
  const title = `${run.repo} ${refText(run.issue, run.pr)}`.trim() || run.runId
  return (
    <ListItem title={title} description={run.step === null ? 'no step running' : `step ${run.step}`} {...runOpenProps(run, github)}>
      <RunState run={run} />
    </ListItem>
  )
}

// A window this close below its line, or past it, shows in the warning color: the watcher holds starts at the line.
const NEAR_LINE_POINTS = 10

function WindowText(props: { name: string; window: UsageWindow }) {
  const { pct, line, resetsAt } = props.window
  const color = pct >= line - NEAR_LINE_POINTS ? { tone: 'warning' as const } : { muted: true }
  return (
    <Text size="xs" {...color}>
      {`${props.name} ${Math.round(pct)}% used, line ${line}%${resetsAt === null ? '' : ', resets '}`}
      {resetsAt === null ? null : <RelativeTime at={resetsAt} />}
    </Text>
  )
}

function AccountItem(props: { account: WorkAccount }) {
  const { account } = props
  return (
    <ListItem title={`${account.agent} account ${account.account}`}>
      <Stack gap="xs">
        <WindowText name="5-hour" window={account.fiveHour} />
        <WindowText name="7-day" window={account.sevenDay} />
        <Text muted size="xs">Read <RelativeTime at={account.readAt} /></Text>
      </Stack>
    </ListItem>
  )
}

function TaskItem(props: { task: WorkTask; github: GitHubLinks }) {
  const { task } = props
  const refs = refText(task.issue, task.pr)
  const toMerge = task.toMerge === null ? '' : `, ${(task.toMerge / 3_600_000).toFixed(1)} h to merge`
  const score = task.score === null ? '' : `, score ${task.score}`
  const tokens = task.tokens === null || !read(showUsage) ? '' : `, tokens ${thousands(task.tokens)}`
  // A task that ended without a pull request opens its issue; one with neither, or one GitHub does not serve, as an outside tracker's, opens nothing.
  const [kind, number] = task.pr === null ? (['issues', task.tracker === null ? task.issue : null] as const) : (['pull', task.pr] as const)
  const open = number === null ? null : gitHubOpener(props.github, task.repo, kind, number)
  return (
    <ListItem title={`${task.repo} ${refs}`.trimEnd()} description={`${task.outcome}${score}${toMerge}${tokens}`} disabled={open === null} {...(open === null ? {} : { onPress: open })}>
      <Text muted size="xs">Finished <RelativeTime at={task.ended} /></Text>
    </ListItem>
  )
}

/** A section read on its own: its rows, or why its read failed. */
function ReadSection<T>(props: { title: string; empty: string; rows: T[] | WorkFailure; row: (item: T) => OrcaNode }) {
  const { rows } = props
  return Array.isArray(rows) ? <Section title={props.title} empty={props.empty}>{rows.map(props.row)}</Section> : <CedarloomFailure failure={rows} />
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
      <ReadSection title="Runs" empty="No flow run is open." rows={work.runs} row={(run) => <RunItem run={run} github={github} />} />
      {work.unreadableRuns === 0 ? null : <Text tone="warning" size="xs">{`Runs that could not be read: ${work.unreadableRuns}. Run cedarloom run list to see why.`}</Text>}
      <Section title="In progress" empty="No job runs.">{work.jobs.map((job) => <JobItem job={job} github={github} />)}</Section>
      <Section title="Held" empty="Nothing is held.">{work.held.map((hold) => <HoldItem hold={hold} github={github} />)}</Section>
      {work.accounts === null || !read(showUsage) ? null : (
        <ReadSection title="Accounts" empty="The watcher has no usage reading yet." rows={work.accounts} row={(account) => <AccountItem account={account} />} />
      )}
      <Section title="Start order" empty="Nothing waits to start.">
        {work.starts.map((start, i) => <StartItem start={start} position={i + 1} github={github} />)}
      </Section>
      {work.unreached.length === 0 ? null : (
        <Section title="Queued, not reached by the last poll" empty="">
          {work.unreached.map((at) => <ListItem title={at} {...openProps(at, github, 'issues')} />)}
        </Section>
      )}
      <ReadSection title="Recently finished" empty="No task finished in the last 30 days." rows={work.finished} row={(task) => <TaskItem task={task} github={github} />} />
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
