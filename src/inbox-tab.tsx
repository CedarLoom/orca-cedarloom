// The Inbox tab: open owner steps from `cedarloom todo --json` and active jobs with status
// `needs-you` from `cedarloom overview --json --since 1m`. Untrusted text goes into text props only.
import { atom, Badge, Box, Button, Callout, EmptyState, IconButton, List, ListItem, plugin, read, Row, set, Spinner, Stack, Text } from 'orca'
import { openOnGitHub, parseRepoRef } from './github-links'
import { errorCode } from './host-errors'
import { inboxOf, type AnswerOutcome, type QuestionOption, type Snapshot, type TodoStep, type WorkFailure } from './protocol'
import { CedarloomFailure, JobItem } from './work-tab'

type PendingChoice = { key: string; fingerprint: string; option: QuestionOption }

const pendingChoice = atom<PendingChoice | null>(null)
const submittingKey = atom<string | null>(null)
const lastAnswerOutcome = atom<AnswerOutcome | null>(null)
let mountGeneration = 0

export function resetInboxAnswerState(): void {
  mountGeneration += 1
  set(pendingChoice, null)
  set(submittingKey, null)
  set(lastAnswerOutcome, null)
}

function stepKeyOf(step: TodoStep): string {
  return `${step.kind}:${step.target}`
}

function questionFingerprint(step: TodoStep): string {
  const opts = (step.options ?? []).map((o) => `${o.letter}:${o.label}:${o.recommended ? '1' : '0'}`).join('\n')
  return `${step.questionId ?? ''}|${step.reason}\n${opts}`
}

/** Clears a pending confirmation when a refreshed snapshot removes or changes that step's question. */
export function reconcileInboxAnswerState(snapshot: Snapshot): void {
  const pending = read(pendingChoice)
  if (pending === null) return
  const steps = Array.isArray(snapshot.todo) ? snapshot.todo : []
  const stillMatches = steps.some((s) => stepKeyOf(s) === pending.key && questionFingerprint(s) === pending.fingerprint)
  if (!stillMatches) set(pendingChoice, null)
}

function linkKindOf(kind: string): 'pull' | 'issues' {
  return kind === 'merge' || kind === 'needs-owner' || kind === 'needs-human' ? 'pull' : 'issues'
}

function optionButtonText(option: QuestionOption): string {
  return `${option.letter}: ${option.label}${option.recommended ? ' (Recommended)' : ''}`
}

function selectOption(step: TodoStep, option: QuestionOption): void {
  if (read(submittingKey) !== null) return
  set(pendingChoice, { key: stepKeyOf(step), fingerprint: questionFingerprint(step), option })
}

function cancelChoice(): void {
  if (read(submittingKey) !== null) return
  set(pendingChoice, null)
}

function stillMatchesOption(step: TodoStep, pending: PendingChoice): boolean {
  if (stepKeyOf(step) !== pending.key || questionFingerprint(step) !== pending.fingerprint) return false
  return (step.options ?? []).some((o) => o.letter === pending.option.letter && o.label === pending.option.label)
}

async function submitAnswer(step: TodoStep, pending: PendingChoice): Promise<void> {
  if (read(submittingKey) !== null || read(pendingChoice) !== pending || !stillMatchesOption(step, pending)) {
    set(pendingChoice, null)
    return
  }
  const gen = mountGeneration
  const { option } = pending
  set(submittingKey, pending.key)
  set(pendingChoice, null)
  set(lastAnswerOutcome, null)
  const payload = step.questionId === undefined ? { target: step.target, letter: option.letter } : { target: step.target, letter: option.letter, questionId: step.questionId }
  try {
    const outcome = await plugin.request('cedarloom.answer', payload, { timeoutMs: 65_000 })
    if (gen === mountGeneration) set(lastAnswerOutcome, outcome)
  } catch (error: unknown) {
    const code = errorCode(error)
    const outcome: AnswerOutcome = { ok: false, target: step.target, letter: option.letter, code: 'failed', exitStatus: null, message: `Error code: ${code}` }
    if (gen === mountGeneration) set(lastAnswerOutcome, outcome)
  } finally {
    if (gen === mountGeneration) set(submittingKey, null)
  }
}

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
  // One failure stopped both reads: the CLI is missing, or its contract does not fit.
  const shared = !Array.isArray(todo) && !Array.isArray(jobs) && (todo.command === 'capabilities' || (todo.code === 'cedarloom-missing' && jobs.code === 'cedarloom-missing'))
  return (
    <Stack gap="sm">
      {Array.isArray(todo) ? null : <TodoFailure failure={todo} />}
      {Array.isArray(todo) && todoPartial ? (
        <Callout tone="warning" title="Inbox may be short">
          Run cedarloom todo in a terminal to see which steps could not be read.
        </Callout>
      ) : null}
      {Array.isArray(jobs) || shared ? null : <CedarloomFailure failure={jobs} />}
    </Stack>
  )
}

