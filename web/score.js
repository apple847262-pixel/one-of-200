// A score for a single sequence. The host supplies the SVG's CSS width and height.
const NS = 'http://www.w3.org/2000/svg'
const INK = '#25241f'
const ACCENT = '#ce3925'
const LIMIT = 80
const states = new WeakMap()
const observer = typeof ResizeObserver === 'undefined' ? null :
  new ResizeObserver(entries => {
    for (const { target } of entries) paint(target, states.get(target))
  })

/** frames: [{ index: zero-based selected row, probs: probabilities by row }]. */
export function drawScore(svg, frames = [], total = 200) {
  const state = {
    frames: frames.slice(-LIMIT),
    count: frames.length,
    total: Number.isInteger(total) && total > 0 ? total : 200,
  }
  if (!states.has(svg)) observer?.observe(svg)
  states.set(svg, state)
  paint(svg, state)
}

function paint(svg, state) {
  const w = svg.clientWidth || 1080
  const h = svg.clientHeight || 130
  if (w === state.w && h === state.h) return
  state.w = w
  state.h = h
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  const layer = svg.ownerDocument.createDocumentFragment()
  function add(name, attrs) {
    const node = svg.ownerDocument.createElementNS(NS, name)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    layer.appendChild(node)
  }
  function line(d, stroke, width, opacity) {
    add('path', { d, fill: 'none', stroke, 'stroke-width': width,
      'stroke-linecap': 'round', 'stroke-opacity': opacity })
  }

  // Leave writing room at the start, then tighten the beat as the piece grows.
  const available = Math.max(1, Math.floor(w / 9))
  const frames = state.frames.slice(-available)
  const offset = state.count - frames.length
  const slots = Math.min(available, LIMIT, Math.max(Math.ceil(w / 32), frames.length))
  const dx = w / slots
  const pad = Math.min(11, h * 0.18)
  const height = h - 2 * pad
  const x = i => +((i + 0.5) * dx).toFixed(2)
  const y = j => +(pad + height * (state.total === 1 ? 0.5 : j / (state.total - 1))).toFixed(2)
  let staff = ''
  let ticks = ''
  for (let k = 0; k < 5; k++) staff += `M0 ${pad + height * k / 4}H${w}`
  for (let i = 0; i < slots; i++) {
    const mark = (i + offset) % 4 === 0 ? 4 : 1.5
    ticks += `M${x(i)} ${pad}v-${mark}M${x(i)} ${h - pad}v${mark}`
  }
  line(staff, INK, 0.7, 0.19)
  line(ticks, INK, 0.85, 0.31)

  // Group the up to 16,000 unselected notes into 16 ink weights. The cube
  // root keeps low-probability alternatives visible without a linear baseline.
  const ink = Array(17).fill('')
  const chosen = []
  let melody = ''
  frames.forEach(({ index, probs }, i) => {
    const cx = x(i)
    for (let j = 0; j < Math.min(probs?.length ?? 0, state.total); j++) {
      const p = probs[j]
      if (j === index || !(p > 0 && p <= 1)) continue
      const weight = Math.ceil(16 * Math.cbrt(p))
      ink[weight] += `M${cx} ${y(j)}h0.001`
    }
    if (!Number.isInteger(index) || index < 0 || index >= state.total) return
    const cy = y(index)
    const prev = chosen.at(-1)
    const bend = dx * 0.34
    melody += prev && i === prev.i + 1
      ? `C${prev.cx + bend} ${prev.cy} ${cx - bend} ${cy} ${cx} ${cy}`
      : `M${cx} ${cy}`
    chosen.push({ cx, cy, i })
  })
  const tip = chosen.at(-1)
  if (tip) line(`M${tip.cx} ${pad}V${h - pad}`, ACCENT, 0.85, 0.21)
  ink.forEach((d, i) => {
    if (d) line(d, INK, 0.4 + 4.4 * i / 16, i / 16)
  })
  if (melody) line(melody, ACCENT, 1.1, 0.91)
  for (const { cx, cy } of chosen) add('circle', { cx, cy, r: 2.55, fill: ACCENT })
  if (tip) add('circle', { cx: tip.cx, cy: tip.cy, r: 4.1, fill: 'none',
    stroke: ACCENT, 'stroke-width': 0.75 })
  svg.replaceChildren(layer)
}
