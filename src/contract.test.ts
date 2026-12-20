// Fails when the pinned @cedarloom/cli (a dev dependency that Dependabot moves) prints another JSON contract major than the panel reads.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { CLI_CONTRACT } from './protocol'

void test('the panel reads the JSON contract major of the pinned @cedarloom/cli', () => {
  const file = new URL('../node_modules/@cedarloom/cli/contract/contract.json', import.meta.url)
  const published: unknown = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(
    typeof published === 'object' && published !== null && 'major' in published && published.major === CLI_CONTRACT.major,
    'update the panel to the new contract (cli/contract/ in CedarLoom/cedarloom), then CLI_CONTRACT in src/protocol.ts'
  )
})
