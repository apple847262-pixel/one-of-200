// Keep records exportable by the CLI and the studio, even after resuming.
const probability = n => Number.isFinite(n) && n >= 0 && n <= 1
function readFrame(raw, tokens, historical = false) {
  const { index, probs, confidence, usage, ms, stop, detail = '' } = raw || {}
  const output = historical && raw?.output === undefined ? 0 : raw?.output
  if (!Number.isInteger(index) || index < 0 || index >= 200 ||
      !Array.isArray(probs) || probs.length !== 200 || !Array.from(probs).every(probability) ||
      Math.abs(probs.reduce((a, b) => a + b, 0) - 1) > .005 ||
      Math.max(...probs) - probs[index] > .0000011 ||
      !probability(confidence) || !Number.isSafeInteger(usage) || usage < 1 || usage > 262144 ||
      output !== 0 || !Number.isFinite(ms) || ms < 0 || ms > 86400000 ||
      ![null, 'eos', 'repetition'].includes(stop) || (tokens[index] === '<EOS>') !== (stop === 'eos') ||
      typeof detail !== 'string' || detail.length > 1000) return null
  return { index, probs: probs.slice(), confidence, usage, output, ms, stop, detail }
}

// One answer per Loop. Only successful decisions advance the prefix.
export class Loop {
  #config
  #notify
  #options
  #timer
  #request
  #state = { run: null, mode: 'idle', pending: false, error: '', retryIn: 0 }

  constructor(config, onChange) {
    this.#config = config
    this.#notify = onChange
  }

  get state() { return this.#state }

  #emit(changes) {
    this.#state = { ...this.#state, ...changes }
    this.#notify(this.#state)
  }

  start(prompt, { limit = 48, guard = true, delay = 0, single = false, prior = null } = {}) {
    const { provider, model, vocabs, nonce } = this.#config
    const tokens = vocabs?.en
    if (this.state.mode !== 'idle') throw new Error('Create a new loop for each answer.')
    if (provider === 'offline') throw new Error(this.#config.warning || 'Offline mode.')
    if (!['developer', 'vertex'].includes(provider) || model !== 'gemini-decision-2' ||
        !Array.isArray(tokens) || tokens.length !== 200 || !tokens.includes('<EOS>') ||
        new Set(tokens).size !== 200 || !Array.from(tokens).every(t => typeof t === 'string' && t) ||
        !nonce) throw new Error('Invalid studio configuration.')
    if (typeof prompt !== 'string' || !prompt.trim() || [...prompt].length > 8000)
      throw new Error('Enter a prompt of 1 to 8,000 characters.')
    if (!Number.isInteger(limit) || limit < 1 || limit > 512 ||
        !Number.isFinite(delay) || delay < 0 || delay > 2147483647 ||
        typeof guard !== 'boolean' || typeof single !== 'boolean')
      throw new Error('Invalid step limit, pacing or repetition guard.')
    const frames = []
    if (prior !== null) {
      if (prior.model !== model || prior.provider !== provider || prior.lang !== 'en' ||
          prior.prompt !== prompt || !['error', 'limit', 'stopped'].includes(prior.reason) ||
          !Array.isArray(prior.tokens) || prior.tokens.length !== tokens.length ||
          tokens.some((token, i) => token !== prior.tokens[i]) ||
          !Array.isArray(prior.frames))
        throw new Error('This recording cannot be resumed with these settings.')
      if (prior.frames.length >= limit) throw new Error('Raise the step limit before continuing.')
      for (const raw of prior.frames) {
        const frame = readFrame(raw, tokens, true)
        if (!frame || frame.stop) throw new Error('This recording cannot be resumed with these settings.')
        frames.push(frame)
      }
      if (prior.text !== frames.map(f => tokens[f.index]).join(''))
        throw new Error('This recording cannot be resumed with these settings.')
    }
    this.#options = { limit, guard, delay, single }
    const run = { model, provider, lang: 'en', tokens: tokens.slice(), prompt,
      frames, text: prior?.text || '', reason: '' }
    this.#state = { ...this.#state, run }
    this.#step(0)
  }

  pause() {
    if (this.state.mode !== 'running') return
    clearTimeout(this.#timer)
    this.#emit({ mode: this.#request ? 'pausing' : 'paused', retryIn: 0 })
  }

  resume(single = false) {
    if (this.state.mode !== 'paused') return
    if (typeof single !== 'boolean') throw new Error('Invalid step mode.')
    this.#options.single = single
    this.#step(0)
  }

  stop() {
    if (this.state.mode === 'idle' || this.state.mode === 'done') return
    this.#finish('stopped')
  }

  #finish(reason, error = '') {
    clearTimeout(this.#timer)
    this.#request?.abort()
    this.#request = null
    this.#emit({ run: { ...this.state.run, reason }, mode: 'done', pending: false, error, retryIn: 0 })
  }

  #retry(attempt, seconds, error) {
    if (this.#options.single || this.state.mode === 'pausing' || attempt >= 2) {
      this.#emit({ mode: 'paused', pending: false, error, retryIn: 0 })
      return
    }
    const tick = left => {
      if (!left) return this.#step(attempt + 1)
      this.#timer = setTimeout(() => tick(left - 1), 1000)
      this.#emit({ pending: false, error, retryIn: left })
    }
    tick(Math.max(1, Math.min(120, Math.ceil(seconds))))
  }

  async #step(attempt) {
    const { run } = this.state
    const { guard, delay, limit, single } = this.#options
    const request = new AbortController()
    this.#request = request
    this.#emit({ mode: 'running', pending: true, error: '', retryIn: 0 })
    if (this.#request !== request) return
    let response, frame
    try {
      response = await fetch('/api/step', {
        method: 'POST', signal: request.signal,
        headers: { 'Content-Type': 'application/json', 'X-Performance': this.#config.nonce },
        body: JSON.stringify({ prompt: run.prompt, lang: 'en', guard,
          indices: run.frames.map(f => f.index) })
      })
      frame = await response.json()
    } catch {
      if (this.#request !== request) return
      this.#request = null
      if (response) return this.#finish('error', 'Malformed response from the local studio.')
      return this.#retry(attempt, 2, 'Failed to fetch')
    }
    // Even a transport that ignores abort() cannot append a late decision.
    if (this.#request !== request) return
    this.#request = null
    if (!response.ok) {
      const error = typeof frame?.error === 'string' && frame.error || 'Request failed.'
      if (Number.isFinite(frame?.retry) && frame.retry > 0)
        return this.#retry(attempt, frame.retry, error)
      return this.#finish('error', error)
    }
    frame = readFrame(frame, run.tokens)
    if (!frame) return this.#finish('error', 'Invalid selection from the local studio.')
    const token = run.tokens[frame.index]
    const next = { ...run, frames: [...run.frames, frame],
      text: token === '<EOS>' ? run.text : run.text + token }
    this.#state = { ...this.#state, run: next }
    if (frame.stop || next.frames.length >= limit) return this.#finish(frame.stop || 'limit')
    const paused = single || this.state.mode === 'pausing'
    if (!paused) this.#timer = setTimeout(() => this.#step(0), delay)
    this.#emit({ mode: paused ? 'paused' : 'running', pending: false })
  }
}
