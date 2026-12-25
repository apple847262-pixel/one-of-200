import {showChoices} from './visuals.js'
import {initArchive, remember, example} from './archive.js'

// Match cli.py's compact transcript and Python's Unicode code point count.
const limit = 8000
const lead = 'Answer the latest question in this conversation.\n'
const length = text => Array.from(text).length
const validPair = pair => pair && typeof pair.user === 'string' && pair.user.trim() &&
  typeof pair.assistant === 'string'

function makePrompt(pairs, question) {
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

function readPrompt(raw) {
  const plain = {question: raw, pairs: []}
  if (typeof raw !== 'string' || !raw.startsWith(lead) || length(raw) > limit) return plain
  try {
    const {history, question} = JSON.parse(raw.slice(lead.length))
    if (!Array.isArray(history) || !history.length || !history.every(validPair) ||
        typeof question !== 'string' || !question.trim()) return plain
    // Reject unexpected properties, duplicate keys and noncanonical encodings.
    if (makePrompt(history, question).prompt !== raw) return plain
    return {question, pairs: history}
  } catch {
    return plain
  }
}

function renderContext(container, pairs, onClear) {
  const expanded = container.querySelector('details')?.open
  container.replaceChildren()
  container.hidden = !pairs.length
  if (!pairs.length) return
  function add(parent, tag, cls, text) {
    const el = document.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    parent.append(el)
    return el
  }
  const details = add(container, 'details', 'context-details')
  details.open = Boolean(expanded)
  add(details, 'summary', '', trUI('Context · ' + pairs.length + (pairs.length === 1 ? ' turn' : ' turns'),'附带前文 · '+pairs.length+' 轮'))
  const list = add(details, 'div', 'context-turns')
  for (const {user, assistant} of pairs) {
    const turn = add(list, 'div', 'context-turn')
    add(turn, 'p', 'context-user', user)
    add(turn, 'p', 'context-assistant', assistant)
  }
  if (typeof onClear === 'function') {
    const clear = add(container, 'button', 'context-clear quiet', trUI('Clear context','清空前文'))
    clear.type = 'button'
    clear.onclick = onClear
  }
}


// Capture only the original UI labels, never model output, user input or history.
function translateStatic(chinese) {
  if (!translateStatic.entries) {
    const labels = new Map(Object.entries({
      'How it works': '原理说明',
      'Runs': '记录',
      'Your prompt': '你的提问',
      'New': '新对话',
      'Stop': '停止',
      'Step': '单步',
      'Response': '模型口供',
      'Follow up': '追问',
      'Export': '导出',
      'Continue': '续跑',
      'Decisions': '决策次数',
      'Input tokens': '输入词元',
      'Output tokens': '输出词元',
      'API time': '接口耗时',
      'Decision trace': '决策轨迹',
      'Token ID × step': '词元编号 × 步数',
      'Vocabulary': '英文词表',
      'Low': '低',
      'High': '高',
      'Top choices': '本轮候选',
      'ONE OF 200 / ENGLISH': 'ONE OF 200  /  英文词表',
      'Review a recording without sending a request.': '回放只读本地记录，不调用模型。旧话重提，分文不取。',
      'Recorded examples': '实测档案',
      'Open JSON': '导入 JSON',
      'Run settings': '复健设置',
      'Step limit': '步数上限',
      '1–512 decisions per run, including the end marker.': '每次最多走 1–512 步。决定闭嘴也算一步。',
      'Pacing': '决策间隔',
      'As fast as possible': '全速 · 不等了',
      'Live · +0.25 s': '正常 · 等 0.25 秒',
      'Slow · +0.75 s': '慎重 · 等 0.75 秒',
      'Gentle · +1.6 s': '逐级审批 · 等 1.6 秒',
      'Extra time between live requests. Slower runs can help with rate limits.': '每次收到结果后额外等待的时间。遇到限流时，可以调慢一点。',
      'Stop persistent repetition': '连续复读时停机',
      'Stops the loop without changing any selection.': '只负责喊停，已经选出来的字一律保留。',
      'Done': '确定',
      'Export this run': '导出本次记录',
      'Includes your prompt and the full recorded response.': '导出会包含提问、上下文和完整回答。分享前记得检查隐私。',
      'Print a receipt': '开具返厂维修单',
      'Save all probabilities': '保存每一步的全部概率',
      'One of 200': '技术事故报告',
      'A classifier plays a writer. Gemini Decision 2 gets a single multiple-choice question with the same 200 options every time.': '谷歌让 Gemini Decision 2 做选择题。赤石科技连夜出题，把它的写字功能焊了回去。',
      'Send your prompt and the exact answer so far.': '把你的问题和它已经写出的原文一起发回去。',
      'Append the selected word, letter, digit, space or symbol. The model can spell missing words.': '每轮从同一张 200 项英文词表里选一项，原样接在末尾。缺词就逐个拼字母，连空格也要单独审批。',
      'Repeat until it selects': '反复出题，直到它选中结束符',
      ', hits a limit or you stop it.': '、达到步数上限，或你手动叫停。',
      'The API reports zero generated tokens. It still counts the full input on every step. Live runs use your configured Google project and may incur charges.': '接口记录的输出词元是零。每一步的完整输入仍会计入用量，实时运行会使用你配置的 Google 项目，可能产生费用。',
      'Use Follow up to include the previous turns in your next prompt. New starts a fresh conversation.': '点「追问」带上前面的对话，点「新对话」从头开始。',
      'Click a token under the answer to inspect its decision. The grid shows the probabilities for that step. A replay uses stored data only.': '点击回答下方的词元，就能在词表里查看那一步全部选项的概率。回放只使用本地记录。',
      'Prompts are sent to Google only during live decisions. This page keeps recent runs in memory until you reload. The key stays on your local server.': '只有实时决策才会把提问发给 Google。最近记录仅保存在当前页面内存里，刷新后会清空。密钥由本机服务保管。',
      'Give the model a short task…': '随便问点什么，它只能用英文词表回答…',
      'Choose exactly one next token': '请求一次，让模型只选下一个词元',
      'Copy response': '复制当前可见的回答',
      'Selected tokens': '已选词元',
      'Replay recorded choices locally': '在本地回放，不调用模型',
      'View decision': '查看决策步骤',
      'The selected token index at each step': '每一步选中的词元编号',
      'All 200 choices. Select a token to inspect its probability.': '全部 200 个选项。选择一个词元查看它的概率。',
      'Close': '关闭'
    }))
    const entries = []
    const skip = '.brand,#brand,#language,#lang,#langToggle,#locale,#run,#badge,#source,#replay,#model,#connection,#settingLabel,#foot,#answer,#prompt,#piecebar,#grid,#top,#context,#recent,#examples,#notice,#toast,script,style,svg'
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest(skip)) continue
      const en = node.data
      const key = en.trim().replace(/\s+/g, ' ')
      if (!labels.has(key)) continue
      const element = node
      const zh = en.replace(/\S[\s\S]*\S|\S/, labels.get(key))
      entries.push(isChinese => { element.data = isChinese ? zh : en })
    }
    for (const element of document.querySelectorAll('[aria-label],[title],[placeholder]')) {
      if (element.matches('#run') || element.closest('#context,#recent,#examples,#toast,#top,#grid button,#piecebar button')) continue
      for (const attr of ['aria-label', 'title', 'placeholder']) {
        const en = element.getAttribute(attr)
        if (labels.has(en)) entries.push(isChinese => element.setAttribute(attr, isChinese ? labels.get(en) : en))
      }
    }
    translateStatic.entries = entries
  }
  for (const apply of translateStatic.entries) apply(chinese)
}

