'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {makePlan, fillCounts} = require('../skills/textbook-to-html/scripts/scene-plan.cjs')
const {checkCoverage} = require('../skills/textbook-to-html/scripts/check-studio.cjs')

function topic(id, n) {
  return {topic:id, scenes:Array.from({length:n}, (_,i)=>({
    id:'s'+i, title:'观察 '+i, notes:'PRIVATE', pages:[i+1],
    ...(i===0?{}:{route:i%2?'work':'heat'}),
    ...(i===n-1?{review:'s1'}:{})
  }))}
}

test('short and long lessons share navigation without equal lengths',()=>{
  const a = topic('1.1',5), b = topic('1.2',29)
  a.scenes.forEach(s=>delete s.route)
  const short=makePlan(a), long=makePlan(b)
  assert.deepEqual(short.routes,[])
  assert.equal(short.total,5)
  assert.equal(long.total,29)
  assert.equal(long.pages.at(-1).review,2)
  assert.equal(fillCounts('{{count:1.2}} 幕 / {{count:1.1}} 幕',[short,long]),'29 幕 / 5 幕')
  assert(!JSON.stringify(short).includes('PRIVATE'))
  assert.deepEqual(long.routes[0].pages,Array.from({length:14},(_,i)=>2*i+2))
})

test('inserting and merging keep a review target by ID, missing references fail',()=>{
  const data=topic('2.4',5)
  data.scenes.splice(1,0,{id:'mechanism',title:'新证据'})
  const edited=makePlan(data)
  assert.equal(edited.total,6)
  assert.equal(edited.pages.at(-1).review,3)
  data.scenes.splice(1,1)
  assert.equal(makePlan(data).pages.at(-1).review,2)
  data.scenes.splice(1,1)
  assert.throws(()=>makePlan(data),/Unknown review/)
  assert.throws(()=>makePlan(topic('2.5',0)),/Empty scene/)
  const copy=topic('2.6',4)
  copy.scenes.push(copy.scenes[0])
  assert.throws(()=>makePlan(copy),/Duplicate scene/)
  assert.throws(()=>fillCounts('empty',[edited]),/Missing directory/)
  assert.throws(()=>fillCounts('{{count:2.4}} {{count:2.4}}',[edited]),/repeated count/)
})

test('coverage follows each actual list and detects truncated, missing and clipped pages',()=>{
  const topics=[makePlan(topic('1.1',5)),makePlan(topic('1.2',29))]
  const cases = topics.flatMap(t=>['1280-720','1440-900','1920-1080','390-844'].map(v=>({
    id:t.topic+'-'+v, errors:[], pages:t.pages.map(p=>({p:p.page,ok:true,bad:[]}))
  })))
  const report={failures:[],bounds:[],cases}
  assert.equal(checkCoverage(report,topics),136)
  const c=cases.at(-1), last=c.pages.pop()
  assert.throws(()=>checkCoverage(report,topics),/Page coverage/)
  c.pages.push(last)
  last.bad.push('clip')
  assert.throws(()=>checkCoverage(report,topics),/layout or content/)
  last.bad=[]
  cases.pop()
  assert.throws(()=>checkCoverage(report,topics),/Missing or duplicate/)
})
