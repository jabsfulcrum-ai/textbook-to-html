'use strict'
// Run from the Studio project root, with its Chrome test dependencies installed.
const fs = require('node:fs'), path = require('node:path')
const assert = require('node:assert/strict')
const {parseArgs} = require('node:util')
const {createRequire} = require('node:module')
const {makePlan} = require('./scene-plan.cjs')
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))

function checkCoverage(report, topics) {
  assert.deepEqual(report.failures, [], 'Chrome failures')
  assert.deepEqual(report.bounds, [], 'Clipped observation controls')
  let checked = 0
  for (const {topic, total} of topics) {
    for (const viewport of ['1280-720','1440-900','1920-1080','390-844']) {
      const id = topic + '-' + viewport
      const found = report.cases.filter(c => c.id === id)
      assert.equal(found.length, 1, 'Missing or duplicate Chrome case ' + id)
      const [c] = found
      assert.deepEqual(c.errors, [], id)
      assert.deepEqual(c.pages.map(p => p.p), Array.from({length:total},(_,i) => i+1), 'Page coverage ' + id)
      for (const p of c.pages) {
        assert(p.ok && p.bad?.length === 0, id + ' P' + p.p + ' layout or content error')
        checked++
      }
    }
  }
  return checked
}

async function wheel(p, pageNo, total) {
  await p.evaluate(()=>document.fonts.ready)
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const point = await p.locator('#stage').evaluate(stage => {
    const r = stage.getBoundingClientRect()
    // Chrome can retarget a finger landing near a button even when elementFromPoint finds a label.
    const controls='button,a,input,textarea,select,summary,[contenteditable],[role=button],[role=slider],[data-a],[data-drag],[data-tip],[data-slider],[data-digit],#hud,#layer'
    const boxes=[...stage.querySelectorAll(controls)].filter(el=>!el.closest('#layer:not(:has(*)),#hud:not(.up)')).map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height)
    for (const u of [.5,.3,.7,.15,.85]) for (const v of [.5,.3,.7,.15,.8]) {
      const x = Math.round(r.left+r.width*u), y = Math.round(r.top+r.height*v)
      const el = document.elementFromPoint(x,y)
      if (el?.closest('#stage') && !el.closest(controls) &&
          boxes.every(r=>Math.hypot(Math.max(0,r.left-x,x-r.right),Math.max(0,r.top-y,y-r.bottom))>24)) return {x,y}
    }
  })
  assert(point, 'No non-control area for touch test')
  const session = await p.context().newCDPSession(p)
  try {
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:7,...point,force:.7,radiusX:3,radiusY:3}]})
    try { await p.locator('#jt-wheel').waitFor({timeout:3000}) }
    finally { await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}) }
    const center = p.locator('#jt-wheel .jt-wheel-center')
    assert.equal((await center.innerText()).replace(/\s/g,''),pageNo+'/'+total,'Touch wheel page count')
    const label = await center.getAttribute('aria-label')
    assert.deepEqual((label || '').match(/\d+/g)?.map(Number),[pageNo,total],'Touch wheel accessible count')
    await center.tap()
    await p.locator('#jt-wheel').waitFor({state:'hidden'})
  } finally { await session.detach() }
}

async function audit(browser, origin, mobile, plans, previous) {
  const p = await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1280,height:720},
    isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'})
  p.setDefaultTimeout(15000)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  p.on('response', r => {if(r.status() >= 400) errors.push(r.status()+' '+r.url())})
  const key = k => p.keyboard.press(k)
  const at = async (n,total) => {
    await p.locator('#page.p'+n).waitFor()
    const pair = (await p.locator('#foot b').last().innerText()).match(/(\d+)\s*\/\s*(\d+)/)
    assert.deepEqual(pair?.slice(1).map(Number),[n,total], 'Footer at '+p.url())
    const pct = await p.locator('#progress').evaluate(el => parseFloat(el.style.width))
    assert(Math.abs(pct-100*n/total)<.01, 'Progress at '+p.url()+' P'+n)
  }
  try {
    await p.goto(origin,{waitUntil:'domcontentloaded'})
    await p.locator('.volume nav a').first().waitFor()
    const topics = await p.locator('.volume nav a').evaluateAll(els => els.map(a=>({
      topic:new URL(a.href).searchParams.get('topic'), url:a.href,
      total:Number(a.querySelector('.index span')?.textContent.match(/(\d+)\s*幕/)?.[1])
    })))
    assert(topics.length && new Set(topics.map(t=>t.topic)).size===topics.length,'Missing or duplicate directory routes')
    for(const {topic} of [...previous,...plans]) assert(topics.some(t=>t.topic===topic),'Missing route '+topic)
    for(const {topic,total,url} of topics) {
      assert(topic && Number.isSafeInteger(total) && total>0,'Invalid directory card '+url)
      const entry = new URL(url)
      assert.equal(entry.origin,new URL(origin).origin,'Unexpected origin')
      const plan = plans.find(item=>item.topic===topic)
      if(plan) assert.equal(total,plan.total,topic+' plan vs directory')
      // Navigation is independently testable with fallback figures. Test WebGL separately.
      entry.searchParams.set('render','png')
      await p.goto(entry.href,{waitUntil:'domcontentloaded'})
      await p.locator('#jt-room:not(.preparing)').waitFor()
      await key('Escape')
      await at(1,total)
      await key('g')
      const thumbs=p.locator('#layer .thumb')
      await thumbs.first().waitFor()
      assert.equal(await thumbs.count(),total,topic+' index count')
      const links = await thumbs.evaluateAll(els=>els.map(el=>el.dataset.a))
      assert.deepEqual(links,Array.from({length:total},(_,i)=>'go:'+(i+1)),topic+' index targets')
      await key('Escape')
      await p.locator('#layer .thumb').first().waitFor({state:'detached'})
      await key('End')
      await at(total,total)
      if(mobile) { await wheel(p,total,total); await at(total,total) }
      await key('Home')
      for(let n=1;n<=total;n++){
        if(n>1) await key('ArrowRight')
        await at(n,total)
      }
      await key('ArrowRight')
      await at(total,total)
      if(total>1){await key('ArrowLeft'); await at(total-1,total)}
    }
    assert.deepEqual(errors,[],'Browser errors')
    return topics.map(({topic,total})=>({topic,total}))
  } finally { await p.close() }
}

async function main() {
  const {values} = parseArgs({options:{
    origin:{type:'string',default:'http://127.0.0.1:8322/'},
    plan:{type:'string',multiple:true,default:[]}, previous:{type:'string'}, report:{type:'string'}
  }})
  const plans = values.plan.map(file=>makePlan(json(file)))
  assert.equal(new Set(plans.map(p=>p.topic)).size,plans.length,'Duplicate plans')
  const previous = values.previous?json(values.previous).topics:[]
  const {chromium} = createRequire(path.resolve('package.json'))('playwright')
  const browser = await chromium.launch({channel:'chrome',headless:true})
  try {
    const desktop = await audit(browser,values.origin,false,plans,previous)
    const mobile = await audit(browser,values.origin,true,plans,previous)
    assert.deepEqual(desktop,mobile,'Mobile and desktop directory mismatch')
    const checked = values.report?checkCoverage(json(values.report),desktop):undefined
    console.log(JSON.stringify({chrome:browser.version(),origin:values.origin,topics:desktop,
      total:desktop.reduce((sum,t)=>sum+t.total,0),navigation:['desktop','touch-emulation'],reportPages:checked},null,2))
  } finally { await browser.close() }
}
module.exports = {checkCoverage}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
