// Parses and validates lettered question options (A to D) from a `cedarloom todo --json` step.
// Supports structured `question` / `options` fields and formatted CedarLoom option lines in `reason`.
// Schema violations (wrong JSON types) return undefined (`bad_output`); unsafe untrusted content
// returns null so the step degrades safely to a plain link row without breaking the Inbox.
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

type FieldCheck<T> = { kind: 'ok'; value: T } | { kind: 'ignore' } | { kind: 'bad-schema' }

function checkOptionalRecommended(value: unknown): FieldCheck<AnswerLetter | null> {
  if (value === undefined || value === null) return { kind: 'ok', value: null }
  if (typeof value !== 'string') return { kind: 'bad-schema' }
  return isAnswerLetter(value) ? { kind: 'ok', value } : { kind: 'ignore' }
}

function checkOptionalQuestionId(value: unknown): FieldCheck<string | null> {
  if (value === undefined || value === null) return { kind: 'ok', value: null }
  if (typeof value !== 'string') return { kind: 'bad-schema' }
  return isSafeQuestionId(value) ? { kind: 'ok', value } : { kind: 'ignore' }
}

function buildOption(key: string, rawLabel: string, rec: boolean): FieldCheck<QuestionOption> {
  if (!isAnswerLetter(key)) return { kind: 'ignore' }
  const label = cleanLabel(rawLabel)
  return label === null ? { kind: 'ignore' } : { kind: 'ok', value: { letter: key, label, recommended: rec } }
}

function parseMapEntry(key: string, value: unknown, recommended: AnswerLetter | null): FieldCheck<QuestionOption> {
  if (typeof value === 'string') return buildOption(key, value, key === recommended)
  if (!isObject(value) || typeof value['label'] !== 'string') return { kind: 'bad-schema' }
  const isRec = value['recommended']
  if (isRec !== undefined && typeof isRec !== 'boolean') return { kind: 'bad-schema' }
  return buildOption(key, value['label'], isRec === true || key === recommended)
}

function parseOptionMap(raw: Record<string, unknown>, recommended: AnswerLetter | null): FieldCheck<QuestionOption[]> {
  const entries: QuestionOption[] = []
  let ignored = false
  for (const [key, value] of Object.entries(raw)) {
    const parsed = parseMapEntry(key, value, recommended)
    if (parsed.kind === 'bad-schema') return parsed
    if (parsed.kind === 'ignore') ignored = true
    else entries.push(parsed.value)
  }
  if (ignored) return { kind: 'ignore' }
  const ordered = validateContiguous(entries)
  return ordered === null ? { kind: 'ignore' } : { kind: 'ok', value: ordered }
}

function parseOptionItem(item: unknown, recommended: AnswerLetter | null): FieldCheck<QuestionOption> {
  if (!isObject(item) || typeof item['letter'] !== 'string' || typeof item['label'] !== 'string') return { kind: 'bad-schema' }
  const isRec = item['recommended']
  if (isRec !== undefined && typeof isRec !== 'boolean') return { kind: 'bad-schema' }
  if (!isAnswerLetter(item['letter'])) return { kind: 'ignore' }
  const label = cleanLabel(item['label'])
  return label === null ? { kind: 'ignore' } : { kind: 'ok', value: { letter: item['letter'], label, recommended: isRec === true || item['letter'] === recommended } }
}

function parseOptionList(raw: readonly unknown[], recommended: AnswerLetter | null): FieldCheck<QuestionOption[]> {
  const entries: QuestionOption[] = []
  let ignored = false
  for (const item of raw) {
    const parsed = parseOptionItem(item, recommended)
    if (parsed.kind === 'bad-schema') return parsed
    if (parsed.kind === 'ignore') ignored = true
    else entries.push(parsed.value)
  }
  if (ignored) return { kind: 'ignore' }
  const ordered = validateContiguous(entries)
  return ordered === null ? { kind: 'ignore' } : { kind: 'ok', value: ordered }
}

