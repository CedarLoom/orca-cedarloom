// Opens an issue or pull request on github.com. The URL is built from the checked repository name
// and the number, never taken from CLI output.
import { shell } from 'orca'
import type { GitHubLinks } from './protocol'
import { isRepoName } from './repo-ref'

export { parseRepoRef } from './repo-ref'

/** The action that opens an issue or pull request on github.com, or null when the CLI does not read that kind through GitHub
 *  or the name or number cannot be opened. */
export function gitHubOpener(github: GitHubLinks, repo: string, kind: 'issues' | 'pull', number: number): (() => Promise<void>) | null {
  if (!(kind === 'pull' ? github.pulls : github.issues) || !isRepoName(repo) || !Number.isSafeInteger(number) || number < 1) return null
  return async () => {
    await shell.openExternal(`https://github.com/${repo}/${kind}/${number}`)
  }
}
