// Opens an issue or pull request on github.com. The URL is built from the checked repository name
// and the number, never taken from gh output.
import { shell } from 'orca'
import { isRepoName } from './repositories'

export async function openOnGitHub(repo: string, kind: 'issues' | 'pull', number: number): Promise<void> {
  if (!isRepoName(repo) || !Number.isSafeInteger(number) || number < 1) return
  await shell.openExternal(`https://github.com/${repo}/${kind}/${number}`)
}
