import {Loop} from './engine.js'
import {makePrompt, readPrompt, readRuns, chatFile} from './store.js'
import {createLibrary} from './library.js'
import {paintPanel} from './panel.js'

const $ = id => document.getElementById(id)
const root = $('studio'), field = $('prompt'), feed = $('feed')
const icons = {
  panel:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M9 4v16',
  new:'M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M11 10 18 3a2.1 2.1 0 0 1 3 3l-7 7-4 1z',
  open:'M3 9V6a2 2 0 0 1 2-2h5l2 3h6a2 2 0 0 1 2 2M3 10h19l-3 10H5a2 2 0 0 1-2-2z',
  gear:'M10 3h4l.5 2 2 .8 2-.8 2 3-1.3 1.8.3 2.2 1.5 1.5-1 3.5-2.3.2-1.6 1.4-.1 2.4h-8l-.1-2.4-1.6-1.4L4 17l-1-3.5L4.5 12l.3-2.2L3.5 8l2-3 2 .8 2-.8z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  play:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M10 8l6 4-6 4z',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  inspect:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M15 4v16',
  step:'M5 5l10 7-10 7zM19 5v14',
  pause:'M8 5v14M16 5v14',resume:'M6 4l13 8-13 8z',
  stop:'M6 6h12v12H6z',send:'M12 20V4m-7 7 7-7 7 7',
  copy:'M8 8H19V20H8zM15 5V3H4v12h1',
  close:'M6 6l12 12M6 18 18 6',
  chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3V6a2 2 0 0 1 1-2z',
  tune:'M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  replay:'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  trash:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7'
}
const labels = {
  new:['新建对话','New chat'],open:['导入对话','Import chat'],examples:['示例回放','Examples'],
  collapse:['收起侧栏','Collapse sidebar'],expand:['展开侧栏','Open sidebar'],close:['关闭','Close'],
  settings:['设置','Settings'],recent:['最近对话','Recent chats'],download:['导出对话 JSON','Export chat JSON'],
  inspect:['决策详情','Decision details'],greeting:['今天想聊什么？','What’s on your mind?'],
  step:['单步选择','Single step'],pause:['暂停','Pause'],send:['发送','Send'],stop:['停止','Stop'],resume:['继续','Resume'],
  language:['界面语言','Language'],limit:['每轮决策上限','Decisions per reply'],pace:['额外等待时间','Delay between decisions'],
  fast:['无','None'],guard:['复读保护','Repetition guard'],persist:['在本机保存对话','Save chats on this device'],
  privacy:['开启后，新消息和决策记录会保存在此设备。关闭不会删除已保存的对话。','New messages and decisions are stored locally when enabled. Disabling this keeps previously saved chats.'],
  controls:['生成设置','Generation settings'],apply:['保存','Save'],copy:['复制回答','Copy response'],copied:['已复制','Copied'],
  demoTip:['来自真实请求。回放时不调用模型。','Recorded decisions. Playback makes no model requests.'],
  cost:['每次决策都会向 Google 发送问题、对话上下文、已选文字和完整词表。输入按次计量，可能收费。','Each live step sends Google the question, conversation context, current prefix and vocabulary. Input is metered on each request and may incur charges.'],
  about:['每次从 200 项里选一个英文词、字母、数字或符号，直到选中结束符。','Each step selects one English word, letter, digit or symbol from 200 options until the model chooses EOS.'],
  placeholder:['输入消息，回答使用英文词表','Message Decision 2 · English output'],
  wait:['正在选择…','Choosing…'],paused:['已暂停','Paused'],stopped:['已停止','Stopped'],limitEnd:['已到步数上限','Step limit reached'],repetition:['已触发复读保护','Repetition guard'],
  cont:['续跑','Continue'],right:['查看详情','Details'],replay:['回放','Replay'],clear:['从本机移除对话','Remove chat from this device'],
  none:['暂无对话','No conversations'],err:['请求中断','Request interrupted'],blank:['没有文字输出','No text selected']
}
let config
try {
  const res=await fetch('/api/config')
  if(!res.ok)throw new Error()
  config=await res.json()
} catch {
  $('notice').textContent='无法连接本地服务，请重新启动应用。 / Restart the local application.'
  throw Error('Local service unavailable')
}
let prefs={zh:true,save:false,limit:48,guard:true,delay:0,...config.settings}
const param=new URLSearchParams(location.search).get('lang')
if(param==='en'||param==='zh')prefs.zh=param==='zh'
const phrase=(cn,en)=>prefs.zh?cn:en
const t=k=>labels[k]?.[prefs.zh?0:1]||k
const offline=config.provider==='offline'
const archive=createLibrary(config)
const sessions=new Map()
let session,loop,focusIndex=-1,cursor=0,play=null,sequence=0,toastId,saveTimer
const busy=()=>loop && loop.state.mode!=='done'
const current=()=>session.runs.at(-1)
const fresh=()=>({id:crypto.randomUUID(),updatedAt:Date.now(),title:'',runs:[],draft:''})
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',icons[name])
  if(name==='stop')path.setAttribute('fill','currentColor')
  svg.append(path);svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true')
  return svg
}
function setLabel(el,s){el.title=s;el.setAttribute('aria-label',s)}
function add(tag,parent,cls,text){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  if(text!=null)el.textContent=text
  parent.append(el)
  return el
}
function action(parent,name,label,fn,cls='icon'){
  const b=add('button',parent,cls)
  if(name)b.append(icon(name))
  if(cls!=='icon')b.append(document.createTextNode(label))
  setLabel(b,label);b.onclick=fn
  return b
}
function localize(){
  document.documentElement.lang=prefs.zh?'zh-CN':'en'
  document.querySelectorAll('[data-t],[data-i]').forEach(el=>{
    el.replaceChildren()
    if(el.dataset.i)el.append(icon(el.dataset.i))
    if(el.dataset.t)el.append(document.createTextNode(t(el.dataset.t)))
  })
  document.querySelectorAll('[data-title]').forEach(el=>setLabel(el,t(el.dataset.title)))
  field.placeholder=t('placeholder')
  field.setAttribute('aria-label',t('placeholder'))
  $('provider').textContent={developer:'Gemini Developer API',vertex:'Vertex AI',offline:phrase('离线','Offline')}[config.provider]
  setLabel($('modelBtn'),phrase('模型与用量说明','Model and usage'))
  $('file').setAttribute('aria-label',t('open'))
}
function toast(text){
  const el=$('toast')
  el.textContent=text;el.hidden=false;clearTimeout(toastId)
  toastId=setTimeout(()=>el.hidden=true,2700)
}
function feedback(message='',error=false){
  const el=$('notice')
  el.textContent=message||(offline?(prefs.zh?chineseError(config.warning):config.warning):'')
  el.classList.toggle('error',error)
}
function resize(){field.style.height='auto';field.style.height=field.scrollHeight+'px'}
const mobile=matchMedia('(max-width:800px)')
function mobileClose(){
  const wasOpen=root.classList.contains('mobile-open')
  root.classList.remove('mobile-open')
  $('main').inert=false
  $('menu').setAttribute('aria-expanded','false')
  if(wasOpen&&mobile.matches)$('menu').focus()
}
mobile.addEventListener('change',mobileClose)
function closePanel(){root.classList.remove('panel-open');$('togglePanel').setAttribute('aria-expanded','false')}
function showPanel(index=focusIndex,step=null){
  focusIndex=index
  const run=session.runs[index]||null
  cursor=step??run?.frames.length??0
  root.classList.add('panel-open')
  $('togglePanel').setAttribute('aria-expanded','true')
  paintPanel($('inspector'),run,cursor,prefs.zh,{close:closePanel,seek:n=>{
    stopPlayback()
    showPanel(index,n)
  }})
}
function save(chat){
  if(!prefs.save||chat.sample||!chat.runs?.length)return
  archive.put(chat).then(()=>chat.stored=true).catch(()=>toast(phrase('本机保存失败，请导出 JSON。','Local save failed. Export JSON to keep this chat.')))
}
async function loadSaved(){
  if(!prefs.save)return
  try{
    const list=await archive.list()
    if(prefs.save)for(const c of list)if(!sessions.has(c.id))sessions.set(c.id,{...c,stored:true})
    sidebar()
  }catch{toast(phrase('无法读取本机记录','Could not read local chats'))}
}
function sidebar(){
  const list=$('threads')
  list.replaceChildren()
  for(const c of [...sessions.values()].sort((a,b)=>b.updatedAt-a.updatedAt)){
    if(!c.title)continue
    const row=add('div',list,'row-thread')
    const b=add('button',row,'thread'+(c.id===session.id?' selected':''))
    b.append(icon('chat'));add('span',b,'',c.title)
    b.title=c.title;b.disabled=!!busy() && c.id!==session.id
    b.onclick=async()=>{
      if(busy())return
      const seq=++sequence
      try{
        const chat=c.runs?c:await archive.get(c.id)
        if(seq!==sequence||busy())return
        if(!chat)throw Error()
        if(!c.runs){chat.stored=true;chat.runs=chat.runs.map(run=>readRuns(run,config)[0]);sessions.set(chat.id,chat)}
        switchTo(chat)
      }catch{toast(phrase('无法打开这份记录','Could not open this recording'))}
    }
    const rm=action(row,'trash',t('clear'),async()=>{
      if(busy())return
      const ok=window.confirm(phrase('移除对话「'+c.title+'」？','Remove “'+c.title+'”?'))
      if(!ok)return
      try{
        if(c.stored)await archive.remove(c.id)
        sessions.delete(c.id)
        if(c.id===session.id)switchTo(fresh())
        else sidebar()
      }catch{toast(phrase('移除失败','Could not remove chat'))}
    })
    rm.classList.add('remove');rm.disabled=!!busy()
  }
  if(!list.childElementCount)add('span',list,'none',t('none'))
}
function titleOf(prompt){
  return [...prompt.trim().replace(/\s+/g,' ')].slice(0,55).join('')
}
function switchTo(chat){
  sequence++;stopPlayback()
  if(session)session.draft=field.value
  session=chat
  loop=null
  field.value=chat.draft||''
  mobileClose();closePanel();feedback()
  focusIndex=session.runs.length-1
  sidebar();renderThread();resize()
  if(!offline&&!mobile.matches)field.focus()
}
function updateButtons(){
  const mode=loop?.state.mode,paused=mode==='paused',locked=!!busy()
  $('step').disabled=offline||(locked?!paused:!field.value.trim())
  $('pause').hidden=!locked
  $('pause').disabled=mode==='pausing'
  $('pause').replaceChildren(icon(paused?'resume':'pause'))
  setLabel($('pause'),t(paused?'resume':'pause'))
  $('send').disabled=offline||(!locked&&!field.value.trim())
  $('send').replaceChildren(icon(locked?'stop':'send'))
  setLabel($('send'),t(locked?'stop':'send'))
  $('newChat').disabled=$('examplesBtn').disabled=$('openFile').disabled=locked
  $('export').hidden=!session.runs.length
  $('export').disabled=locked
  $('togglePanel').hidden=!session.runs.length
  $('title').textContent=session.title||''
  root.classList.toggle('empty',!session.runs.length)
}
function stopPlayback(){
  if(!play)return
  clearTimeout(play.timer)
  const old=play;play=null
  if(session)paintTurn(old.index)
}
function replay(index){
  if(busy())return
  const was=play?.index===index
  stopPlayback()
  if(was)return
  play={index,step:0}
  const frame=()=>{
    if(!play)return
    play.step++
    const n=play.step
    if(n>=session.runs[index].frames.length)play=null
    paintTurn(index)
    if(root.classList.contains('panel-open'))showPanel(index,n)
    if(play)play.timer=setTimeout(frame,460)
  }
  frame()
}
function paintTurn(i){
  const run=session.runs[i]
  const turn=$('messages').children[i]
  if(!run||!turn)return
  const reply=turn.querySelector('.reply'), meta=turn.querySelector('.meta')
  const live=busy()&&i===session.runs.length-1
  const motion=live&&loop.state.mode==='running'
  const playing=play?.index===i
  const frames=playing?run.frames.slice(0,play.step):run.frames
  const text=playing?frames.map(f=>run.tokens[f.index]).filter(p=>p!=='<EOS>').join(''):run.text
  reply.textContent=text||(!live&&run.reason==='eos'?t('blank'):'')
  reply.classList.toggle('streaming',!!motion)
  meta.replaceChildren()
  if(frames.length)action(meta,null,phrase(frames.length+' 次决策',frames.length+' decisions'),()=>showPanel(i,frames.length),'link')
  if(live){
    if(loop.state.mode==='paused')add('span',meta,'hint',t('paused'))
    else if(!frames.length)add('span',meta,'hint',t('wait'))
    return
  }
  if(run.reason!=='eos')add('span',meta,'hint',t(({limit:'limitEnd',stopped:'stopped',error:'err',repetition:'repetition'})[run.reason]))
  if(text)action(meta,'copy',t('copy'),async()=>{
    try{await navigator.clipboard.writeText(text);toast(t('copied'))}catch{toast(phrase('请选中文字复制','Select the text to copy'))}
  })
  if(frames.length&&!busy())action(meta,playing?'pause':'replay',playing?t('pause'):t('replay'),()=>replay(i))
  if(!offline&&!busy()&&i===session.runs.length-1&&run.provider===config.provider&&['stopped','limit','error'].includes(run.reason)&&run.frames.length<512){
    action(meta,null,t('cont'),()=>begin(false,run),'link')
  }
}
function renderThread(){
  $('messages').replaceChildren()
  session.runs.forEach((run,i)=>{
    const turn=add('article',$('messages'),'turn')
    add('div',add('div',turn,'user'),'bubble',readPrompt(run.prompt).question)
    const output=add('div',turn,'assistant')
    add('div',output,'reply')
    add('div',output,'meta')
    paintTurn(i)
  })
  updateButtons()
  feed.scrollTop=feed.scrollHeight
}
function begin(single=false,prior=null){
  if(offline||busy()||(!prior&&!field.value.trim()))return
  if(prior&&prior.frames.length>=prefs.limit){
    openPrefs()
    $('limit').value=Math.min(512,prior.frames.length+48)
    $('limit').focus()
    $('limit').select()
    $('prefs').querySelector('p').textContent=phrase('请将步数上限调至 '+prior.frames.length+' 以上，再点续跑。','Raise the step limit above '+prior.frames.length+' to continue.')
    return
  }
  stopPlayback()
  sequence++
  const question=field.value
  const last=current()
  const previous=last?readPrompt(last.prompt):null
  const pairs=previous?[...previous.pairs,{user:previous.question,assistant:last.text}]:[]
  const q=prior?{prompt:prior.prompt}:makePrompt(pairs,question)
  if(q.omitted)toast(phrase('已省略最早的 '+q.omitted+' 轮对话。','Omitted '+q.omitted+' older turns.'))
  if(session.sample||last&&last.provider!==config.provider){
    const retain=session.sample&&last?.provider===config.provider
    const oldRuns=session.runs
    session=fresh()
    if(retain)session.runs=oldRuns.slice()
    if(!prior&&previous)session.title=titleOf(question)
  }
  if(!session.title)session.title=titleOf(question)
  const index=session.runs.length-(prior?1:0)
  if(!prior){field.value='';session.draft='';resize()}
  let first=true
  const keep=session
  loop=new Loop(config,state=>{
    if(keep!==session)return
    const nearEnd=feed.scrollTop+feed.clientHeight>=feed.scrollHeight-65
    session.runs[index]=state.run
    session.updatedAt=Date.now()
    if(first){
      first=false
      focusIndex=index
      sessions.set(session.id,session)
      sidebar()
      renderThread()
    }
    if(state.mode==='done'){
      clearTimeout(saveTimer)
      save(session)
      sidebar()
      const oldScroll=feed.scrollTop
      renderThread()
      if(!nearEnd)feed.scrollTop=oldScroll
    }else{
      paintTurn(index)
      updateButtons()
      if(nearEnd)feed.scrollTop=feed.scrollHeight
      if(prefs.save&&(state.mode==='paused'||state.run.frames.length%8===0)&&!state.pending){
        clearTimeout(saveTimer)
        saveTimer=setTimeout(()=>save(keep),250)
      }
    }
    if(root.classList.contains('panel-open')&&focusIndex===index)showPanel(index)
    const msg=prefs.zh?chineseError(state.error):state.error
    const delay=state.retryIn?phrase(' '+state.retryIn+' 秒后重试',' Retry in '+state.retryIn+' s'):''
    feedback((msg||'')+delay,!!msg)
  })
  loop.start(q.prompt,{...prefs,single,prior})
}
function openPrefs(){
  $('prefs').querySelector('p').textContent=t('privacy')
  $('lang').value=prefs.zh?'zh':'en'
  $('limit').value=prefs.limit;$('delay').value=prefs.delay
  $('guard').checked=prefs.guard;$('persist').checked=prefs.save
  $('prefs').showModal()
}
$('apply').onclick=async()=>{
  if(!$('limit').reportValidity())return
  const settings={zh:$('lang').value==='zh',limit:Number($('limit').value),delay:Number($('delay').value),guard:$('guard').checked,save:$('persist').checked}
  try{
    const result=await fetch('/api/settings',{method:'POST',headers:{'X-Performance':config.nonce,'Content-Type':'application/json'},body:JSON.stringify(settings)})
    if(!result.ok)throw Error()
  }catch{toast(phrase('仅对本次运行生效','Settings apply to this window only'))}
  const before=prefs.save
  prefs=settings;$('prefs').close()
  if(param)history.replaceState(null,'',location.pathname)
  if(!prefs.save&&before)for(const [id,c] of sessions)if(!c.runs)sessions.delete(id)
  mobileClose();localize();feedback();sidebar();renderThread()
  if(root.classList.contains('panel-open'))showPanel(focusIndex,cursor)
  if(!before&&prefs.save)await loadSaved()
}
$('modelBtn').onclick=()=>$('about').showModal()
$('settingsBtn').onclick=$('options').onclick=openPrefs
$('newChat').onclick=()=>switchTo(fresh())
$('collapse').onclick=()=>matchMedia('(max-width:800px)').matches?mobileClose():root.classList.add('side-hidden')
$('veil').onclick=mobileClose
$('menu').onclick=()=>{
  if(mobile.matches){
    closePanel()
    root.classList.add('mobile-open')
    $('main').inert=true
    $('menu').setAttribute('aria-expanded','true')
    $('collapse').focus()
  }else root.classList.remove('side-hidden')
}
$('togglePanel').onclick=()=>root.classList.contains('panel-open')?closePanel():showPanel()
$('send').onclick=()=>busy()?loop.stop():begin()
$('step').onclick=()=>busy()?loop.resume(true):begin(true)
$('pause').onclick=()=>loop?.state.mode==='paused'?loop.resume():loop?.pause()
field.oninput=()=>{sequence++;resize();updateButtons()}
field.onkeydown=e=>{
  if(e.key!=='Enter'||e.shiftKey||e.isComposing||e.keyCode===229)return
  if(!busy()&&!offline){e.preventDefault();begin()}
}
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return
  if(e.key==='Escape'){mobileClose();closePanel();stopPlayback()}
  if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='o'&&!busy()){e.preventDefault();switchTo(fresh())}
})
document.querySelectorAll('dialog').forEach(d=>{
  d.querySelector('.close').onclick=()=>d.close()
  d.onclick=e=>{
    if(e.target!==d)return
    const b=d.getBoundingClientRect()
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close()
  }
})
$('openFile').onclick=()=>$('file').click()
$('file').onchange=async()=>{
  const file=$('file').files[0]
  $('file').value=''
  if(!file||busy())return
  const seq=++sequence
  try{
    if(file.size>16*1024*1024){
      const size=(file.size/1048576).toFixed(1)
      const proceed=window.confirm(phrase(
        '这份对话有 '+size+' MiB，载入可能需要一些时间。超过 16 MiB 的记录需要手动导出保存。继续打开？',
        'This chat is '+size+' MiB. Loading it may take a while. Chats over 16 MiB must be exported manually. Open it?'))
      if(!proceed)return
    }
    const runs=readRuns(JSON.parse(await file.text()),config)
    if(seq!==sequence||busy())return
    const chat=fresh()
    chat.title=titleOf(readPrompt(runs[0].prompt).question)
    chat.runs=runs
    sessions.set(chat.id,chat)
    switchTo(chat)
  }catch{toast(phrase('无法打开文件。请检查 JSON 格式和可用内存。','Could not load this recording. Check its JSON format and available memory.'))}
}
$('export').onclick=()=>{
  try{
    const blob=new Blob([JSON.stringify(chatFile(session.runs))],{type:'application/json'})
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download='one-of-200-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'
    document.body.append(a);a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }catch{toast(phrase('无法导出对话','Could not export chat'))}
}
const examples={hello:'Hello world!',zebra:'zebra',silence:'a little still silence',dream:'a new day',math:'17 + 25',balloon:'balloon',paris:'paris',freedom:'200 choices'}
$('examplesBtn').onclick=()=>{
  const box=$('records')
  box.replaceChildren()
  for(const [name,label] of Object.entries(examples)){
    if(!config.examples.includes(name))continue
    const b=action(box,'play',label,async()=>{
      const seq=++sequence
      try{
        const runs=readRuns(await (await fetch('/examples/'+name+'.json')).json(),config)
        if(seq!==sequence||!$('examples').open)return
        $('examples').close()
        switchTo({...fresh(),runs,title:phrase('示例 · ','Example · ')+label,sample:true})
        replay(0)
      }catch{toast(phrase('无法加载示例','Example unavailable'))}
    },'example')
    b.dataset.name=name
  }
  $('examples').showModal()
}

localize()
switchTo(fresh())
root.classList.add('ready')
loadSaved()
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
    'Another decision is in progress.': '本机还有一轮决策在进行，请稍候。',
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