function AnswerResult(props: { outcome: AnswerOutcome }) {
  const { outcome } = props
  if (outcome.ok) {
    return <Callout tone="success" title={`Answered ${outcome.letter} on ${outcome.target}`}>{outcome.summary}</Callout>
  }
  if (outcome.code === 'in-flight') {
    return <Callout tone="warning" title="Answer already in progress">{outcome.message}</Callout>
  }
  if (outcome.code === 'timeout' || outcome.code === 'too_large' || (outcome.code === 'failed' && outcome.exitStatus === null)) {
    return (
      <Callout tone="warning" title={`Answer status unknown for ${outcome.letter}`}>
        {`${outcome.message} Check GitHub before retrying.`}
      </Callout>
    )
  }
  return <Callout tone="danger" title={`Could not post answer ${outcome.letter}`}>{outcome.message}</Callout>
}

function ConfirmAnswer(props: { step: TodoStep; pending: PendingChoice; busy: boolean }) {
  const { step, pending, busy } = props
  const { option } = pending
  return (
    <Box border="warning" padding="sm" radius="sm" background="muted">
      <Stack gap="xs">
        <Text size="xs">{`Post answer ${option.letter} (${option.label}) on ${step.target} as you?`}</Text>
        <Row gap="xs">
          <Button variant="solid" tone="accent" size="xs" disabled={busy} onPress={() => submitAnswer(step, pending)}>Confirm</Button>
          <Button variant="outline" size="xs" disabled={busy} onPress={cancelChoice}>Cancel</Button>
        </Row>
      </Stack>
    </Box>
  )
}

function OptionedTodoItem(props: { step: TodoStep; options: readonly QuestionOption[]; repoRef: { repo: string; number: number } }) {
  const { step, options, repoRef } = props
  const key = stepKeyOf(step)
  const fingerprint = questionFingerprint(step)
  const pending = read(pendingChoice)
  const activePending = pending?.key === key && pending.fingerprint === fingerprint ? pending : null
  const activeSubmitting = read(submittingKey)
  const anyBusy = activeSubmitting !== null
  const thisBusy = activeSubmitting === key
  const command = step.command === null ? null : step.command.join(' ')
  return (
    <ListItem title={step.reason} description={step.target}>
      <Stack gap="xs">
        <Row gap="xs" align="center" wrap>
          <Badge tone={step.kind === 'merge' ? 'success' : 'warning'}>{step.kind}</Badge>
          <IconButton icon="open-external" label="Open on GitHub" size="xs" variant="ghost" onPress={() => openOnGitHub(repoRef.repo, linkKindOf(step.kind), repoRef.number)} />
          {command === null ? null : <Text muted size="xs">{`Run: ${command}`}</Text>}
        </Row>
        <Row gap="xs" wrap>
          {options.map((option) => (
            <Button variant={option.recommended ? 'solid' : 'outline'} size="xs" disabled={anyBusy} onPress={() => selectOption(step, option)}>
              {optionButtonText(option)}
            </Button>
          ))}
        </Row>
        {activePending === null ? null : <ConfirmAnswer step={step} pending={activePending} busy={anyBusy} />}
        {thisBusy ? <Spinner label="Posting answer" /> : null}
      </Stack>
    </ListItem>
  )
}

function TodoItem(props: { step: TodoStep }) {
  const { step } = props
  const ref = parseRepoRef(step.target)
  if (step.options !== undefined && step.options.length > 0 && ref !== null) {
    return <OptionedTodoItem step={step} options={step.options} repoRef={ref} />
  }
  const command = step.command === null ? null : step.command.join(' ')
  const descProps = step.target === '' ? {} : { description: step.target }
  const linkProps = ref === null ? {} : { icon: 'open-external' as const, onPress: () => openOnGitHub(ref.repo, linkKindOf(step.kind), ref.number) }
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
  const outcome = read(lastAnswerOutcome)
  return (
    <Stack gap="md">
      {partial ? <InboxNotices state={state} /> : null}
      {outcome === null ? null : <AnswerResult outcome={outcome} />}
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