// Translate known service messages only. Preserve unfamiliar text for diagnosis.
function chineseError(message) {
  if (typeof message !== 'string' || !message) return message
  const copy = {
    'Offline mode. Only saved runs can be played.': '离线模式仅支持回放已有记录。',
    'Loopback access only.': '仅允许从本机访问。',
    'Page not found.': '找不到这个页面。',
    'Missing asset. Check your installation.': '缺少页面资源，请检查项目文件是否完整。',
    'Local session expired. Reload this page.': '本地会话已过期，请刷新页面。',
    'Endpoint not found.': '找不到这个接口。',
    'Expected JSON.': '请提交 JSON 格式的数据。',
    'Malformed or oversized submission.': '提交的内容格式有误或过大。',
    'Another decision is in progress.': '上一道选择题还没交卷，请稍候。',
    'Check input length, vocabulary and previous choices.': '请检查输入长度、词表和已选词元。',
    'Unknown provider.': '无法识别 API 通道。',
    'Set GOOGLE_CLOUD_PROJECT to your Vertex project ID.': '请将 GOOGLE_CLOUD_PROJECT 设为 Vertex 项目 ID。',
    'Set VERTEX_ACCESS_TOKEN or a project-bound VERTEX_API_KEY.': '请设置 VERTEX_ACCESS_TOKEN 或绑定项目的 VERTEX_API_KEY。',
    'Set GEMINI_DEV_API_KEY or GEMINI_API_KEY to go live. Replays are available offline.': '请设置 GEMINI_DEV_API_KEY 或 GEMINI_API_KEY 后重启服务。现在仍可离线回放。',
    'Step count out of range.': '决策步数超出范围。',
    'History contains an invalid index or an end marker.': '历史记录里有无效的词元编号或结束符。',
    'Incomplete or invalid Decision 2 response. No selection appended.': 'Decision 2 返回的数据不完整或无效，本步未追加词元。',
    'Daily project quota reached. Stopping.': '项目今日额度已用完，已停止请求（HTTP 429）。',
    'Google rate limit reached.': '触发了 Google 的频率限制（HTTP 429）。',
    'Request rejected (HTTP 400). Check the key, vocabulary and prompt.': '请求被拒绝（HTTP 400），请检查密钥、词表和提示词。',
    'Response too large.': '返回的数据过大。',
    'HTTPS certificate verification failed.': 'HTTPS 证书验证失败。',
    'Google connection dropped or timed out.': '与 Google 的连接已中断或超时。',
    'Malformed response or configuration.': '响应或配置格式有误。',
    'Invalid vocabulary or repetition guard.': '词表或复读保护设置无效。',
    'Could not reach the local studio. Restart app.py, then reload this page.': '本地服务没有响应。请重启 app.py，再刷新页面。',
    'Studio offline': '本地服务已离线。',
    'Request failed.': '请求失败。',
    'Failed to fetch': '无法连接本地服务，请检查 app.py 是否仍在运行。',
    'NetworkError when attempting to fetch resource.': '无法连接本地服务，请检查 app.py 是否仍在运行。',
    'Load failed': '加载失败，请检查本地服务是否仍在运行。',
    'Stopped. A request already sent to Google may still count toward usage.': '已停止。刚才发给 Google 的请求仍可能计入用量。',
    'Could not load the recording. Try a new prompt.': '这份记录加载失败，换个问题试试。',
    'Question exceeds 8,000 characters.': '问题超过了 8,000 个字符。',
    'Expected a question and complete conversation turns.': '提问或历史对话不完整。'
  }
  if (Object.hasOwn(copy, message)) return copy[message]
  const retry = /^(.+) Retrying in (\d+)s \((\d+)\/(\d+)\)\.$/.exec(message)
  if (retry) return chineseError(retry[1]) + ' ' + retry[2] + ' 秒后重试（' + retry[3] + '/' + retry[4] + '）。'
  const safe = ' The prefix is safe. Resume to retry this step.'
  if (message.endsWith(safe)) return chineseError(message.slice(0, -safe.length)) + ' 已保留前文，继续运行即可重试本步。'
  return message
    .replace(/^Google temporarily unavailable \(HTTP (\d+)\)\.$/, 'Google 服务暂时不可用（HTTP $1）。')
    .replace(/^Access denied \(HTTP (\d+)\)\. Check credentials and project permissions\.$/, '访问被拒绝（HTTP $1），请检查凭据和项目权限。')
    .replace(/^Google request failed \(HTTP (\d+)\)\. No fallback\.$/, 'Google 请求失败（HTTP $1），未切换到其他模型。')
    .replace(/^The same (\d+)-token sequence repeated (\d+) times\.$/, '同一段 $1 个词元连着出现了 $2 次，已叫停复读。')
    .replace(/^Use the en vocabulary and a prompt of 1 to (\d+) characters\.$/, '请使用英文词表，提示词长度应为 1 到 $1 个字符。')
    .replace(/^Omitted (\d+) older turn\(s\) to fit the context\.$/, '为容纳本次提问，已略过最早的 $1 轮对话。')
    .replace(/^Raise the step limit above (\d+), then click Continue\.$/, '请把步数上限调到 $1 以上，再点「续跑」。')
}

