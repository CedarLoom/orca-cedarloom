// The Runs tab: per repository the default branch, open pull requests and the ready count.
// A failing default branch comes first, framed in the danger tone.
import { Badge, Box, EmptyState, List, ListItem, Row, Stack, Text, type Tone } from 'orca'
import { openOnGitHub } from './github-links'
import type { BranchState, PullRequest, RepoRuns } from './protocol'

const RESULT: Record<BranchState['result'], { tone: Tone; text: string }> = {
  failing: { tone: 'danger', text: 'Failing' },
  passing: { tone: 'success', text: 'Passing' },
  none: { tone: 'neutral', text: 'No runs' }
}

const CHECKS: Record<PullRequest['checks'], { tone: Tone; text: string }> = {
  failing: { tone: 'danger', text: 'Checks fail' },
  passing: { tone: 'success', text: 'Checks pass' },
  pending: { tone: 'accent', text: 'Checks running' },
  none: { tone: 'neutral', text: 'No checks' }
}

const REVIEW: Record<PullRequest['review'], { tone: Tone; text: string } | null> = {
  approved: { tone: 'success', text: 'Approved' },
  'changes-requested': { tone: 'warning', text: 'Changes requested' },
  'review-required': { tone: 'neutral', text: 'Review required' },
  none: null
}

function isFailing(runs: RepoRuns): boolean {
  return runs.branch?.result === 'failing'
}

function BranchLine(props: { runs: RepoRuns }) {
  const { branch, ready } = props.runs
  const readyText = ready === null ? 'Ready count unknown' : `${ready} ready for an agent`
  const branchText = branch === null ? 'Default branch unknown' : `Default branch ${branch.name}`
  return <Text muted size="xs">{`${branchText}. ${readyText}.`}</Text>
}

function BranchBadges(props: { branch: BranchState | null }) {
  if (props.branch === null) return <Badge tone="neutral">Unknown</Badge>
  const result = RESULT[props.branch.result]
  return (
    <Row gap="xs">
      {props.branch.running ? <Badge tone="accent">Running</Badge> : null}
      {props.branch.running && props.branch.result === 'none' ? null : <Badge tone={result.tone}>{result.text}</Badge>}
    </Row>
  )
}

function PullItem(props: { repo: string; pull: PullRequest }) {
  const { pull } = props
  const review = REVIEW[pull.review]
  return (
    <ListItem
      title={pull.title}
      description={pull.draft ? `#${pull.number}, draft` : `#${pull.number}`}
      onPress={() => openOnGitHub(props.repo, 'pull', pull.number)}
    >
      <Row gap="xs" wrap>
        <Badge tone={CHECKS[pull.checks].tone}>{CHECKS[pull.checks].text}</Badge>
        {review === null ? null : <Badge tone={review.tone}>{review.text}</Badge>}
      </Row>
    </ListItem>
  )
}

function RepoCard(props: { runs: RepoRuns }) {
  const { runs } = props
  return (
    <Box border={isFailing(runs) ? 'danger' : true} radius="md" padding="sm">
      <Stack gap="xs">
        <Row justify="between" align="center">
          <Text weight="medium" truncate tone={isFailing(runs) ? 'danger' : 'neutral'}>{runs.repo}</Text>
          <BranchBadges branch={runs.branch} />
        </Row>
        <BranchLine runs={runs} />
        {runs.pulls.length === 0 ? (
          <Text muted size="xs">No open pull requests.</Text>
        ) : (
          <List label={`Open pull requests in ${runs.repo}`}>
            {runs.pulls.map((pull) => <PullItem repo={runs.repo} pull={pull} />)}
          </List>
        )}
      </Stack>
    </Box>
  )
}

export function RunsTab(props: { runs: RepoRuns[] }) {
  if (props.runs.length === 0) return <EmptyState icon="activity" title="No run data" />
  const ordered = [...props.runs.filter(isFailing), ...props.runs.filter((runs) => !isFailing(runs))]
  return (
    <Stack gap="sm">
      {ordered.map((runs) => <RepoCard runs={runs} />)}
    </Stack>
  )
}
