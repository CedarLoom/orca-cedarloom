// Opens an issue, pull request or step page on the CLI's GitHub host, which src/work.ts checks from `githubHost`. An issue
// or pull request URL is built from the repository name and number checked here; only a step's page is a URL from CLI
// output, and it opens only when it is https on that host.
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

/** The action that opens a step's `page`: an https URL on the CLI's GitHub host, written as it opens, else null. */
export function pageOpener(github: GitHubLinks, page: string): (() => Promise<void>) | null {
  // Without a GitHub provider the host is the default, not one the CLI named.
  if (!(github.issues || github.pulls) || !URL.canParse(page)) return null
  const url = new URL(page)
  if (url.href !== page || url.protocol !== 'https:' || url.host !== github.host || url.username !== '' || url.password !== '') return null
  return async () => {
    await shell.openExternal(page)
  }
}