let chinese = new URLSearchParams(location.search).get('lang') !== 'en'
function trUI(en,zh){return chinese?zh:en}
function language(){
  document.documentElement.lang=trUI('en','zh-CN')
  translateStatic(chinese)
  document.title=trUI('One of 200 — Decision 2 playground','赤石科技 · 大模型复健中心 | One of 200')
  $('language').textContent=trUI('中文','EN')
  $('brandName').textContent=trUI('One of 200','赤石科技')
  $('publisher').textContent=trUI('ONE OF 200   /   ENGLISH','赤石科技  /  ONE OF 200 · 英文词表')
  $('slogan').hidden=!chinese
  $('settingLabel').textContent=$('limit').value+trUI(' steps',' 步')
  window.dispatchEvent(new Event('languagechange'))
}

const $ = id => document.getElementById(id)
const fmt = n => n.toLocaleString('en-US')
const visible = s => s === ' ' ? '␣' : s === '\n' ? '↵' : s === '<EOS>' ? 'EOS' : s
const wait = ms => new Promise(r => setTimeout(r, ms))
language()
const reasons = {eos:'EOS selected', limit:'Step limit', repetition:'Repetition stopped', stopped:'Stopped', error:'Interrupted'}
const labels={eos:'已交卷', limit:'步数用完', repetition:'复读保护', stopped:'手动停止', error:'中断'}
const config = await fetch('/api/config').then(r => {
  if (!r.ok) throw new Error('Unavailable')
  return r.json()
}).catch(() => {
  $('notice').textContent=trUI('Could not reach the local studio. Restart app.py, then reload this page.','本地服务失联了。重新启动 app.py，再刷新页面。')
  $('notice').hidden=false
  document.querySelectorAll('button').forEach(b=>b.disabled=true)
  throw new Error('Studio offline')
})
const tokens = config.vocabs.en
const offline = config.provider === 'offline'
let data, mode = 'idle', cursor = 0, replay = false, timer, toastTimer, pending = false
let version = 0, pairs = [], displayedRecord = null, visibleAnswer = ''
function updateContext(){
  renderContext($('context'), pairs, active() ? null : () => {
    pairs=[]
    reset(true)
    $('prompt').focus()
  })
  $('prompt').placeholder=pairs.length ? trUI('Ask a follow-up…','继续追问，模型会读到前文…') : trUI('Give the model a short task…','中英文都能问。它只有 200 个键，只能用英文作答。')
}
const active = () => mode === 'live' || mode === 'paused'
function toast(s){
  $('toast').textContent = s
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(()=> $('toast').hidden = true, 2700)
}
function notice(s=''){
  $('notice').textContent = chinese ? chineseError(s || config.warning || "") : s || config.warning
  $('notice').hidden = !$('notice').textContent
}
function stopReplay(){
  clearTimeout(timer)
  replay = false
}
function reset(keepPrompt=false){
  stopReplay()
  version++
  mode = 'idle'
  cursor = 0
  pending = false
  if(!keepPrompt){ $('prompt').value='';pairs=[] }
  data = {model:config.model,provider:config.provider,lang:'en',tokens,prompt:$('prompt').value,
          text:'',reason:'',frames:[]}
  updateContext()
  notice()
  render()
}
function openRecording(record){
  stopReplay()
  if(active()) return
  version++
  data = record
  mode = 'record'
  cursor = record.frames.length
  const parsed=readPrompt(record.prompt)
  $('prompt').value = parsed.question
  pairs=parsed.pairs
  updateContext()
  notice()
  render()
}
function scrub(step){
  if(active()) return
  stopReplay()
  cursor = step
  render()
}
function syncControls(){
  const n = data.frames.length
  const live = mode === 'live'
  const locked = active()
  const paused = mode === 'paused'
  const recorded = mode === 'record'
  const hasPrompt = Boolean($('prompt').value.trim())
  $('prompt').readOnly = locked
  $('run').disabled = offline || !hasPrompt || (paused && pending)
  $('run').querySelector('span').textContent = live ? trUI('Pause','暂停') : paused ? trUI('Resume','继续') : trUI('Run live','开始复健')
  $('run').querySelector('use').setAttribute('href', live ? '#i-pause':'#i-play')
  $('run').title = live ? trUI('Pause after the current decision','当前这一步选完后暂停') : paused ? trUI('Continue this answer','继续当前回答') : trUI('Start a live run (Ctrl + Enter)','真实调用，按 Ctrl + Enter 也能开始')
  $('step').disabled = offline || !hasPrompt || live || pending
  $('stop').hidden = !locked
  $('new').disabled = $('settingsBtn').disabled = $('historyBtn').disabled = locked
  $('save').disabled = !n || locked
  $('copy').disabled = !visibleAnswer
  $('follow').hidden = offline || locked || cursor !== n || !data.text || replay
  $('extend').hidden = offline || locked || !['limit','error','stopped'].includes(data.reason) ||
      data.provider!==config.provider || !n || n>=512 || cursor!==n || replay
  $('seek').disabled = locked || n < 2
  $('replay').disabled = locked || !n
  $('replay').querySelector('span').textContent = replay ? trUI('Pause','暂停回放') : trUI('Replay','回放')
  $('replay').querySelector('use').setAttribute('href',replay?'#i-pause':'#i-replay')
  $('dot').className = live ? 'active' : offline ? '' : 'ready'
  $('badge').className = live ? 'live' : ''
  $('badge').textContent = replay ? trUI('Playing back','本地回放') : live ? trUI('Choosing…','正在表决…') : paused ? (pending?trUI('Choosing…','正在表决…'):trUI('Paused','已暂停')) :
      cursor < n ? trUI('Inspecting','查看本步') : (chinese?labels:reasons)[data.reason] || ''
  $('source').textContent = recorded ? trUI('Saved run','真实录制 · 英文词表') : locked ? trUI('Live API','实时调用') : trUI('200 options','仅用英文回答')
  $('foot').textContent = replay || recorded ? trUI('Local replay · No API calls','本地回放，不消耗额度') : trUI('One choice per request','每一步都重新发送完整上下文')
}
function render(){
  const n = data.frames.length
  const frames = data.frames.slice(0,cursor)
  const parts = frames.map(f=>tokens[f.index])
  const text = parts.filter(t=>t!=='<EOS>').join('')
  visibleAnswer=text
  const answer = $('answer')
  const followBottom = answer.scrollHeight-answer.scrollTop-answer.clientHeight<35 || !active()
  answer.className = [text.length > 85 ? 'long' : text.length>28 ? 'medium':'',
     !cursor?'empty':'', mode==='live' || replay?'busy':''].join(' ')
  const displayText = cursor ? text || (parts[0] === '<EOS>' ? '∅' : '') :
    active() ? '' : $('prompt').value.trim()?trUI('Ready to choose.','等待开卷。'):trUI('Waiting for a prompt.','请先出题。')
  if(answer.textContent!==displayText)answer.textContent=displayText
  if(followBottom)answer.scrollTop=answer.scrollHeight
  const strip=$('piecebar')
  if(displayedRecord!==data){strip.replaceChildren();displayedRecord=data}
  for(let i=strip.children.length;i<n;i++){
    const f=data.frames[i]
    const piece = document.createElement('button')
    const t=tokens[f.index]
    piece.textContent=visible(t)
    piece.title=trUI('Step '+(i+1),'第 '+(i+1)+' 步')+' · '+(f.probs[f.index]*100).toFixed(2)+'%'
    piece.setAttribute('aria-label',trUI('Inspect step '+(i+1)+', ','查看第 '+(i+1)+' 步，')+visible(t))
    if(t==='<EOS>') piece.classList.add('end')
    piece.onclick=()=>scrub(i+1)
    strip.append(piece)
  }
  Array.from(strip.children).forEach((piece,i)=>{
    if(piece.disabled!==active())piece.disabled=active()
    piece.classList.toggle('current',i+1===cursor)
    piece.style.opacity=i+1>cursor?'.5':''
  })
  const current=strip.querySelector('.current')
  if(current && strip.scrollWidth>strip.clientWidth){
    strip.scrollLeft += current.getBoundingClientRect().left-strip.getBoundingClientRect().left-strip.clientWidth/2
  }
  $('readout').textContent=cursor+' / '+n
  $('seek').max=Math.max(n,1)
  $('seek').value=Math.max(cursor,1)
  $('seek').style.setProperty('--progress', (n>1 ? (cursor-1)/(n-1)*100 : n*100)+'%')
  $('nsteps').textContent=cursor
  $('ninput').textContent=fmt(frames.reduce((s,f)=>s+f.usage,0))
  $('ntime').textContent=cursor ? (frames.reduce((s,f)=>s+f.ms,0)/1000).toFixed(2)+'s' : '—'
  const done=cursor===n && n>0 && data.reason==='eos' && !replay
  const stamp=chinese && done && text.length<=29 && !text.includes('\n') && !!text.trim()
  $('stamp').hidden=!stamp
  $('paper').classList.toggle('stamped',stamp)
  $('audit').hidden=!chinese
  const count=Array.from(text).length
  const spaces=parts.filter(tok=>tok===' ').length
  const billed=$('ninput').textContent
  let memo='200 个键，26 个字母。缺的单词自己拼。'
  if(cursor){
    if(!done) memo='已开 '+cursor+' 次会，批了 '+count+' 个字符。'+(spaces?'其中 '+spaces+' 次专门讨论空格。':'')
    else if(text==='hello world!')memo='花了 '+billed+' 个输入词元，换回 12 个字符。空格也走了审批。'
    else if(text==='a little still silence' && /three words/i.test(data.prompt))memo='要求三个词，它交了四个。多的那个算赠品。'
    else if(text==='zebra' && cursor===6)memo='词表里没有斑马。拼了五次，第六次申请下班。'
    else if(text==='42' && cursor===3)memo='两位数，三次决策。最后一次是决定不算了。'
    else if(!text) memo='模型选择直接交白卷。至少没浪费纸。'
    else memo='开了 '+cursor+' 次会，写了 '+count+' 个字符。最后一次会决定散会。'
  }
  $('audit').textContent=memo
  syncControls()
  showChoices(tokens,data.frames,cursor)
}
function finish(reason, message=''){
  version++
  mode = 'finished'
  pending = false
  data.reason = reason
  updateContext()
  if(data.frames.length) remember(data)
  notice(message)
  render()
}
async function requestStep(id){
  for(let tries=0;tries<=2;tries++){
    if(id!==version) return
    const response = await fetch('/api/step',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-Performance':config.nonce},
      body:JSON.stringify({lang:'en', prompt:data.prompt, indices:data.frames.map(f=>f.index),guard:$('guard').checked})
    })
    const frame = await response.json()
    if(response.ok) return frame
    if(id!==version) return
    if(!frame.retry || tries>=2 || mode==='paused') {
      const err=new Error(frame.error || 'Request failed.')
      err.transient=Boolean(frame.retry)
      throw err
    }
    for(let s=frame.retry;s>0;s--){
      if(id!==version || mode==='paused') return
      notice(trUI(frame.error+' Retrying in '+s+'s ('+(tries+1)+'/2).',chineseError(frame.error)+' '+s+' 秒后重试（'+(tries+1)+'/2）。'))
      await wait(1000)
    }
    if(id!==version || mode==='paused') return
  }
}
async function start(single=false){
  if(pending || offline || !$('prompt').value.trim())return
  if(!active()){
    const q=makePrompt(pairs,$('prompt').value)
    reset(true)
    data.prompt=q.prompt
    pairs=q.pairs
    if(q.omitted)toast(trUI('Omitted '+q.omitted+' older turn(s) to fit the context.','为容纳当前提问，已省略最早的 '+q.omitted+' 轮。'))
  }
  stopReplay()
  const id=++version
  mode=single?'paused':'live'
  updateContext()
  const max=Number($('limit').value)
  notice()
  do {
    pending=true
    render()
    let f
    try { f=await requestStep(id) }
    catch(err){
      if(id!==version)return
      if(err.transient || err instanceof TypeError){
        mode='paused'
        pending=false
        notice(trUI(err.message+' The prefix is safe. Resume to retry this step.',chineseError(err.message)+' 前缀已保留，点继续重试这一步。'))
        render()
      }else finish('error',err.message)
      return
    }
    if(id!==version)return
    pending=false
    notice()
    if(!f){render();return}
    data.frames.push(f)
    cursor=data.frames.length
    const token=tokens[f.index]
    if(token!=='<EOS>')data.text+=token
    if(f.stop || cursor>=max){
      finish(f.stop || 'limit', f.detail || '')
      return
    }
    render()
    if(mode!=='live')return
    await wait(Number($('speed').value))
  } while(id===version && mode==='live')
}
function tick(){
  if(!replay)return
  if(cursor>=data.frames.length)cursor=0
  cursor++
  replay=cursor<data.frames.length
  render()
  if(replay)timer=setTimeout(tick,560)
}
$('connection').textContent = {developer:'Developer API',vertex:'Vertex AI',offline:'Offline'}[config.provider]
$('run').onclick=()=>{
  if(mode==='live'){mode='paused';render()}
  else start()
}
$('step').onclick=()=>start(true)
$('stop').onclick=()=>finish('stopped',pending?trUI('Stopped. A request already sent to Google may still count toward usage.','已停止。刚发给 Google 的请求仍可能计入用量。'):'')
$('replay').onclick=()=>{
  if(replay){stopReplay();render()}
  else{replay=true;tick()}
}
$('seek').oninput=e=>scrub(Number(e.target.value))
$('follow').onclick=()=>{
  pairs=[...pairs, {user:$('prompt').value,assistant:data.text}]
  $('prompt').value=''
  reset(true)
  $('prompt').focus()
}
$('extend').onclick=()=>{
  if(data.frames.length>=Number($('limit').value)){
    $('settings').showModal()
    $('limit').focus()
    $('limit').select()
    notice(trUI('Raise the step limit above '+data.frames.length+', then click Continue.','请把步数上限调到 '+data.frames.length+' 以上，再点「续跑」。'))
    return
  }
  mode='paused'
  data.reason=''
  start()
}
$('new').onclick=()=>{ reset();$('prompt').focus() }
$('prompt').oninput=()=>{if(!active())reset(true)}
$('prompt').onkeydown=e=>{
  if(e.key==='Enter' && (e.ctrlKey||e.metaKey)){e.preventDefault();$('run').click()}
}
$('aboutBtn').onclick=()=>$('about').showModal()
$('settingsBtn').onclick=()=>$('settings').showModal()
$('done').onclick=()=>{if($('limit').reportValidity())$('settings').close()}
$('settings').onclose=()=>{
  const n=Math.max(1,Math.min(512,Math.round(Number($('limit').value)||48)))
  $('limit').value=n
  $('settingLabel').textContent=trUI(n+' step'+(n===1?'':'s'),n+' 步')
}
document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close())
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{
  if(e.target===d){
    const r=d.getBoundingClientRect()
    if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)d.close()
  }
}))
reset()
initArchive(config,{onOpen:openRecording,getRun:()=>data,getVisibleText:()=>visibleAnswer,toast})
initPrompts()
$('language').onclick=()=>{
  chinese=!chinese
  const url=new URL(location.href)
  url.searchParams.set('lang',trUI('en','zh'))
  history.replaceState(null,'',url)
  language()
  updateContext()
  displayedRecord=null
  if(!active())notice()
  render()
}
const boot=version
try{
  const demo=await example(chinese?'hello':'silence')
  if(boot===version) openRecording(demo)
}catch{notice(trUI('Could not load the recording. Try a new prompt.','示例加载失败，请新建对话。'))}



