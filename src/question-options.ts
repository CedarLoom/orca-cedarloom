// Parses and validates the lettered question options (A to D) of a `cedarloom todo --json` step: its `question` object.
// Wrong JSON types and unsafe untrusted content return null, so the step degrades safely to a plain
// link row without breaking the Inbox.
import type { AnswerLetter, QuestionOption } from './protocol'

export const ANSWER_LETTERS: readonly AnswerLetter[] = ['A', 'B', 'C', 'D']
const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const QUESTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_+/=.:-]{0,255}$/
const MAX_LABEL_LENGTH = 200

export function isAnswerLetter(value: unknown): value is AnswerLetter {
  return value === 'A' || value === 'B' || value === 'C' || value === 'D'
}

export function isSafeQuestionId(value: unknown): value is string {
  return typeof value === 'string' && QUESTION_ID_PATTERN.test(value) && !value.includes('..')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > MAX_LABEL_LENGTH || CONTROL_CHARS.test(trimmed) || trimmed.includes('<')) {
    return null
  }
  return trimmed
}

function validateContiguous(entries: readonly QuestionOption[]): QuestionOption[] | null {
  if (entries.length < 2 || entries.length > ANSWER_LETTERS.length) return null
  const byLetter = new Map<AnswerLetter, QuestionOption>()
  for (const entry of entries) {
    if (byLetter.has(entry.letter)) return null
    byLetter.set(entry.letter, entry)
  }
  const ordered: QuestionOption[] = []
  for (let i = 0; i < entries.length; i += 1) {
    const letter = ANSWER_LETTERS[i]
    const entry = letter === undefined ? undefined : byLetter.get(letter)
    if (entry === undefined) return null
    ordered.push(entry)
  }
  return ordered
}

type FieldCheck<T> = { kind: 'ok'; value: T } | { kind: 'ignore' }

function checkOptionalRecommended(value: unknown): FieldCheck<AnswerLetter | null> {
  if (value === undefined || value === null) return { kind: 'ok', value: null }
  if (typeof value !== 'string') return { kind: 'ignore' }
  return isAnswerLetter(value) ? { kind: 'ok', value } : { kind: 'ignore' }
}

function checkOptionalQuestionId(value: unknown): FieldCheck<string | null> {
  if (value === undefined || value === null) return { kind: 'ok', value: null }
  if (typeof value !== 'string') return { kind: 'ignore' }
  return isSafeQuestionId(value) ? { kind: 'ok', value } : { kind: 'ignore' }
}

function parseOptionItem(item: unknown, recommended: AnswerLetter | null): FieldCheck<QuestionOption> {
  if (!isObject(item) || typeof item['letter'] !== 'string' || typeof item['label'] !== 'string') return { kind: 'ignore' }
  const isRec = item['recommended']
  if (isRec !== undefined && typeof isRec !== 'boolean') return { kind: 'ignore' }
  if (!isAnswerLetter(item['letter'])) return { kind: 'ignore' }
  const label = cleanLabel(item['label'])
  return label === null ? { kind: 'ignore' } : { kind: 'ok', value: { letter: item['letter'], label, recommended: isRec === true || item['letter'] === recommended } }
}

function parseOptions(raw: unknown, rawRecommended: unknown): FieldCheck<QuestionOption[]> {
  if (!Array.isArray(raw)) return { kind: 'ignore' }
  const rec = checkOptionalRecommended(rawRecommended)
  return rec.kind === 'ok' ? parseOptionList(raw, rec.value) : rec
}

function parseOptionList(raw: readonly unknown[], recommended: AnswerLetter | null): FieldCheck<QuestionOption[]> {
  const entries: QuestionOption[] = []
  let ignored = false
  for (const item of raw) {
    const parsed = parseOptionItem(item, recommended)
    if (parsed.kind === 'ignore') ignored = true
    else entries.push(parsed.value)
  }
  if (ignored) return { kind: 'ignore' }
  const ordered = validateContiguous(entries)
  return ordered === null ? { kind: 'ignore' } : { kind: 'ok', value: ordered }
}

export type ParsedStepQuestion = {
  options: QuestionOption[]
  questionId?: string
}

function toParsed(options: FieldCheck<QuestionOption[]>, qid: FieldCheck<string | null>): ParsedStepQuestion | null {
  if (options.kind === 'ignore' || qid.kind === 'ignore') return null
  return qid.value === null ? { options: options.value } : { options: options.value, questionId: qid.value }
}

/** Returns parsed options, or null when absent, of the wrong JSON types or unsafe untrusted content. */
export function parseStepQuestion(item: Record<string, unknown>): ParsedStepQuestion | null {
  const question = item['question']
  if (!isObject(question)) return null
  const options = question['options']
  if (options === undefined || options === null) return null
  return toParsed(parseOptions(options, question['recommended']), checkOptionalQuestionId(question['id']))
}
