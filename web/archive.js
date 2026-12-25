import { saveReceipt } from './receipt.js'

const $ = id => document.getElementById(id)
const ui = (en, zh) => document.documentElement.lang.startsWith('zh') ? zh : en
function localizedError(en, zh) {
  const error = new Error(ui(en, zh))
  error.localize = () => ui(en, zh)
  return error
}
const recent = []
const recordings = new Map()
const probability = p => Number.isFinite(p) && p >= 0 && p <= 1
const reasons = ['eos', 'limit', 'repetition', 'stopped', 'error']
let config, openRun

// Check the complete trace, then copy only public fields. Never render file HTML.
function validate(data) {
  const fail = (en, zh) => { throw localizedError(en, zh) }
  if (!data || data.model !== 'gemini-decision-2' || data.lang !== 'en' ||
      !['developer', 'vertex'].includes(data.provider))
    fail('Choose an English One of 200 recording.', '请选择使用英文词表的 One of 200 记录。')
  const {model, lang, provider, prompt, text, tokens, reason} = data
  if (!Array.isArray(tokens) || tokens.length !== 200 ||
      tokens.some((token, i) => token !== config.vocabs.en[i]))
    fail('The recording uses a different vocabulary.', '这份记录使用了另一套词表，无法回放。')
  if (typeof prompt !== 'string' || !prompt.trim() || [...prompt].length > 8000 ||
      typeof text !== 'string' || !reasons.includes(reason) ||
      !Array.isArray(data.frames) || !data.frames.length || data.frames.length > 512)
    fail('Expected a prompt and 1–512 recorded decisions.', '记录里需要有提问和 1 至 512 步选择。')

  let answer = ''
  const frames = data.frames.map((frame, i) => {
    const {index, probs, ms, usage, confidence, output = 0, stop, detail = ''} = frame || {}
    const expected = i === data.frames.length - 1 && ['eos','repetition'].includes(reason)
      ? reason : null
    if (!Number.isInteger(index) || index < 0 || index >= 200 ||
        !Array.isArray(probs) || probs.length !== 200 || !probs.every(probability) ||
        Math.abs(probs.reduce((a, b) => a + b, 0) - 1) > 0.005 ||
        Math.max(...probs) - probs[index] > 0.0000011 ||
        !probability(confidence) || !Number.isFinite(ms) || ms < 0 || ms > 86400000 ||
        !Number.isSafeInteger(usage) || usage < 1 || usage > 262144 ||
        output !== 0 || stop !== expected || (tokens[index] === '<EOS>') !== (stop === 'eos') ||
        typeof detail !== 'string' || detail.length > 1000)
      fail('Invalid decision at step ' + (i + 1) + '.', '第 ' + (i + 1) + ' 步的选择数据无效。')
    if (stop !== 'eos') answer += tokens[index]
    return {index, probs, ms, usage, confidence, output, stop, detail}
  })
  if (answer !== text) fail('The text does not match the recorded choices.', '按记录拼出的答案与原文不一致。')
  return {model, provider, lang, prompt, text, tokens, frames, reason}
}

export async function example(name) {
  if (!config.examples.includes(name) || !/^[a-z0-9_-]+$/i.test(name))
    throw new Error(ui('Unknown recording.', '找不到这份记录。'))
  if (!recordings.has(name)) {
    const pending = fetch('/examples/' + name + '.json').then(async response => {
      if (!response.ok) throw new Error(ui('Recording unavailable.', '这份记录暂时无法加载。'))
      return validate(await response.json())
    }).catch(error => { recordings.delete(name); throw error })
    recordings.set(name, pending)
  }
  return structuredClone(await recordings.get(name))
}

const labels = new WeakMap()
function labelFor(element, localize) {
  labels.set(element, localize)
  element.textContent = localize()
}

function row(run) {
  const button = document.createElement('button')
  button.className = 'pick'
  const label = document.createElement('span')
  const size = document.createElement('b')
  label.textContent = button.title = run.prompt
  labelFor(size, () => run.frames.length + ui(run.frames.length === 1 ? ' step' : ' steps', ' 步'))
  button.append(label, size)
  button.onclick = () => {
    $('drawer').close()
    openRun(structuredClone(run))
  }
  return button
}

export function remember(run) {
  if (!run?.frames?.length) return
  recent.unshift(structuredClone(run))
  if (recent.length > 20) recent.pop()
  const title = document.createElement('h3')
  labelFor(title, () => ui('This session', '本次作案记录'))
  $('recent').replaceChildren(title, ...recent.map(row))
  $('runCount').textContent = String(recent.length)
}

