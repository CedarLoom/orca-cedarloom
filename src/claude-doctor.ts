// Runs read-only diagnostics on click: `claude doctor`, the skill doctor and `cedarloom doctor`.
// Fixed argument arrays (spawn, never a shell), a timeout, an output cap, the home folder.
// The refresh's and the Work tab's `cedarloom` reads (src/work.ts) run through runCommand too.
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import type { DoctorFailure, DoctorName, DoctorResult } from './protocol'

/** Per call: the skill doctor makes two, and a panel request may take at most 120 s. */
export const DOCTOR_TIMEOUT_MS = 55_000
export const MAX_DOCTOR_OUTPUT_BYTES = 128 * 1024

type DoctorCommand = 'claude' | 'cedarloom'

const DOCTORS = {
  claude: ['doctor'],
  cedarloom: ['doctor'],
  // Plan mode, no transcript and no hooks (managed hooks still run): the model edits no file, but
  // Claude Code still writes its own files, such as the plan file.
  skills: ['-p', '/skill-doctor', '--no-session-persistence', '--permission-mode', 'plan', '--settings', '{"disableAllHooks":true}']
} as const satisfies Record<DoctorName, readonly string[]>

const MISSING = { claude: 'claude-missing', cedarloom: 'cedarloom-missing' } as const satisfies Record<DoctorCommand, DoctorFailure>

/** The first Claude Code release with the skill doctor; an older `-p` might send the text to the model. */
const SKILL_DOCTOR_SINCE = [2, 1, 252]

/** What the worker calls to run a doctor command; tests pass their own. `signal` stops the process. */
export type DoctorRunner = (command: DoctorCommand, args: readonly string[], signal: AbortSignal) => Promise<DoctorResult>

export function isDoctorName(value: unknown): value is DoctorName {
  return value === 'claude' || value === 'skills' || value === 'cedarloom'
}

/** The version in `claude --version` output, or null when it does not start with one. */
function versionOf(output: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(output.trim())
  return match === null ? null : match.slice(1).map(Number)
}

function isAtLeast(version: readonly number[], since: readonly number[]): boolean {
  const index = version.findIndex((part, i) => part !== since[i])
  return index === -1 || (version[index] ?? 0) > (since[index] ?? 0)
}

const ENV = { ...process.env, NO_COLOR: '1' }

/** `jsonCap` marks a command whose stdout is JSON: `output` keeps stdout alone, up to that many bytes. */
export const runCommand = (command: DoctorCommand, args: readonly string[], signal: AbortSignal, jsonCap?: number): Promise<DoctorResult> =>
  new Promise((resolve) => {
    // `claude doctor` reads the settings of its working directory without a trust prompt.
    // shortcut: without a shell, Windows cannot start npm's `cedarloom.cmd` shim; resolve the shim's target if Windows needs it.
    const child = spawn(command, [...args], { cwd: homedir(), env: ENV, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let bytes = 0
    const maxBytes = jsonCap ?? MAX_DOCTOR_OUTPUT_BYTES
    let failure: DoctorFailure | null = null
    // SIGKILL cannot be ignored; closing the pipes lets `close` fire even while a grandchild holds them.
    const stop = (reason: DoctorFailure): void => {
      failure ??= reason
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr.destroy()
    }
    // stdout and stderr share one byte budget.
    const collect = (chunk: Buffer): void => {
      const room = maxBytes - bytes
      chunks.push(chunk.subarray(0, Math.max(room, 0)))
      bytes += chunk.length
      if (chunk.length > room) stop('too_large')
    }
    const timer = setTimeout(() => stop('timeout'), DOCTOR_TIMEOUT_MS)
    const onAbort = (): void => stop('failed')
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    child.stdout.on('data', collect)
    // A dropped stderr is still read, so a full pipe cannot stall the command.
    if (jsonCap === undefined) child.stderr.on('data', collect)
    else child.stderr.resume()
    child.on('error', (error: NodeJS.ErrnoException) => {
      failure ??= error.code === 'ENOENT' ? MISSING[command] : 'failed'
    })
    // Settles only once the process is gone, so the worker's one-run guard holds until then.
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      // write() without end() drops a character the cap cut in half.
      const output = new StringDecoder('utf8').write(Buffer.concat(chunks))
      resolve({ failure: failure ?? (code === 0 ? null : 'failed'), exitStatus: failure === null ? code : null, output })
    })
  })

export async function runDoctor(name: DoctorName, run: DoctorRunner, signal: AbortSignal): Promise<DoctorResult> {
  if (name === 'skills') {
    const result = await run('claude', ['--version'], signal)
    if (result.failure !== null) return result
    const version = versionOf(result.output)
    if (version === null) return { ...result, failure: 'failed' }
    if (!isAtLeast(version, SKILL_DOCTOR_SINCE)) return { ...result, failure: 'too_old', exitStatus: null }
  }
  return run(name === 'cedarloom' ? 'cedarloom' : 'claude', DOCTORS[name], signal)
}
