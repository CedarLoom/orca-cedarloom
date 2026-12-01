// The watched repositories, read from the `repositories` setting: `owner/name` entries separated
// by line breaks, commas or spaces. Only entries matching REPO_PATTERN ever reach gh.

export const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/

/** More would make one refresh run hundreds of gh calls. */
export const MAX_REPOS = 20

export type WatchList = { repos: string[]; ignored: string[] }

export function isRepoName(value: string): boolean {
  return REPO_PATTERN.test(value)
}

export function parseWatchList(setting: unknown): WatchList {
  const text = typeof setting === 'string' ? setting : ''
  const repos: string[] = []
  const ignored: string[] = []
  for (const entry of text.split(/[\s,]+/)) {
    if (entry === '') continue
    if (repos.includes(entry)) continue
    if (isRepoName(entry) && repos.length < MAX_REPOS) repos.push(entry)
    else ignored.push(entry)
  }
  return { repos, ignored }
}
