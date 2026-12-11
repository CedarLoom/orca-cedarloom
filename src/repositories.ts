// The watched repositories, the names `cedarloom watch list --json` prints (src/work.ts). Only
// names matching REPO_PATTERN ever reach gh.

export const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/

/** More would make one refresh run hundreds of gh calls. */
export const MAX_REPOS = 20

export type WatchList = { repos: string[]; ignored: string[] }

export function isRepoName(value: string): boolean {
  return REPO_PATTERN.test(value)
}

/** The first MAX_REPOS `owner/name` entries, each once; the panel names the rest. */
export function capRepos(names: readonly string[]): WatchList {
  const repos: string[] = []
  const ignored: string[] = []
  for (const name of names) {
    if (repos.includes(name)) continue
    if (isRepoName(name) && repos.length < MAX_REPOS) repos.push(name)
    else ignored.push(name)
  }
  return { repos, ignored }
}
