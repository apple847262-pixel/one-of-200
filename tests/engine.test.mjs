import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { Loop } from '../web/engine.js'

const read = file => JSON.parse(readFileSync(new URL('../examples/'+file+'.json',import.meta.url),'utf8'))
const hello = read('hello')
const cfg = { provider: hello.provider, model: hello.model, vocabs:{ en:hello.tokens }, nonce:'offline-stub' }
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const frame=i=>structuredClone(hello.frames[i])
const ids=n=>hello.frames.slice(0,n).map(f=>f.index)
const partial = n => ({...hello, frames:hello.frames.slice(0,n), text:ids(n).map(i=>hello.tokens[i]).join(''),reason:'stopped'})

function rig(t, hook=()=>{}) {
  const requests=[], updates=[], timers=new Map()
  let count=0
  t.mock.method(globalThis,'fetch',(url,req)=>{
    let resolve, reject
    const promise = new Promise((y,n)=>{resolve=y;reject=n})
    requests.push({url,...req,params:JSON.parse(req.body),resolve,reject})
    return promise
  })
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{timers.set(++count,{fn,ms});return count})
  t.mock.method(globalThis,'clearTimeout',id=>timers.delete(id))
  const onChange=s=>{updates.push(s);hook(s)}
  const loop=new Loop(cfg,onChange)
  async function tick(ms=0){
    assert.equal(timers.size,1)
    const [id,{fn,ms:actual}]=timers.entries().next().value
    assert.equal(ms, actual)
    timers.delete(id)
    fn()
    await flush()
  }
  async function send(payload,ok=true,index=requests.length-1){
    requests[index].resolve({ok,json:async()=>payload})
    await flush()
  }
  async function fail(){requests.at(-1).reject(new Error('offline'));await flush()}
  return {requests,updates,timers,loop,tick,send,fail}
}
test('all eight recordings round-trip, exact order, prefix and usage',async t=>{
  const {requests,send,tick,timers}=rig(t)
  for(const file of ['hello','balloon','silence','zebra','paris','dream','math','freedom']){
    const expected=read(file)
    const states=[]
    const loop=new Loop(cfg,s=>states.push(s))
    const start=requests.length
    loop.start(expected.prompt,{delay:35,guard:false})
    assert.equal(states.length,1)
    assert.equal(states[0].pending,true)
    for(const [i,f] of expected.frames.entries()){
      if(i)await tick(35)
      const req=requests.at(-1)
      assert.equal(req.url,'/api/step')
      assert.equal(req.method,'POST')
      assert.equal(req.headers['X-Performance'],cfg.nonce)
      assert.equal(req.headers['Content-Type'],'application/json')
      assert.deepEqual(req.params,{lang:'en',guard:false,prompt:expected.prompt,indices:expected.frames.slice(0,i).map(x=>x.index)})
      await send(f)
    }
    assert.equal(requests.length-start,expected.frames.length)
    assert.equal(timers.size,0)
    assert.deepEqual(loop.state,{mode:'done',pending:false,error:'',retryIn:0,run:expected})
    assert.equal(states[0].run.frames.length,0)
    assert.equal(states[1].run.frames.length,1)
    assert.throws(()=>loop.start('Another'))
  }
})
test('single-step, pause during in-flight request, resume and pause during pace',async t=>{
  const {loop,requests,timers,send,tick}=rig(t)
  loop.start(hello.prompt,{single:true,delay:100})
  await send(frame(0))
  assert.equal(loop.state.mode,'paused')
  loop.resume()
  loop.pause()
  assert.equal(loop.state.mode,'pausing')
  loop.resume() // still waiting
  await send(frame(1))
  assert.equal(requests.length,2)
  assert.equal(loop.state.mode,'paused')
  assert.equal(loop.state.run.text,'hello ')
  assert.equal(timers.size,0)
  loop.resume(true)
  await send(frame(2))
  assert.equal(loop.state.mode,'paused')
  assert.equal(loop.state.run.text,'hello world')
  loop.resume()
  await send(frame(3))
  loop.pause()
  assert.equal(timers.size,0)
  loop.resume()
  await send(frame(4))
  assert.deepEqual(loop.state.run,hello)
})
test('stop discards late decisions even when abort ignored',async t=>{
  const {loop,requests,updates,send,timers}=rig(t)
  loop.start(hello.prompt)
  loop.stop()
  const n=updates.length
  await send(frame(0))
  assert.equal(updates.length,n)
  assert.equal(requests[0].signal.aborted,true)
  assert.equal(loop.state.run.reason,'stopped')
  assert.equal(loop.state.run.frames.length,0)
  loop.stop()
  loop.resume()
  assert.equal(timers.size,0)
  assert.equal(requests.length,1)
})
test('stop during pending response.json ignores old payload',async t=>{
  const {loop,requests}=rig(t)
  let respond
  loop.start(hello.prompt)
  requests[0].resolve({ok:true,json:()=>new Promise(r=>{respond=r})})
  await flush()
  loop.stop()
  respond(frame(0))
  await flush()
  assert.equal(loop.state.run.reason,'stopped')
  assert.equal(loop.state.run.text,'')
})
test('retry 429 twice on identical prefix, pause after third, explicit resume',async t=>{
  const {loop,requests,send,timers,tick}=rig(t)
  loop.start(hello.prompt)
  await send(frame(0))
  await tick()
  for(let i=0;i<3;i++){
    await send({error:'busy',retry:2},false)
    if(i===2)break
    assert.equal(loop.state.retryIn,2)
    await tick(1000)
    assert.equal(loop.state.retryIn,1)
    await tick(1000)
    assert.equal(loop.state.retryIn,0)
  }
  assert.equal(loop.state.mode,'paused')
  assert.equal(loop.state.error,'busy')
  assert.equal(timers.size,0)
  loop.resume(true)
  await send(frame(1))
  assert.equal(loop.state.run.text,'hello ')
  assert.equal(loop.state.error,'')
  assert.equal(requests.length,5)
  requests.slice(1).forEach(r=>assert.deepEqual(r.params.indices,ids(1)))
})
test('single-step 429, then failed fetch on pending pause preserve exact prefix',async t=>{
  const {loop,requests,send,timers,fail}=rig(t)
  loop.start(hello.prompt,{prior:partial(1),single:true})
  await send({error:'busy',retry:2},false)
  assert.equal(loop.state.mode,'paused')
  loop.resume()
  loop.pause()
  await fail()
  assert.equal(loop.state.mode,'paused')
  assert.equal(timers.size,0)
  assert.equal(requests.length,2)
  loop.resume(true)
  await send(frame(1))
  assert.equal(loop.state.mode,'paused')
  assert.equal(loop.state.run.text,'hello ')
  requests.forEach(r=>assert.deepEqual(r.params.indices,ids(1)))
})
test('pause or stop cancels retry timer',async t=>{
  const {loop,requests,fail,timers,send}=rig(t)
  loop.start(hello.prompt)
  await fail()
  assert.equal(loop.state.retryIn,2)
  loop.pause()
  assert.equal(loop.state.retryIn,0)
  assert.equal(timers.size,0)
  loop.resume()
  await send({error:'rate',retry:2},false)
  assert.equal(timers.size,1)
  loop.stop()
  assert.equal(timers.size,0)
  assert.equal(requests.length,2)
  assert.equal(loop.state.run.reason,'stopped')
})
test('stop during pacing never starts a second request',async t=>{
  const {loop,requests,send,timers}=rig(t)
  loop.start(hello.prompt,{delay:10})
  await send(frame(0))
  loop.stop()
  assert.equal(timers.size,0)
  assert.equal(requests.length,1)
  assert.equal(loop.state.run.text,'hello')
})
test('resume copies prior decisions and respects total limits',async t=>{
  const {loop,requests,send}=rig(t)
  const prior=structuredClone(partial(2))
  loop.start(hello.prompt,{prior,limit:3})
  prior.frames[0].probs[0]=-1
  assert.deepEqual(requests[0].params.indices,ids(2))
  await send(frame(2))
  assert.deepEqual(loop.state.run,{...partial(3),reason:'limit'})
})
test('EOS and repetition take precedence over step cap',async t=>{
  const {loop,send}=rig(t)
  loop.start(hello.prompt,{prior:partial(4),limit:5})
  await send(frame(4))
  assert.equal(loop.state.run.reason,'eos')
  const second=new Loop(cfg,()=>{})
  second.start(hello.prompt,{limit:1})
  await send({...frame(0),stop:'repetition',detail:'loop'})
  assert.equal(second.state.run.reason,'repetition')
  assert.equal(second.state.run.frames[0].detail,'loop')
})
test('malformed decisions, auth and bad JSON never advance prefix',async t=>{
  const {requests,send,timers}=rig(t)
  for(const defect of [{index:200},{probs:[]},{usage:null},{output:1},{ms:-1},{index:frame(1).index},{stop:'eos'},{stop:'other'},{confidence:Infinity},{stop:undefined}]){
    const l=new Loop(cfg,()=>{})
    l.start(hello.prompt)
    await send({...frame(0),...defect})
    assert.equal(l.state.run.reason,'error')
    assert.equal(l.state.run.frames.length,0)
  }
  const l=new Loop(cfg,()=>{})
  l.start('Q')
  await send({error:'denied',retry:0},false)
  assert.equal(l.state.run.reason,'error')
  assert.equal(l.state.error,'denied')
  const l2=new Loop(cfg,()=>{})
  l2.start('Q')
  requests.at(-1).resolve({ok:true,json:async()=>{throw Error('bad')}})
  await flush()
  assert.equal(l2.state.run.reason,'error')
  assert.equal(timers.size,0)
})
test('invalid config, prompt, options and prior fail before transport',t=>{
  const {requests,loop}=rig(t)
  for(const invalid of [{model:'different'},{provider:'offline'},{nonce:null},{vocabs:{en:[]}}])
    assert.throws(()=>new Loop({...cfg,...invalid},()=>{}).start('Q'))
  for(const prompt of ['',' ',null,'😎'.repeat(8001)])assert.throws(()=>loop.start(prompt))
  for(const opt of [{limit:0},{limit:513},{delay:Infinity},{guard:0},{single:'true'},{prior:hello},{prior:partial(3),limit:3},
                    {prior:{...partial(2),provider:'vertex'}},{prior:{...partial(2),text:'fake'}},{prior:{...partial(2),frames:[{index:0}]} }])
    assert.throws(()=>loop.start(hello.prompt,opt))
  assert.equal(requests.length,0)
})
test('synchronous onChange stop before fetch',t=>{
  const {loop,requests}=rig(t,s=>{if(s.mode==='running')loop.stop()})
  loop.start('😎'.repeat(8000))
  assert.equal(loop.state.run.reason,'stopped')
  assert.equal(requests.length,0)
})
