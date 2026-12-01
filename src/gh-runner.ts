// Runs gh with an argument array (execFile, never a shell), only for an allowed shape, with a
// timeout and an output cap, and turns every failure into a code.
import { execFile } from 'node:child_process'
import { isAllowed } from './gh-shapes'
import type { FailureCode } from './protocol'

export const TIMEOUT_MS = 20_000
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024

/** `gh-missing` and `signed-out` stop the whole refresh; the rest belong to one repository. */
export type GhFailure = FailureCode | 'gh-missing' | 'signed-out'

export type GhResult = { ok: true; stdout: string } | { ok: false; failure: GhFailure }

/** What the worker calls to run gh; tests pass their own. */
export type GhRunner = (args: readonly string[]) => Promise<GhResult>

type ExecError = Error & { code?: string | number | null; killed?: boolean }

export function classifyFailure(error: ExecError, stderr: string): GhFailure {
  if (error.code === 'ENOENT') return 'gh-missing'
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'too_large'
  if (error.killed === true) return 'timeout'
  if (error.code === 4 || stderr.includes('gh auth login')) return 'signed-out'
  if (stderr.includes('Could not resolve to a Repository')) return 'not_found'
  return 'gh_failed'
}

const ENV = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }

export const runGh: GhRunner = (args) => {
  if (!isAllowed(args)) return Promise.resolve({ ok: false, failure: 'refused' })
  return new Promise((resolve) => {
    const options = { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, env: ENV, windowsHide: true, shell: false }
    execFile('gh', [...args], options, (error, stdout, stderr) => {
      if (error === null) resolve({ ok: true, stdout })
      else resolve({ ok: false, failure: classifyFailure(error, stderr) })
    })
  })
}
