// Runs Claude Code's read-only diagnostics on click: `claude doctor` and the skill doctor.
// Fixed argument arrays (execFile, never a shell), a timeout, an output cap, the home folder.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import type { DoctorFailure, DoctorName, DoctorResult } from './protocol'

/** Per claude call: the skill doctor makes two, and a panel request may take at most 120 s. */
export const DOCTOR_TIMEOUT_MS = 55_000
export const MAX_DOCTOR_OUTPUT_BYTES = 128 * 1024

const DOCTORS = {
  claude: ['doctor'],
  skills: ['-p', '/skill-doctor']
} as const satisfies Record<DoctorName, readonly string[]>

/** The first Claude Code release with the skill doctor; an older `-p` might send the text to the model. */
const SKILL_DOCTOR_SINCE = [2, 1, 252]

/** What the worker calls to run claude; tests pass their own. */
export type ClaudeRunner = (args: readonly string[]) => Promise<DoctorResult>

export function isDoctorName(value: unknown): value is DoctorName {
  return value === 'claude' || value === 'skills'
}

/** True for `claude --version` output of 2.1.252 or later. */
export function supportsSkillDoctor(versionOutput: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(versionOutput.trim())
  if (match === null) return false
  const version = match.slice(1).map(Number)
  const index = version.findIndex((part, i) => part !== SKILL_DOCTOR_SINCE[i])
  return index === -1 || (version[index] ?? 0) > (SKILL_DOCTOR_SINCE[index] ?? 0)
}

type ExecError = Error & { code?: string | number | null; killed?: boolean }

function classify(error: ExecError): DoctorFailure {
  if (error.code === 'ENOENT') return 'claude-missing'
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'too_large'
  if (error.killed === true) return 'timeout'
  return 'failed'
}

const ENV = { ...process.env, NO_COLOR: '1' }

export const runClaude: ClaudeRunner = (args) =>
  new Promise((resolve) => {
    // `claude doctor` reads the settings of its working directory without a trust prompt.
    const options = { cwd: homedir(), timeout: DOCTOR_TIMEOUT_MS, maxBuffer: MAX_DOCTOR_OUTPUT_BYTES, env: ENV, windowsHide: true, shell: false }
    const child = execFile('claude', [...args], options, (error: ExecError | null, stdout, stderr) => {
      if (error === null) resolve({ failure: null, exitStatus: 0, output: stdout })
      else resolve({ failure: classify(error), exitStatus: typeof error.code === 'number' ? error.code : null, output: stdout + stderr })
    })
    child.stdin?.end()
  })

export async function runDoctor(name: DoctorName, run: ClaudeRunner): Promise<DoctorResult> {
  if (name === 'skills') {
    const version = await run(['--version'])
    if (version.failure !== null) return version
    if (!supportsSkillDoctor(version.output)) return { failure: 'too_old', exitStatus: null, output: version.output }
  }
  return run(DOCTORS[name])
}
