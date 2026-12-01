// How a failed gh process becomes a code.
import { assert, test } from 'orca/testing'
import { classifyFailure } from './gh-runner'

function failed(fields: { code?: string | number; killed?: boolean }): Error & { code?: string | number; killed?: boolean } {
  return Object.assign(new Error('Command failed'), fields)
}

void test('classifies spawn, limit, exit code and stderr failures', () => {
  const cases: [Error & { code?: string | number; killed?: boolean }, string, string][] = [
    [failed({ code: 'ENOENT' }), '', 'gh-missing'],
    [failed({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }), '', 'too_large'],
    [failed({ killed: true }), '', 'timeout'],
    [failed({ code: 4 }), 'To get started with GitHub CLI, please run:', 'signed-out'],
    [failed({ code: 1 }), "GraphQL: Could not resolve to a Repository with the name 'example-org/gone'. (repository)", 'not_found'],
    [failed({ code: 1 }), 'HTTP 403: API rate limit exceeded for user ID 1. (https://api.github.com/repos/example-org/lantern/pulls)', 'rate-limited'],
    [failed({ code: 1 }), 'GraphQL: API rate limit already exceeded for user ID 1.', 'rate-limited'],
    [failed({ code: 1 }), 'HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', 'rate-limited'],
    [failed({ code: 1 }), 'HTTP 502: Bad Gateway', 'gh_failed']
  ]
  assert.deepEqual(cases.map(([error, stderr]) => classifyFailure(error, stderr)), cases.map((c) => c[2]))
})
