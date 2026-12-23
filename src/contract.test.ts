// Fails when the pinned @cedarloom/cli (a dev dependency that Dependabot moves) prints another JSON contract major than the panel
// reads, or when a fixture of the worker tests is not what that CLI publishes.
import { Ajv2020 } from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { CAPABILITIES, OPTIONED_TODO, OVERVIEW, QUEUE, RUNS, TASKS, TODO, USAGE } from './fixtures'
import { CLI_CONTRACT } from './protocol'

const published = (name: string): unknown => JSON.parse(readFileSync(new URL(`../node_modules/@cedarloom/cli/contract/${name}`, import.meta.url), 'utf8'))

void test('the panel reads the JSON contract of the pinned @cedarloom/cli', () => {
  const contract = published('contract.json')
  assert.ok(
    typeof contract === 'object' && contract !== null && 'major' in contract && Number(contract.major) >= CLI_CONTRACT.oldest && Number(contract.major) <= CLI_CONTRACT.newest,
    'update the panel to the new contract (cli/contract/ in CedarLoom/cedarloom), then CLI_CONTRACT in src/protocol.ts'
  )
})

const FIXTURES = [
  ['capabilities', CAPABILITIES],
  ['todo', TODO],
  ['todo', OPTIONED_TODO],
  ['overview', OVERVIEW],
  ['queue', QUEUE],
  ['tasks', TASKS],
  ['run-list', RUNS],
  ['usage', USAGE]
] as const

void test('the worker fixtures validate against the schemas of the pinned CLI', () => {
  // The schemas name formats ajv does not check without a second package.
  const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true })
  const errors = FIXTURES.flatMap(([command, fixture]) => {
    const schema = published(`${command}.schema.json`)
    assert.ok(typeof schema === 'object' && schema !== null)
    const validate = ajv.getSchema(`https://cedarloom.github.io/cedarloom/schema/cli/${command}.schema.json`) ?? ajv.compile(schema)
    return validate(JSON.parse(fixture)) ? [] : [`${command}: ${ajv.errorsText(validate.errors)}`]
  })
  assert.deepEqual(errors, [])
})
