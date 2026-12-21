// Runs `cedarloom` and `orca` commands with fixed argument arrays (spawn, never a shell), a
// timeout, a stdout byte cap and the home folder. `cedarloom`: the read-only refresh/work commands plus `answer`.
// `orca`: `plugin list` and `plugin update` of this plugin (src/update.ts).
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import type { CommandFailure } from './protocol'

export const CEDARLOOM_TIMEOUT_MS = 55_000
// An update clones the new release, so it gets longer than a read.
export const ORCA_TIMEOUT_MS = 100_000
// shortcut: `cedarloom tasks` prints every unfinished task whatever --since, about 1 KiB each; lower the cap once it can leave them out.
export const MAX_WORK_OUTPUT_BYTES = 16 * 1024 * 1024
export const MAX_STDERR_BYTES = 4096

export type CommandResult = {
  /** `cedarloom-missing` means the command itself was not found, for `orca` too. */
  failure: CommandFailure | null
  exitStatus: number | null
  output: string
  stderr?: string
}

/** Runs one command with one of the fixed arrays in src/work.ts or src/update.ts; tests pass their own. */
export type CedarloomRunner = (args: readonly string[], signal: AbortSignal) => Promise<CommandResult>

const ENV = { NO_COLOR: '1' }

const runnerOf = (command: string, timeoutMs: number): CedarloomRunner => (args, signal) =>
  new Promise((resolve) => {
    // An aborted call starts no process: `answer` writes.
    if (signal.aborted) {
      resolve({ failure: 'failed', exitStatus: null, output: '', stderr: '' })
      return
    }
    // shortcut: without a shell, Windows cannot start npm's `cedarloom.cmd` shim; resolve the shim's target if Windows needs it.
    const child = spawn(command, [...args], { cwd: homedir(), env: { ...process.env, ...ENV }, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    let failure: CommandFailure | null = null
    child.on('error', (error: NodeJS.ErrnoException) => {
      failure ??= error.code === 'ENOENT' ? 'cedarloom-missing' : 'failed'
    })
    // A spawn that failed, as with too many open files, has no pipes: its error, then its close, settle the run.
    if (child.pid === undefined) {
      child.on('close', () => resolve({ failure: failure ?? 'failed', exitStatus: null, output: '', stderr: '' }))
      return
    }
    const chunks: Buffer[] = []
    const errChunks: Buffer[] = []
    let bytes = 0
    let errBytes = 0
    // SIGKILL cannot be ignored; closing the pipes lets `close` fire even while a grandchild holds them.
    const stop = (reason: CommandFailure): void => {
      failure ??= reason
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const collect = (chunk: Buffer): void => {
      const room = MAX_WORK_OUTPUT_BYTES - bytes
      chunks.push(chunk.subarray(0, Math.max(room, 0)))
      bytes += chunk.length
      if (chunk.length > room) stop('too_large')
    }
    const collectStderr = (chunk: Buffer): void => {
      const room = MAX_STDERR_BYTES - errBytes
      if (room > 0) errChunks.push(chunk.subarray(0, room))
      errBytes += chunk.length
    }
    const timer = setTimeout(() => stop('timeout'), timeoutMs)
    const onAbort = (): void => stop('failed')
    signal.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', collect)
    // Read all stderr so a full pipe cannot stall the command, keeping only a bounded prefix.
    child.stderr.on('data', collectStderr)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      // No caller reads the output of a command stopped for its size or time; write() without end() drops a
      // character the cap cut in half.
      const output = failure === 'too_large' || failure === 'timeout' ? '' : new StringDecoder('utf8').write(Buffer.concat(chunks))
      const stderr = new StringDecoder('utf8').write(Buffer.concat(errChunks))
      resolve({ failure: failure ?? (code === 0 ? null : 'failed'), exitStatus: failure === null ? code : null, output, stderr })
    })
  })

export const runCedarloom = runnerOf('cedarloom', CEDARLOOM_TIMEOUT_MS)
// On Linux, bare `orca` outside Orca's terminals is the GNOME screen reader; Orca's command there is `orca-ide`.
export const ORCA_COMMAND = process.platform === 'linux' ? 'orca-ide' : 'orca'
export const runOrca = runnerOf(ORCA_COMMAND, ORCA_TIMEOUT_MS)
