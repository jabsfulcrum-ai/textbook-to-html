"use strict"
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
function checkSeries(all,lessons){
 assert(Array.isArray(all)&&lessons.length&&all.length===2*lessons.length,'Incomplete series')
 assert.equal(new Set(lessons.map(x=>x.topic)).size,lessons.length,'Duplicate topic')
 for(const {topic,scenes} of lessons)for(const width of [1280,390]){
  const rows=all.filter(x=>x.width===width&&x.topic===topic)
  assert.equal(rows.length,1,'Missing or repeated '+topic+' at '+width)
  const [row]=rows
  assert.deepEqual(row.errors,[],topic+' page errors')
  assert.deepEqual(row.issues,[],topic+' regression')
  assert(Number.isInteger(row.checks)&&scenes>0&&row.checks>=scenes&&row.visited===scenes,'Missing scene '+topic)
  assert(Number.isInteger(row.roundtrips)&&row.roundtrips>0,'No reversible steps '+topic)
 }
}
module.exports={checkSeries}
if(require.main===module) {
const project=require('node:module').createRequire(path.resolve('package.json'))
const {chromium}=project('playwright')
const [origin,tag,subset='']=process.argv.slice(2)
assert(/^https?:$/.test(new URL(origin).protocol)&&origin.endsWith('/')&&tag&&/^[a-zA-Z0-9-]+$/.test(tag),'Expected origin/ and report name')
const topics=subset?subset.split(','):[]
const lessons=project('./src/publications.json').filter(v=>!['2.11','2.12','3.1'].includes(v.topic)&&(!subset||topics.includes(v.topic))).map(v=>{
 const plan=project('./src/'+v.kind+'/plan.json')
 assert.equal(v.topic,plan.topic)
 return {...v,scenes:plan.scenes.length}
})
assert(lessons.length&&(!subset||lessons.length===topics.length&&topics.every(k=>lessons.some(t=>t.topic===k))),'Missing or repeated topic')
fs.mkdirSync('artifacts/logs',{recursive:true})
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
 const all=[]
 for(const width of [1280,390]){
 const ctx=await browser.newContext({viewport:{width,height:width===390?844:720},isMobile:width===390,hasTouch:width===390,reducedMotion:'reduce'})
 const p=await ctx.newPage()
 p.setDefaultTimeout(45000)
 let errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 for(const {topic,kind} of lessons){
 errors=[]
 const plan=project('./src/'+kind+'/plan.json')
 await p.goto(origin+'?topic='+topic)
 await p.waitForFunction(()=>window.__studio?.room)
 await p.keyboard.press('Escape')
 await p.evaluate(()=>document.fonts.ready)
 const r=await p.evaluate(({topic,scenes})=>{
 const q=s=>document.querySelector('#page '+s),qa=s=>[...document.querySelectorAll('#page '+s)]
 const act=s=>window.__studio.act(s),go=i=>act('go:'+i),s=()=>__studio.state
 const issues=[],samples=[],record=(n,what,v)=>issues.push([n,what,v])
 const see=(n,label)=>{
 const page=document.querySelector('#page'),text=page.innerText
 if(/undefined|NaN|Infinity|\[object Object\]/.test(text))record(n,'text',label)
 const b=qa('button,.panel,.hint,.cn-expression,h1,.cn-question,.cn-choices,.cn-side,.ec-work').filter(e=>e.clientWidth&&e.clientHeight&&(e.scrollWidth-e.clientWidth>6||e.scrollHeight-e.clientHeight>6))
 if(b.length)record(n,'overflow',b.map(e=>[label,e.className,e.innerText.slice(0,25),e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight]))
 const raw=qa('.cn-expression').map(x=>x.innerText).filter(v=>/[_^]/.test(v));if(raw.length)record(n,'notation',raw)
 }
 let checks=0,roundtrips=0,visited=0
 for(let n=1;n<=scenes.length;n++){
 try{
 go(n);if(s().scene!==scenes[n-1].id)record(n,'scene',s().scene);else visited++;see(n,'start');checks++
 if(n===3&&topic!=='3.2'&&topic!=='3.3'){
 act('phase:0.5')
 if(q('[data-a=undo]')?.disabled)record(n,'halfwayUndoDisabled',true)
 act('origin');act('undo');if(s().phase!==.5)record(n,'originUndo',s().phase)
 act('reset');act('phase:1');act('lock');act('origin');act('undo')
 if(s().phase!==1)record(n,'lockedUndo',s().phase)
 act('reset')
 }
 const jumps=qa('[data-a^="jump:"]').map(b=>b.dataset.a)
 const count=Math.max(0,...jumps.map(v=>+v.slice(5)))
 if(count&&n!==scenes.length){
 const eq=()=>qa('.cn-expression').map(e=>e.innerText).join('|'),history=[eq()]
 for(let j=1;j<=count;j++){act('jump:'+j);history.push(eq());see(n,'step'+j);checks++}
 for(let j=count-1;j>=0;j--){act('jump:'+j);if(eq()!==history[j])record(n,'reverse',j);roundtrips++}
 act('jump:'+count)
 for(const a of qa('[data-a^="set:"]').map(x=>x.dataset.a)){act(a);see(n,a);checks++}
 for(const a of qa('input[type=range]')){
 for(const v of [a.min,a.max]){
 const el=q('[data-slider="'+a.dataset.slider+'"]');el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));see(n,a.dataset.slider+v);checks++
 if(Math.abs(s()[a.dataset.slider]-parseFloat(el.value))>1e-6)record(n,'slider',a.dataset.slider)
 }}
 }
 if(n===scenes.length-1&&q('[data-a^="quiz:"]')){
 for(let j=0;j<3;j++){act('quiz:'+j+':0');act('reveal:'+j)}
 see(n,'quiz')
 }
 if(n===scenes.length){act('jump:3');see(n,'end')}
 }catch(e){record(n,'exception',e.message)}
 }
 return {checks,roundtrips,issues,visited}
 },plan)
 all.push({width,topic,...r,errors:errors.slice()})
 console.log(width,topic,r.checks,r.roundtrips,[...new Set(r.issues.map(x=>x[1]))].join(','),errors.length)
 fs.writeFileSync('artifacts/logs/'+tag+'.json',JSON.stringify(all,null,1))
 }
 await ctx.close()
 }
 checkSeries(all,lessons)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
}