function parseOptionsValue(raw: unknown, rawRecommended: unknown): FieldCheck<QuestionOption[]> {
  if (!Array.isArray(raw) && !isObject(raw)) return { kind: 'bad-schema' }
  const rec = checkOptionalRecommended(rawRecommended)
  if (rec.kind !== 'ok') return rec
  return Array.isArray(raw) ? parseOptionList(raw, rec.value) : parseOptionMap(raw, rec.value)
}

type Fence = { char: string; len: number }

function fenceToken(line: string): { token: string; rest: string } | null {
  const match = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (match?.[1] === undefined) return null
  return { token: match[1], rest: match[2] ?? '' }
}

function opensFence(line: string): Fence | null {
  const found = fenceToken(line)
  if (found === null) return null
  const char = found.token[0] ?? '`'
  // CommonMark: backtick info strings cannot contain backticks (so ```code``` on one line is inline code).
  if (char === '`' && found.rest.includes('`')) return null
  return { char, len: found.token.length }
}

function closesFence(line: string, fence: Fence): boolean {
  const found = fenceToken(line)
  return found !== null && found.token[0] === fence.char && found.token.length >= fence.len && found.rest.trim() === ''
}

export function stripFences(text: string): string {
  const out: string[] = []
  let fence: Fence | null = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null
      continue
    }
    const open = opensFence(line)
    if (open !== null) {
      fence = open
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

function parseReasonOptions(reason: string): QuestionOption[] | null {
  const plain = stripFences(reason)
  const recLetter = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain)?.[1]
  const entries: QuestionOption[] = []
  for (const line of plain.split('\n')) {
    const match = /^- \*\*([A-Z]):\*\* (.+)$/.exec(line)
    if (match?.[1] === undefined || match[2] === undefined) continue
    if (!isAnswerLetter(match[1])) return null
    const letter = match[1]
    const trimmed = match[2].trim()
    const rawLabel = letter === recLetter ? trimmed.replace(/ \(Recommended\)$/, '') : trimmed
    const label = cleanLabel(rawLabel)
    if (label === null) return null
    entries.push({ letter, label, recommended: letter === recLetter })
  }
  return validateContiguous(entries)
}

export type ParsedStepQuestion = {
  options: QuestionOption[]
  questionId?: string
}

function toParsed(options: FieldCheck<QuestionOption[]>, qid: FieldCheck<string | null>): ParsedStepQuestion | null | undefined {
  if (options.kind === 'bad-schema' || qid.kind === 'bad-schema') return undefined
  if (options.kind === 'ignore' || qid.kind === 'ignore') return null
  return qid.value === null ? { options: options.value } : { options: options.value, questionId: qid.value }
}

function parseQuestionObject(rawQuestion: unknown): ParsedStepQuestion | null | undefined {
  if (!isObject(rawQuestion)) return undefined
  const qid = checkOptionalQuestionId(rawQuestion['id'])
  const rawOpts = rawQuestion['options']
  if (rawOpts === undefined || rawOpts === null) return qid.kind === 'bad-schema' ? undefined : null
  const options = parseOptionsValue(rawOpts, rawQuestion['recommended'])
  return toParsed(options, qid)
}

function parseStepOptionsField(rawOptions: unknown, item: Record<string, unknown>): ParsedStepQuestion | null | undefined {
  const qid = checkOptionalQuestionId(item['questionId'])
  const options = parseOptionsValue(rawOptions, item['recommended'])
  return toParsed(options, qid)
}

/** Returns parsed options, null when absent or unsafe untrusted content, or undefined on JSON schema mismatch. */
export function parseStepQuestion(item: Record<string, unknown>, reason: string): ParsedStepQuestion | null | undefined {
  const rawQuestion = item['question']
  if (rawQuestion !== undefined && rawQuestion !== null) return parseQuestionObject(rawQuestion)
  const rawOptions = item['options']
  if (rawOptions !== undefined && rawOptions !== null) return parseStepOptionsField(rawOptions, item)
  const qid = checkOptionalQuestionId(item['questionId'])
  if (qid.kind === 'bad-schema') return undefined
  const fromReason = parseReasonOptions(reason)
  if (fromReason === null || qid.kind === 'ignore') return null
  return qid.value === null ? { options: fromReason } : { options: fromReason, questionId: qid.value }
}
