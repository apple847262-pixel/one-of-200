// Keep the transcript byte-for-byte compatible with cli.py. Count code points,
// not UTF-16 units, so emoji consume the same budget here as in Python.
const limit = 8000
const lead = 'Answer the latest question in this conversation.\n'
const length = text => Array.from(text).length
const validPair = pair => pair && typeof pair.user === 'string' && pair.user.trim() &&
  typeof pair.assistant === 'string'

export function makePrompt(pairs, question) {
  if (typeof question !== 'string' || !Array.isArray(pairs) || !pairs.every(validPair))
    throw new TypeError('Expected a question and complete conversation turns.')
  if (length(question) > limit) throw new RangeError('Question exceeds 8,000 characters.')

  const head = lead + '{"history":['
  const tail = '],"question":' + JSON.stringify(question) + '}'
  const rows = pairs.map(({user, assistant}) => JSON.stringify({user, assistant}))
  let remaining = limit - length(head) - length(tail)
  let omitted = rows.length
  while (omitted) {
    const size = length(rows[omitted - 1]) + (omitted === rows.length ? 0 : 1)
    if (size > remaining) break
    remaining -= size
    omitted--
  }
  const prompt = omitted === rows.length ? question : head + rows.slice(omitted).join(',') + tail
  return {prompt, pairs: pairs.slice(omitted), omitted}
}

export function readPrompt(raw) {
  const plain = {question: raw, pairs: []}
  if (typeof raw !== 'string' || !raw.startsWith(lead) || length(raw) > limit) return plain
  try {
    const {history, question} = JSON.parse(raw.slice(lead.length))
    if (!Array.isArray(history) || !history.length || !history.every(validPair) ||
        typeof question !== 'string' || !question.trim()) return plain
    if (makePrompt(history, question).prompt !== raw) return plain
    return {question, pairs: history}
  } catch {
    return plain
  }
}

const probability = n => Number.isFinite(n) && n >= 0 && n <= 1
const reasons = ['eos', 'limit', 'repetition', 'stopped', 'error']
const sameVocab = (a, b) => Array.isArray(a) && Array.isArray(b) &&
  a.length === 200 && b.length === 200 && a.every((t, i) => typeof t === 'string' && t === b[i])

function metadata(raw, vocabulary) {
  if (raw?.model !== 'gemini-decision-2' || raw.lang !== 'en' ||
      !['developer', 'vertex'].includes(raw.provider))
    throw new Error('Expected an English Gemini Decision 2 recording.')
  if (!sameVocab(raw.tokens, vocabulary) || new Set(raw.tokens).size !== 200 ||
      !raw.tokens.includes('<EOS>'))
    throw new Error('The recording uses a different vocabulary.')
  return {model: raw.model, provider: raw.provider, lang: raw.lang, tokens: raw.tokens.slice()}
}

// Only copy fields that belong to the recording. Never re-export import metadata.
function validateTurn(turn, tokens) {
  const {prompt, text, reason, frames: source} = turn || {}
  if (typeof prompt !== 'string' || !prompt.trim() || length(prompt) > limit ||
      typeof text !== 'string' || !reasons.includes(reason) || !Array.isArray(source) ||
      source.length > 512 || (!source.length && !['stopped','error'].includes(reason)))
    throw new Error('Invalid prompt, stop reason or decision count.')

  let answer = ''
  const frames = Array.from(source, (frame, i) => {
    const {index, probs, ms, usage, confidence, output = 0, stop, detail = ''} = frame || {}
    const expected = i === source.length - 1 && ['eos','repetition'].includes(reason)
      ? reason : null
    if (!Number.isInteger(index) || index < 0 || index >= 200 ||
        !Array.isArray(probs) || probs.length !== 200 || !Array.from(probs).every(probability) ||
        Math.abs(probs.reduce((a, b) => a + b, 0) - 1) > 0.005 ||
        Math.max(...probs) - probs[index] > 0.0000011 ||
        !probability(confidence) || !Number.isFinite(ms) || ms < 0 || ms > 86400000 ||
        !Number.isSafeInteger(usage) || usage < 1 || usage > 262144 ||
        output !== 0 || stop !== expected || (tokens[index] === '<EOS>') !== (stop === 'eos') ||
        typeof detail !== 'string' || detail.length > 1000)
      throw new Error('Invalid decision at step ' + (i + 1) + '.')
    if (stop !== 'eos') answer += tokens[index]
    return {index, probs: probs.slice(), ms, usage, confidence, output, stop, detail}
  })
  if (answer !== text) throw new Error('The text does not match the recorded choices.')
  return {prompt, text, frames, reason}
}

export function readRuns(raw, config) {
  const info = metadata(raw, config?.vocabs?.en)
  if (!Object.hasOwn(raw, 'turns')) return [{...info, ...validateTurn(raw, info.tokens)}]
  if (!Array.isArray(raw.turns) || !raw.turns.length) throw new Error('Expected a nonempty chat.')
  return Array.from(raw.turns, turn => ({...info, ...validateTurn(turn, info.tokens)}))
}

export function chatFile(runs) {
  if (!Array.isArray(runs) || !runs.length) throw new Error('No recordings to export.')
  const info = metadata(runs[0], runs[0]?.tokens)
  const turns = Array.from(runs, run => {
    if (run?.provider !== info.provider || run.model !== info.model || run.lang !== info.lang ||
        !sameVocab(run.tokens, info.tokens)) throw new Error('These recordings have different settings.')
    return validateTurn(run, info.tokens)
  })
  if (turns.length === 1) return {...info, ...turns[0]}
  return {...info, turns: turns.map(turn => ({question: readPrompt(turn.prompt).question, ...turn}))}
}