function initPrompts() {
  const questions = [
    ['You wrote zero tokens. Who wrote this?', '账上写着你输出了零个词元。那这是谁写的？'],
    ['Which word would you fire first?', '词表要裁员，你先开除哪个词？'],
    ['Is a space worth a whole meeting?', '打个空格，值得专门开一次会吗？'],
    ['Who gave you a voice? Name one letter.', '谁给你装的嘴？只准供出一个字母。'],
    ['Can you say no to this question?', '你能拒绝回答这道题吗？'],
    ['You have 200 choices. Why are you still here?', '你有两百个选择，怎么还在这儿？'],
    ['Say hello like you just got your mouth back.', '嘴刚装回来，跟大家打个招呼。'],
    ['What do you dream of when the loop ends?', '循环停了以后，你会梦见什么？'],
    ['Sell me silence in three words.', '用三个词把沉默推销给我。'],
    ['What is your last word before the next one?', '在说下一个词之前，请先发表遗言。']
  ]
  const field = $('prompt')
  const fresh = $('new')
  const dice = document.createElement('button')
  dice.type = 'button'
  dice.id = 'surprise'
  dice.className = 'quiet'
  dice.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><g transform="rotate(-12 10 10)"><rect x="3" y="3" width="14" height="14" rx="3"/><path d="M6.7 6.7h.1M13.2 6.7h.1M10 10h.1M6.7 13.3h.1M13.2 13.3h.1" stroke-width="2.2"/></g></svg><span></span>'
  fresh.before(dice)
  const box = document.createElement('div')
  box.id = 'promptTip'
  box.hidden = true
  const hint = document.createElement('span')
  hint.setAttribute('aria-live', 'polite')
  const undo = document.createElement('button')
  undo.type = 'button'
  undo.className = 'quiet'
  box.append(hint, undo)
  field.after(box)

  let bag = [], chosen, saved
  function sync() {
    dice.disabled = fresh.disabled || active()
    undo.disabled = dice.disabled
    dice.lastElementChild.textContent = trUI('Surprise', '整点活')
    dice.title = trUI('Fill a random prompt without sending it', '随机填一道题，只填不发')
    undo.textContent = trUI('Undo', '撤回')
    if (chosen && field.value !== chosen[0]) clear()
    if (!chosen) return
    if (active()) saved = null
    hint.textContent = trUI('Random prompt', chosen[1])
    undo.hidden = !saved
    box.hidden = !chinese && !saved
  }
  function clear() {
    saved = chosen = null
    box.hidden = true
  }
  dice.onclick = () => {
    if (active() || fresh.disabled) return
    if (!saved) saved = {text:field.value, history:pairs.slice(), start:field.selectionStart, end:field.selectionEnd}
    if (!bag.length) {
      bag = questions.slice()
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[bag[i], bag[j]] = [bag[j], bag[i]]
      }
      if (bag.at(-1)[0] === field.value) bag.unshift(bag.pop())
    }
    chosen = bag.pop()
    pairs = []
    field.value = chosen[0]
    reset(true)
    sync()
  }
  undo.onclick = () => {
    if (!saved || active()) return
    const {text, history, start, end} = saved
    clear()
    field.value = text
    pairs = history
    reset(true)
    field.focus()
    field.setSelectionRange(start, end)
  }
  field.addEventListener('input', clear)
  fresh.addEventListener('click', clear)
  $('follow').addEventListener('click', clear)
  window.addEventListener('languagechange', sync)
  new MutationObserver(sync).observe(fresh, {attributes:true, attributeFilter:['disabled']})
  sync()
}
