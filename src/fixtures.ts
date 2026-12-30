// What `cedarloom` prints with `--json`, shaped from real output with invented names, numbers and ids. The worker
// tests read these, and src/contract.test.ts validates each against the pinned CLI's published schema.

// Shaped from `cedarloom todo --json` (with owner-issue steps), names and numbers replaced with invented ones.
export const TODO = JSON.stringify({
  reads: [],
  steps: [
    { kind: 'plugin-update', target: '', reason: 'cedarloom 0.37.0 is installed, 0.38.0 is released', command: ['cedarloom', 'update'] },
    { kind: 'merge', target: 'example-org/harbor#7', reason: 'green and clean, merge is off', command: ['cedarloom', 'merge'] },
    { kind: 'needs-human', target: 'example-org/lantern#42', reason: 'labelled cl:needs-human: blocked: a required review missing', page: 'https://github.com/example-org/lantern/pull/42' },
    { kind: 'owner-issue', target: 'example-org/compass#9', reason: 'labelled cl:needs-human: Choose the cache directory', page: 'https://github.com/example-org/compass/issues/9' }
  ]
})

// Shaped from `cedarloom overview --json` (with branch and worktree), names, numbers, titles and ids replaced with invented ones.
export const OVERVIEW = `{
  "since": "2026-06-01T11:59:00Z",
  "health": { "running": true, "pid": 4120, "polled": "2026-06-01T11:58:10.000Z", "began": "2026-06-01T08:00:00.000Z", "beat": "2026-06-01T11:59:50.000Z", "ended": null, "sessionProvider": "plain", "maxWorkers": "auto", "log": "watcher.log" },
  "inProgress": [
    { "kind": "coordinator", "repo": "example-org/lantern", "numbers": [12, 15], "titles": ["Cache parsed manifests", "Add a dark theme"], "sessionProvider": "plain", "branch": "feat/12-cache", "worktree": "/work/plain/lantern-12", "started": "2026-06-01T11:00:00.000Z", "status": "running", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000001", "metrics": { "tokens": { "used": 152400, "cap": 2000000 } }, "lastOutput": null },
    { "kind": "follow-up", "repo": "example-org/harbor", "numbers": [40], "titles": [""], "sessionProvider": "orca", "branch": "fix/40-upload", "worktree": "/work/orca/harbor-40/", "started": "2026-06-01T11:30:00.000Z", "status": "needs-you", "job": "0b7c2f6e-1111-4c4c-9a9a-000000000002", "metrics": {}, "lastOutput": null }
  ],
  "pullRequests": [
    { "repo": "example-org/harbor", "number": 40, "title": "Fix the flaky upload test", "url": "https://github.com/example-org/harbor/pull/40", "checks": "pending", "mergeState": "unstable", "watcher": "skip: its follow-up worker runs", "followUps": 1, "needsOwner": null, "botChecks": [], "review": null, "capped": false }
  ],
  "limits": [{ "name": "host", "workers": 2, "maxOpenPullRequests": 10, "open": 1, "starting": 0, "room": { "limit": 6, "limitedBy": "memory", "reason": "memory: 12 GiB available", "other": null } }],
  "actions": null,
  "ready": [],
  "merged": [],
  "held": [
    { "at": "example-org/lantern#18", "time": "2026-06-01T10:00:00.000Z", "reason": "not picked: it waits for the next batch (readyIssues.batch 2), behind example-org/lantern#15" },
    { "at": "example-org/compass ready issues", "time": "2026-06-01T09:00:00.000Z", "reason": "held: paused" }
  ],
  "next": [],
  "reads": [{ "repo": "example-org/harbor", "at": "2026-06-01T11:58:10.000Z" }]
}`

export const QUEUE = `{
  "starts": [
    { "class": "ready", "source": "queue", "repo": "example-org/compass", "number": 3, "issue": null, "title": "Move the tests to Vitest", "priority": "high", "held": "not picked: it waits for room under the worker cap" },
    { "class": "ready", "source": "label", "repo": "example-org/harbor", "number": 15, "issue": null, "title": "Build on the next Node.js release", "priority": "low", "held": null }
  ],
  "queue": [],
  "unreached": ["example-org/lantern#21"]
}`

// The parts of a task record the panel does not read, which the CLI prints on every row.
const RECORD = {
  tracker: null,
  title: null,
  author: null,
  authorGroup: null,
  priority: null,
  flow: null,
  risk: null,
  reverted: null,
  phases: { queued: null, claimed: null, build: null, push: null, ci: [], review: [], fix: [], owner: [], merge: null },
  counts: { ciRed: 0, ciGreen: 0, findings: { blocking: 0, important: 0, minor: 0 }, followUps: 0, conflicts: 0, questions: 0 },
  jobs: [],
  shares: { time: {}, tokens: null },
  cost_usd: null,
  waits: { queue: 0, owner: 0, ci: 0, limit: 0 }
}