function downloadJSON(run) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(run)], {type:'application/json'}))
  const link = document.createElement('a')
  link.href = url
  link.download = 'one-of-200-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
  document.body.append(link)
  try { link.click() } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}

function importFile(data) {
  if (!Array.isArray(data?.turns)) return [validate(data)]
  if (!data.turns.length || data.turns.length > 20)
    throw localizedError('Open a chat with 1–20 turns.', '请选择包含 1 至 20 轮对话的聊天记录。')
  return data.turns.map(turn => validate({
    ...turn, model:data.model, provider:data.provider, lang:data.lang, tokens:data.tokens
  }))
}

export function initArchive(settings, {onOpen, getRun, getVisibleText, toast}) {
  config = settings
  openRun = onOpen
  const drawer = $('drawer')
  const status = document.createElement('p')
  status.className = 'explainer'
  status.setAttribute('role', 'status')
  status.hidden = true
  $('examples').before(status)
  // Update existing nodes in place. No reload, fetch, or loss of keyboard focus.
  window.addEventListener('languagechange', () => {
    for (const element of drawer.querySelectorAll('p, h3, b')) {
      const localize = labels.get(element)
      if (localize) element.textContent = localize()
    }
  })
  // A stale File.text() result must not replace a new draft or a newer import.
  let revision = 0
  function cancelImport() {
    revision++
    status.hidden = true
  }
  $('historyBtn').onclick = () => {
    cancelImport()
    drawer.showModal()
  }
  drawer.addEventListener('close', () => { if (!drawer.open) cancelImport() })
  $('prompt').addEventListener('input', cancelImport)
  $('save').onclick = () => {
    if (getRun()?.frames?.length) $('exports').showModal()
    else toast(ui('Run a decision first.', '先让它做一道选择题，再导出记录。'))
  }
  $('copy').onclick = async () => {
    try {
      const text = getVisibleText ? getVisibleText() : getRun()?.text
      if (!text) return toast(ui('No response to copy.', '它还没开口，暂时没有内容可复制。'))
      await navigator.clipboard.writeText(text)
      toast(ui('Response copied.', '已复制当前显示的回答。'))
    } catch { toast(ui('Copy unavailable. Select the response to copy it.', '无法自动复制，请选中回答后手动复制。')) }
  }
  for (const format of ['png', 'json']) {
    $(format).onclick = async () => {
      $('exports').close()
      try {
        const run = getRun()
        if (!run?.frames?.length) return toast(ui('No decisions to export.', '还没有可导出的选择记录。'))
        if (format === 'png') await saveReceipt(run)
        else downloadJSON(run)
      } catch { toast(ui('Export failed. Please try again.', '导出失败，请重试。')) }
    }
  }
  const input = $('file')
  $('import').onclick = () => {
    cancelImport()
    input.click()
  }
  input.onchange = async () => {
    const file = input.files[0]
    input.value = ''
    if (!file || !drawer.open) return
    const ticket = ++revision
    const current = () => drawer.open && ticket === revision
    labelFor(status, () => ui('Reading recording…', '正在翻阅案卷…'))
    status.className = 'explainer'
    status.hidden = false
    try {
      if (file.size > 8 * 1024 * 1024) throw localizedError('Choose a recording smaller than 8 MB.', '文件过大，请选择不超过 8 MB 的记录。')
      const raw = await file.text()
      if (!current()) return
      const runs = importFile(JSON.parse(raw))
      if ($('historyBtn').disabled) throw localizedError('Finish the current run before opening a file.', '请先结束当前运行，再打开文件。')
      runs.forEach(remember)
      drawer.close()
      onOpen(runs.at(-1))
      if (runs.length > 1) toast(ui('Imported ' + runs.length + ' turns. View them in Runs.',
        '已导入 ' + runs.length + ' 轮对话，可在记录中查看。'))
    } catch (error) {
      if (!current()) return
      status.className = 'red'
      labelFor(status, error.localize || (error instanceof SyntaxError
        ? () => ui('Invalid JSON file.', '文件不是有效的 JSON。')
        : () => ui('Could not read this file.', '无法读取这个文件，请重新选择。')))
      status.scrollIntoView({block: 'nearest'})
    }
  }
  const list = $('examples')
  list.replaceChildren()
  for (const name of config.examples) {
    const placeholder = document.createElement('p')
    placeholder.className = 'explainer'
    labelFor(placeholder, () => ui('Loading ' + name + '…', '正在加载「' + name + '」…'))
    list.append(placeholder)
    example(name).then(run => placeholder.replaceWith(row(run))).catch(() => {
      labelFor(placeholder, () => ui(name + ' is unavailable.', '「' + name + '」暂时无法回放。'))
    })
  }
}
