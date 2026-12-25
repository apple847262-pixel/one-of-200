// Keep controls mounted while live choices arrive, including a range being dragged.
const inspectors = new WeakMap()
const icons = {
  close: 'M6 6l12 12M6 18L18 6',
  back: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  search: 'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0'
}

function el(parent, tag, kind, text) {
  const node = parent.ownerDocument.createElement(tag)
  if (kind) node.className = 'dp-' + kind
  if (text != null) node.textContent = text
  parent.append(node)
  return node
}

function icon(parent, name) {
  const make = tag => parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag)
  const svg = make('svg'), path = make('path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', icons[name])
  svg.append(path)
  parent.append(svg)
}

function control(parent, name, action) {
  const button = el(parent, 'button', 'icon')
  button.type = 'button'
  icon(button, name)
  button.onclick = action
  return button
}

function title(node, text) {
  node.title = text
  node.setAttribute('aria-label', text)
}

function pct(p) {
  if (!Number.isFinite(p)) return '—'
  if (p === 0 || p === 1) return p * 100 + '%'
  if (p < 0.0001) return '<0.01%'
  if (p > 0.9999) return '>99.99%'
  return (p * 100).toFixed(2) + '%'
}

function label(token, zh) {
  if (token === ' ') return zh ? '空格' : 'Space'
  if (token === '\n') return zh ? '换行' : 'Newline'
  if (token === '<EOS>') return zh ? '结束符' : 'EOS'
  return token
}

function mount(root) {
  const s = { rows: [], pieces: [], labels: [] }
  root.replaceChildren()
  const sheet = s.sheet = el(root, 'div', 'sheet')
  const head = el(sheet, 'div', 'head')
  s.name = el(head, 'strong')
  s.close = control(head, 'close', () => s.handlers.close())
  const body = s.body = el(sheet, 'div', 'body')
  const stats = el(body, 'dl', 'stats')
  s.values = Array.from({length: 4}, () => {
    const cell = el(stats, 'div')
    s.labels.push(el(cell, 'dt'))
    return el(cell, 'dd')
  })
  s.empty = el(body, 'p', 'empty')
  const detail = s.detail = el(body, 'div', 'detail')
  const step = el(detail, 'div', 'step')
  s.count = el(step, 'strong')
  s.ms = el(step, 'span', 'ms')
  s.prev = control(step, 'back', () => s.handlers.seek(s.at - 1))
  s.next = control(step, 'next', () => s.handlers.seek(s.at + 1))
  const slider = s.slider = el(detail, 'input', 'slider')
  slider.type = 'range'
  slider.min = '1'
  slider.step = '1'
  slider.oninput = () => s.handlers.seek(Number(slider.value))
  s.ranking = el(detail, 'div', 'ranking')
  s.rankTitle = el(s.ranking, 'strong')
  s.top = Array.from({length: 5}, () => {
    const row = el(s.ranking, 'div', 'candidate')
    const name = el(row, 'span', 'name')
    const bar = el(el(row, 'span', 'track'), 'i')
    const number = el(row, 'span', 'number')
    return {row, name, bar, number}
  })
  const history = el(detail, 'details')
  s.sequence = el(history, 'summary')
  s.chips = el(history, 'div', 'chips')
  s.vocab = el(detail, 'details')
  s.vocabTitle = el(s.vocab, 'summary')
  const box = el(s.vocab, 'label', 'find')
  icon(box, 'search')
  s.search = el(box, 'input')
  s.search.type = 'search'
  s.search.autocomplete = 'off'
  s.search.spellcheck = false
  s.list = el(s.vocab, 'div', 'list')
  s.list.tabIndex = 0
  s.noMatch = el(s.vocab, 'p', 'empty')
  s.vocab.ontoggle = () => { if (s.vocab.open) updateList(s) }
  s.search.oninput = () => { s.list.scrollTop = 0; updateList(s) }
  inspectors.set(root, s)
  return s
}

function updateList(s) {
  if (!s.frame) return
  const q = s.search.value.toLowerCase()
  let matches = 0
  s.tokens.forEach((token, id) => {
    if (!s.rows[id]) {
      const row = el(s.list, 'div', 'entry')
      const index = el(row, 'span', 'index', String(id + 1).padStart(3, '0'))
      const name = el(row, 'span', 'name')
      const value = el(row, 'span', 'number')
      s.rows.push({row, index, name, value})
    }
    const {row, name, value} = s.rows[id]
    const caption = label(token, s.zh)
    const aliases = [token, label(token, true), label(token, false), String(id + 1).padStart(3, '0')]
    row.hidden = q !== '' && !aliases.some(v => v.toLowerCase().includes(q))
    if (row.hidden) return
    matches++
    const p = s.frame.probs[id]
    name.textContent = caption
    value.textContent = pct(p)
    row.title = caption + ' · ' + (p * 100).toPrecision(6) + '%'
    row.classList.toggle('dp-selected', s.frame.index === id)
  })
  s.noMatch.hidden = !!matches
  s.list.hidden = !matches
}

