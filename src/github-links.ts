// Opens an issue or pull request on github.com. The URL is built from the checked repository name
// and the number, never taken from CLI output.
import { shell } from 'orca'

const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/

export function isRepoName(value: string): boolean {
  return REPO_PATTERN.test(value)
}

/** Parses `owner/repo#number` into a checked repository name and positive number, or null. */
export function parseRepoRef(key: string): { repo: string; number: number } | null {
  const match = /^([^#\s]+)#(\d+)$/.exec(key)
  if (match?.[1] === undefined) return null
  const number = Number(match[2])
  if (!isRepoName(match[1]) || !Number.isSafeInteger(number) || number < 1) return null
  return { repo: match[1], number }
}

export async function openOnGitHub(repo: string, kind: 'issues' | 'pull', number: number): Promise<void> {
  if (!isRepoName(repo) || !Number.isSafeInteger(number) || number < 1) return
  await shell.openExternal(`https://github.com/${repo}/${kind}/${number}`)
}

/** Opens `owner/repo#n` on GitHub; any other string opens nothing. */
export function openRepoRef(key: string, kind: 'issues' | 'pull' = 'issues'): Promise<void> | undefined {
  const ref = parseRepoRef(key)
  return ref === null ? undefined : openOnGitHub(ref.repo, kind, ref.number)
}
