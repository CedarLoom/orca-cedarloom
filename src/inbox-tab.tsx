// The Inbox tab: open owner steps from `cedarloom todo --json` and active jobs with status
// `needs-you` from `cedarloom overview --json --since 1m`. Untrusted text goes into text props only.
import { Badge, Callout, EmptyState, List, ListItem, Row, Stack, Text } from 'orca'
import { openOnGitHub, parseRepoRef } from './github-links'
import { inboxOf, type Snapshot, type TodoStep, type WorkFailure } from './protocol'
import { CedarloomFailure, JobItem } from './work-tab'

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
  const { steps, needsYou, count, partial } = inboxOf(state)
  return (
    <Stack gap="md">
      {partial ? <InboxNotices state={state} /> : null}
      {count === 0 && !partial && state.status === 'ok' ? (
        <EmptyState
          icon="check"
          title="Nothing needs your attention"
          description="No open todo steps or jobs waiting for you."
        />
      ) : null}
      {count > 0 ? (
        <List label="Inbox">
          {needsYou.map((job) => <JobItem job={job} />)}
          {steps.map((step) => <TodoItem step={step} />)}
        </List>
      ) : null}
    </Stack>
  )
}
