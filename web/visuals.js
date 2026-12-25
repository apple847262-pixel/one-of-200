import { drawScore } from './score.js'

const byId = id => document.getElementById(id)
const grid = byId('grid')
const top = byId('top')
const display = t => t === ' ' ? 'SPACE' : t === '\n' ? 'NL' : t === '<EOS>' ? 'EOS' : t
const local = (zh, en) => document.documentElement.lang.startsWith('zh') ? zh : en
const name = t => t === ' ' ? local('空格', 'Space') : t === '\n' ? local('换行', 'Newline') :
  t === '<EOS>' ? local('交卷', 'End of sequence') : t
const number = n => String(n).padStart(3, '0')
const pct = p => p == null ? '—' : p === 0 ? '0%' : p < .0001 ? '<0.01%' :
  p > .9995 && p < 1 ? '>99.95%' : (p * 100).toFixed(p >= .1 ? 1 : 2) + '%'

// Opaque fills avoid blending the paper into the darker lines behind each cell.
function tint(p) {
  const t = Math.min(.85, Math.pow(p, .38))
  return 'rgb(' + [248 - 9 * t, 247 - 153 * t, 242 - 192 * t].map(Math.round).join(',') + ')'
}

let cells = [], vocab = [], current, pinned = -1, active = -1, hover = -1

function inspect(index = hover >= 0 ? hover : pinned >= 0 ? pinned : current?.index) {
  cells[active]?.classList.remove('inspected')
  active = index ?? -1
  const left = byId('inspectLeft')
  const right = byId('inspectRight')
  if (!cells[active]) {
    left.textContent = local('点个词元，看看它的胜算', 'Select a token to inspect')
    right.textContent = '001 – ' + number(cells.length)
    return
  }
  if (active !== current?.index || active === pinned) cells[active].classList.add('inspected')
  left.textContent = '#' + number(active + 1) + '  /  ' + name(vocab[active])
  right.textContent = !current ? local('还没开选', 'No decision yet') : active === current.index ?
    local('已选中 · ', 'Chosen · ') + pct(current.confidence ?? current.probs[active]) :
    local('概率 ', 'P = ') + pct(current.probs[active])
}

function pin(index) {
  pinned = pinned === index ? -1 : index
  hover = -1
  inspect()
}

function init(tokens) {
  vocab = [...tokens]
  active = pinned = hover = -1
  cells = vocab.map((token, i) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.tabIndex = i ? -1 : 0
    el.textContent = display(token)
    if (el.textContent.length >= 6) el.className = 'short'
    el.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'touch') inspect(hover = i)
    })
    el.addEventListener('focus', () => {
      const previous = grid.querySelector('[tabindex="0"]')
      if (previous) previous.tabIndex = -1
      el.tabIndex = 0
      inspect(i)
    })
    el.addEventListener('click', () => pin(i))
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        pinned = hover = -1
        inspect()
        return
      }
      if (!e.key.startsWith('Arrow') && e.key !== 'Home' && e.key !== 'End') return
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
      const destinations = { ArrowUp: i - columns, ArrowDown: i + columns,
        ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: vocab.length - 1 }
      e.preventDefault()
      hover = -1
      cells[destinations[e.key]]?.focus()
    })
    return el
  })
  grid.replaceChildren(...cells)
  grid.onpointerleave = () => { hover = -1; inspect() }
  grid.onfocusout = () => inspect()
}

function ranks() {
  const ids = current ? vocab.map((_, i) => i).sort((a, b) =>
    current.probs[b] - current.probs[a] || (b === current.index) - (a === current.index)
  ).slice(0, 4) : [-1, -1, -1, -1]
  top.replaceChildren(...ids.map(i => {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'rank' + (i === current?.index ? ' winner' : '')
    const label = document.createElement('span')
    const meter = document.createElement('i')
    const bar = document.createElement('b')
    const value = document.createElement('span')
    const p = current?.probs[i]
    label.textContent = i < 0 ? '—' : display(vocab[i])
    bar.style.width = (p || 0) * 100 + '%'
    value.textContent = pct(p)
    if (i >= 0) row.setAttribute('aria-label', local('查看词元 ', 'Inspect token ') + name(vocab[i]) +
      ' · ' + pct(p) + (i === current.index ? local(' · 已选中', ' · Chosen') : ''))
    meter.append(bar)
    row.append(label, meter, value)
    row.disabled = i < 0
    row.onclick = () => pin(i)
    row.onpointerenter = () => { if (i >= 0) inspect(hover = i) }
    row.onpointerleave = () => { hover = -1; inspect() }
    return row
  }))
}

/** Cursor is the number of completed decisions visible in this view. */
export function showChoices(tokens, frames, cursor) {
  grid.setAttribute('aria-label', local('全部 200 个选项。选择词元查看概率。', 'All 200 choices. Select a token to inspect its probability.'))
  byId('score').setAttribute('aria-label', local('各步选中的词元编号', 'The selected token index at each step'))
  if (vocab.length !== tokens.length || tokens.some((t, i) => t !== vocab[i])) init(tokens)
  const shown = frames.slice(0, Math.max(0, cursor))
  const used = new Set(shown.map(f => f.index))
  current = shown.at(-1)
  if (!current) pinned = hover = -1
  cells.forEach((cell, i) => {
    const p = current?.probs[i]
    const selected = i === current?.index
    cell.classList.toggle('chosen', selected)
    cell.classList.toggle('used', used.has(i))
    if (p > 0) cell.style.setProperty('--bg', tint(p))
    else cell.style.removeProperty('--bg')
    cell.title = '#' + number(i + 1) + ' · ' + name(vocab[i]) +
      (current ? ' · ' + pct(p) : '') + (selected ? local(' · 已选中', ' · Chosen') : '')
    cell.setAttribute('aria-label', cell.title)
    if (selected) cell.setAttribute('aria-current', 'true')
    else cell.removeAttribute('aria-current')
  })
  byId('stepnum').textContent = current ?
    local('第 ' + shown.length + ' 步', 'Step ' + number(shown.length)) + ' · ' + Math.round(current.ms) + local(' 毫秒', ' ms') :
    local('等你出题', 'Awaiting input')
  inspect()
  ranks()
  drawScore(byId('score'), shown, vocab.length)
}
