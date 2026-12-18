// Opens an issue or pull request on the CLI's GitHub host. The URL is built from the repository name and number checked
// here and the host src/work.ts checks from `githubHost`, never taken whole from CLI output.
import { shell } from 'orca'
import type { GitHubLinks } from './protocol'
import { isRepoName } from './repo-ref'

export { parseRepoRef } from './repo-ref'

// The providers each kind of number needs on GitHub. `issue-or-pull` is a number of either kind, such as a job's: GitHub's issues
// page of a pull request's number opens the pull request.
const NEEDS = { issues: ['issues'], pull: ['pulls'], 'issue-or-pull': ['issues', 'pulls'] } as const

export type LinkKind = keyof typeof NEEDS

/** The action that opens an issue or pull request on the CLI's GitHub host, or null when the CLI does not read that kind through GitHub
 *  or the name or number cannot be opened. */
export function gitHubOpener(github: GitHubLinks, repo: string, kind: LinkKind, number: number): (() => Promise<void>) | null {
  if (!NEEDS[kind].every((provider) => github[provider]) || !isRepoName(repo) || !Number.isSafeInteger(number) || number < 1) return null
  const path = kind === 'pull' ? 'pull' : 'issues'
  return async () => {
    await shell.openExternal(`https://${github.host}/${repo}/${path}/${number}`)
  }
}