function updateChips(s, frames) {
  while (s.pieces.length > frames.length) s.pieces.pop().remove()
  frames.forEach((f, i) => {
    if (!s.pieces[i]) {
      const chip = el(s.chips, 'button', 'piece')
      chip.type = 'button'
      chip.onclick = () => s.handlers.seek(i + 1)
      s.pieces.push(chip)
    }
    const chip = s.pieces[i]
    const text = label(s.tokens[f.index], s.zh)
    if (chip.textContent !== text) chip.textContent = text
    title(chip, (s.zh ? '第 ' + (i + 1) + ' 步' : 'Step ' + (i + 1)) + ' · ' + text)
    if (i + 1 === s.at) chip.setAttribute('aria-current', 'step')
    else chip.removeAttribute('aria-current')
  })
}

/** Cursor is 1-based. A zero cursor indicates no selection yet. */
export function paintPanel(root, run, cursor, zh, {close, seek}) {
  const s = inspectors.get(root)
  const p = s?.sheet.parentNode === root ? s : mount(root)
  const frames = run?.frames || []
  p.handlers = {close, seek}
  p.at = Math.min(Math.max(0, Math.trunc(cursor) || 0), frames.length)
  p.zh = zh
  p.frame = frames[p.at - 1]
  p.tokens = run?.tokens || []
  p.name.textContent = zh ? '决策详情' : 'Decision details'
  title(p.close, zh ? '关闭决策详情' : 'Close decision details')
  const captions = zh ? ['决策步数','总耗时','输入词元','输出词元'] :
    ['Decisions','API time','Input tokens','Output tokens']
  const sum = key => frames.reduce((v,f) => v + (f[key] || 0), 0)
  const duration = sum('ms')
  const stats = [frames.length, !frames.length ? '—' : duration < 1000 ?
    duration + ' ms' : (duration / 1000).toFixed(2) + ' s', sum('usage'), sum('output')]
  p.values.forEach((item,i) => {
    p.labels[i].textContent = captions[i]
    item.textContent = stats[i].toLocaleString('en-US')
  })
  p.empty.textContent = zh ? '第一步完成后，可在这里查看候选词元。' : 'Token probabilities will appear after the first step.'
  p.empty.hidden = !!p.frame
  p.detail.hidden = !p.frame
  if (!p.frame) {
    p.search.value = ''
    p.body.scrollTop = 0
    return
  }
  p.count.textContent = (zh ? '第 ' + p.at + ' 步' : 'Step ' + p.at) + ' / ' + frames.length
  p.ms.textContent = p.frame.ms + ' ms'
  title(p.prev, zh ? '上一步' : 'Previous step')
  title(p.next, zh ? '下一步' : 'Next step')
  p.prev.disabled = p.at <= 1
  p.next.disabled = p.at >= frames.length
  p.slider.disabled = frames.length < 2
  p.slider.max = String(frames.length)
  p.slider.value = String(p.at)
  p.slider.style.setProperty('--dp-fill', (frames.length < 2 ? 0 : (p.at - 1) * 100 / (frames.length - 1)) + '%')
  p.slider.setAttribute('aria-label', zh ? '查看决策步骤' : 'Inspect decision')
  p.slider.setAttribute('aria-valuetext', p.count.textContent)
  p.rankTitle.textContent = zh ? '前五个候选' : 'Top five choices'
  const probs = p.frame.probs
  const order = probs.map((_,i) => i).sort((a,b) =>
    probs[b]-probs[a] || Number(b === p.frame.index) - Number(a === p.frame.index))
  p.top.forEach(({row,name,bar,number},i) => {
    const id = order[i]
    const chosen = id === p.frame.index
    row.classList.toggle('dp-selected', chosen)
    name.textContent = label(p.tokens[id], zh)
    number.textContent = pct(probs[id])
    bar.style.width = (100 * probs[id]) + '%'
    row.title = (chosen ? (zh ? '已选中 · ' : 'Chosen · ') : '') +
      name.textContent + ' · ' + (probs[id]*100).toPrecision(6) + '%'
  })
  p.sequence.textContent = (zh ? '词元序列' : 'Token sequence') + ' · ' + frames.length
  p.vocabTitle.textContent = (zh ? '完整词表' : 'Vocabulary') + ' · ' + p.tokens.length
  p.search.placeholder = zh ? '搜索词元或编号' : 'Search tokens or IDs'
  p.search.setAttribute('aria-label',p.search.placeholder)
  p.list.setAttribute('aria-label',p.vocabTitle.textContent)
  p.noMatch.textContent = zh ? '没有匹配的词元' : 'No matching tokens'
  updateChips(p, frames)
  if (p.vocab.open) updateList(p)
}