export const TASKS = JSON.stringify([
  { ...RECORD, repo: 'example-org/lantern', issue: 12, pr: 44, outcome: 'merged', start: '2026-05-30T10:00:00.000Z', end: '2026-05-30T11:30:00.000Z', score: 100, tokens: { main: 270000, subagents: 8000, cacheReads: 5000000 } },
  { ...RECORD, repo: 'example-org/compass', tracker: 'example-org/plans', issue: 3, pr: null, outcome: 'failed', start: '2026-05-31T08:00:00.000Z', end: '2026-05-31T09:00:00.000Z', score: 41, tokens: null },
  { ...RECORD, repo: 'example-org/harbor', issue: null, pr: 40, outcome: 'merged', start: '2026-05-31T10:00:00.000Z', end: '2026-06-01T12:00:00.000Z', score: 67 },
  { ...RECORD, repo: 'example-org/lantern', issue: 21, pr: null, outcome: null, start: '2026-06-01T09:00:00.000Z', end: null, score: null }
])

// Shaped from `cedarloom run list --json`: the fields the worker reads, names and numbers invented.
export const RUNS = JSON.stringify({
  runs: [
    { runId: 'run-3', repo: 'example-org/compass', tracker: null, issue: 3, pr: null, step: 'build', status: 'open', waiting: null, risk: null, gates: {} },
    { runId: 'run-18', repo: 'example-org/lantern', tracker: null, issue: 18, pr: null, step: null, status: 'open', waiting: { kind: 'hold', reason: 'held: claude at its usage line' }, risk: null, gates: {} },
    { runId: 'run-12', repo: 'example-org/lantern', tracker: null, issue: 12, pr: 44, step: 'merge', status: 'open', waiting: { kind: 'gate', reason: 'owner gate at this head' }, risk: null, gates: {} }
  ],
  unreadable: [{ runId: 'run-9', error: 'the journal holds a torn line' }]
})

// What contract 12 changes in the documents the panel reads: other names of the risk levels, and no `schedule` on a job.
const contractForm = (major: number, risks: readonly string[], job: object) => {
  const overview: { inProgress: object[] } = JSON.parse(OVERVIEW)
  const runs: { runs: object[] } = JSON.parse(RUNS)
  return {
    capabilities: JSON.stringify({ ...JSON.parse(CAPABILITIES), contract: { major, minor: 0 } }),
    overview: JSON.stringify({ ...overview, inProgress: overview.inProgress.map((j) => Object.assign(j, job)) }),
    runs: JSON.stringify({ ...runs, runs: runs.runs.map((r, i) => Object.assign(r, { risk: risks[i] })) })
  }
}
export const contract11 = () => contractForm(11, ['routine', 'elevated', 'critical'], { schedule: 'analyze' })
export const contract12 = () => contractForm(12, ['low', 'medium', 'high'], {})

// Shaped from `cedarloom usage --json`.
export const USAGE = JSON.stringify({
  agents: [
    {
      agent: 'claude',
      readAt: '2026-06-01T11:58:00.000Z',
      accounts: [{ account: 2, fiveHour: { pct: 74, resetsAt: '2026-06-01T14:00:00.000Z' }, sevenDay: { pct: 31.5, resetsAt: null }, lines: { fiveHour: 80, weekly: 90, from: 'account' } }]
    }
  ]
})

// Shaped from `cedarloom capabilities --json`, shortened to the fields the worker reads.
export const CAPABILITIES = JSON.stringify({ active: true, version: '0.74.0', contract: { major: 14, minor: 0 }, skills: ['workflow'], features: {}, githubHost: 'github.com', providers: { repository: 'github', issues: 'github' } })

// Steps whose question has lettered options.
export const OPTIONED_TODO = JSON.stringify({
  reads: [],
  steps: [
    {
      kind: 'owner-issue',
      target: 'example-org/compass#9',
      page: 'https://github.com/example-org/compass/issues/9',
      reason: 'Choose cache path',
      question: {
        id: 'IC_kwDO123',
        options: [
          { letter: 'A', label: 'Use XDG cache', recommended: true },
          { letter: 'B', label: 'Keep local folder' }
        ]
      }
    },
    {
      kind: 'owner-issue',
      target: 'example-org/compass#10',
      page: 'https://github.com/example-org/compass/issues/10',
      reason: 'Pick format',
      question: {
        id: '2026-06-01T12:00:00Z',
        recommended: 'B',
        options: [
          { letter: 'A', label: 'JSON' },
          { letter: 'B', label: 'YAML' }
        ]
      }
    }
  ]
})
