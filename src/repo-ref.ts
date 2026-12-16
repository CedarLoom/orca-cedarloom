// Strict parser for `owner/repo#number` targets, shared by the worker and the panel.
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const REPO_SEGMENT_PATTERN = /^[A-Za-z0-9._-]{1,100}$/

export function isRepoName(value: string): boolean {
  const slash = value.indexOf('/')
  if (slash <= 0 || value.indexOf('/', slash + 1) !== -1) return false
  const owner = value.slice(0, slash)
  const repo = value.slice(slash + 1)
  return OWNER_PATTERN.test(owner) && REPO_SEGMENT_PATTERN.test(repo) && repo !== '.' && repo !== '..'
}

/** Parses `owner/repo#number` into a checked repository name and positive number, or null. */
export function parseRepoRef(key: string): { repo: string; number: number } | null {
  const match = /^([^#\s]+)#([1-9]\d{0,9})$/.exec(key)
  if (match?.[1] === undefined) return null
  const number = Number(match[2])
  if (!isRepoName(match[1]) || !Number.isSafeInteger(number) || number < 1) return null
  return { repo: match[1], number }
}

export function canonicalRepoRef(key: string): string | null {
  const ref = parseRepoRef(key)
  return ref === null ? null : `${ref.repo}#${ref.number}`
}
