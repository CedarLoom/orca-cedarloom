// The Inbox tab: open issues labeled cl:needs-human, newest first. Titles are plain text props.
import { EmptyState, List, ListItem, RelativeTime, Row, Text } from 'orca'
import { openOnGitHub } from './github-links'
import type { InboxItem } from './protocol'

export function InboxTab(props: { items: InboxItem[] }) {
  if (props.items.length === 0) {
    return (
      <EmptyState
        icon="check"
        title="No open questions"
        description="No open issue is labeled cl:needs-human in the watched repositories."
      />
    )
  }
  return (
    <List label="Open questions">
      {props.items.map((item) => (
        <ListItem title={item.title} icon="open-external" onPress={() => openOnGitHub(item.repo, 'issues', item.number)}>
          <Row gap="xs">
            <Text muted size="xs">{`${item.repo} #${item.number}`}</Text>
            <RelativeTime at={item.createdAt} muted />
          </Row>
        </ListItem>
      ))}
    </List>
  )
}
