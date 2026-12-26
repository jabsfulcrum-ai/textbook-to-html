'use strict'
// Compare the painted preview with the same crop with just the canvas hidden.
// The style change lives only on the disposable test page.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const pj=require('node:module').createRequire(path.resolve('package.json'))
const {chromium}=pj('playwright'),sharp=pj('sharp')
const [origin,tag,subset='']=process.argv.slice(2)
assert(tag&&/^[a-z0-9-]+$/.test(tag)&&origin.endsWith('/')&&/^https?:$/.test(new URL(origin).protocol))
const topics=subset?subset.split(','):[]
const tasks=pj('./src/publications.json').filter(t=>!topics.length||topics.includes(t.topic))
assert(tasks.length&&(!topics.length||tasks.length===topics.length&&topics.every(t=>tasks.some(x=>x.topic===t))))
const out='artifacts/local/'+tag+'/'
fs.mkdirSync(out,{recursive:true})
;(async()=>{
 const b=await chromium.launch({channel:'chrome'}),results=[],errors=[]
 try{
 const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1})
 p.on('pageerror',e=>errors.push(e.message))
 await p.goto(origin)
 for(const {topic,model} of tasks){
  await p.locator('#list a[data-key="'+topic+'"]').hover({timeout:45000})
  await p.waitForFunction(model=>window.V2?.key===model&&V2.ready&&V2.painted,model,{timeout:60000})
  await p.waitForTimeout(1450)
  const camera=await p.evaluate(()=>V2.result.view)
  const c=p.locator('#art canvas')
  assert.equal(await c.count(),1)
  const clip=await c.boundingBox()
  assert(clip&&clip.width>100&&clip.height>100)
  const frame=async()=>sharp(await p.screenshot({clip})).removeAlpha().raw().toBuffer()
  const a=await frame()
  await p.screenshot({path:out+model+'.png'})
  const style=await p.addStyleTag({content:'#art canvas{visibility:hidden!important}'})
  const blank=await frame()
  await style.evaluate(el=>el.remove())
  assert.equal(blank.length,a.length)
  let count=0
  for(let j=0;j<a.length;j+=3)if(Math.max(...[0,1,2].map(k=>Math.abs(a[j+k]-blank[j+k])))>=18)count++
  const coverage=count*3/a.length
  const ok=coverage>.01&&camera.every(Number.isFinite)&&camera[3]>0&&camera[4]>0
  console.log(ok?'PASS':'FAIL',topic,model,(coverage*100).toFixed(2)+'%')
  results.push({topic,model,camera,coverage,ok})
  fs.writeFileSync(out+'report.json',JSON.stringify({origin,results,errors},null,2))
 }
 assert.deepEqual(errors,[])
 assert.deepEqual(results.filter(r=>!r.ok).map(r=>r.topic),[])
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
