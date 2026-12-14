// The Inbox tab: open owner steps from `cedarloom todo --json` and active jobs with status
// `needs-you` from `cedarloom overview --json --since 1m`. Untrusted text goes into text props only.
import { Badge, Callout, EmptyState, List, ListItem, RelativeTime, Row, Stack, Text } from 'orca'
import { isRepoName, openOnGitHub, parseRepoRef } from './github-links'
import { inboxOf, type Snapshot, type TodoStep, type WorkFailure, type WorkJob } from './protocol'
import { CedarloomFailure } from './work-tab'

function TodoFailure(props: { failure: WorkFailure }) {
  if (props.failure.code === 'too_old') {
    return (
      <Callout tone="warning" title="Update CedarLoom">
        Update the CedarLoom command line with cedarloom update to list todo steps.
      </Callout>
    )
  }
  return <CedarloomFailure failure={props.failure} />
}

function InboxNotices(props: { state: Snapshot }) {
  const { todo, todoPartial, jobs } = props.state
  const sameMissing = !Array.isArray(todo) && !Array.isArray(jobs) && todo.code === 'cedarloom-missing' && jobs.code === 'cedarloom-missing'
  return (
    <Stack gap="sm">
      {Array.isArray(todo) ? null : <TodoFailure failure={todo} />}
      {Array.isArray(todo) && todoPartial ? (
        <Callout tone="warning" title="Inbox may be short">
          Run cedarloom todo in a terminal to see which steps could not be read.
        </Callout>
      ) : null}
      {Array.isArray(jobs) || sameMissing ? null : <CedarloomFailure failure={jobs} />}
    </Stack>
  )
}

function NeedsYouItem(props: { job: WorkJob }) {
  const { job } = props
  const items = job.numbers.map((n) => `#${n}`).join(', ')
  const refText = items === '' ? job.repo : `${job.repo} ${items}`
  const firstNumber = job.numbers[0]
  const canOpen = firstNumber !== undefined && isRepoName(job.repo)
  const linkProps = canOpen ? { icon: 'open-external' as const, onPress: () => openOnGitHub(job.repo, 'issues', firstNumber) } : {}
  return (
    <ListItem title={job.titles.filter((t) => t !== '').join('; ') || refText} description={`${job.kind}, ${refText}`} {...linkProps}>
      <Row gap="xs" wrap>
        <Badge tone="warning">needs-you</Badge>
        {job.sessionProvider === '' ? null : <Badge tone="neutral">{job.sessionProvider}</Badge>}
        {job.started === null ? null : <Text muted size="xs">Started <RelativeTime at={job.started} /></Text>}
      </Row>
    </ListItem>
  )
}

function TodoItem(props: { step: TodoStep }) {
  const { step } = props
  const ref = parseRepoRef(step.target)
  const linkKind = step.kind === 'merge' || step.kind === 'needs-owner' ? 'pull' : 'issues'
  const command = step.command === null ? null : step.command.join(' ')
  const descProps = step.target === '' ? {} : { description: step.target }
  const linkProps = ref === null ? {} : { icon: 'open-external' as const, onPress: () => openOnGitHub(ref.repo, linkKind, ref.number) }
  return (
    <ListItem title={step.reason} {...descProps} {...linkProps}>
      <Row gap="xs" wrap>
        <Badge tone={step.kind === 'merge' ? 'success' : 'warning'}>{step.kind}</Badge>
        {command === null ? null : <Text muted size="xs">{`Run: ${command}`}</Text>}
      </Row>
    </ListItem>
  )
}

export function InboxTab(props: { state: Snapshot }) {
  const { state } = props
  const { steps, needsYou, count } = inboxOf(state)
  const hasNotices = !Array.isArray(state.todo) || !Array.isArray(state.jobs) || state.todoPartial
  const allLoaded = state.status === 'ok' && Array.isArray(state.todo) && Array.isArray(state.jobs)
  return (
    <Stack gap="md">
      {hasNotices ? <InboxNotices state={state} /> : null}
      {count === 0 && allLoaded ? (
        <EmptyState
          icon="check"
          title="Nothing needs your attention"
          description="No open todo steps or jobs waiting for you."
        />
      ) : null}
      {count > 0 ? (
        <List label="Inbox">
          {needsYou.map((job) => <NeedsYouItem job={job} />)}
          {steps.map((step) => <TodoItem step={step} />)}
        </List>
      ) : null}
    </Stack>
  )
}
