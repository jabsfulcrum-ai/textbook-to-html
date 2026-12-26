'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {selectChanges, checkCoverage, legacyScenes} = require('../skills/textbook-to-html/scripts/check-copy.cjs')

const pubs = [{topic:'1.1', kind:'aa'}, {topic:'1.2', kind:'bb'}]
const scenes = () => [{id:'P04', title:'观察', body:'改变条件。'}, {id:'E01', title:'比较', body:'比较读数。'}]
const rows = [
  {topic:'1.2', id:'P04', field:'body', new:'改变条件。'},
  {topic:'1.1', id:'E01', field:'title', new:'比较'},
  {topic:'1.1', id:'E01', field:'body', new:'比较读数。'}
]
const select = (changes=rows, subset='', catalog=pubs, read=scenes) => selectChanges(catalog, changes, subset, read)

test('Uses catalog order and actual scene position, including title and body in the same scene', () => {
  const groups = select()
  assert.deepEqual(groups.map(g => g.topic), ['1.1','1.2'])
  assert.deepEqual(groups[0].changes.map(r => r.page), [2,2])
  assert.equal(select(rows,'1.2')[0].changes[0].page, 1)
})

test('Rejects unknown topics, duplicate fields, unapproved fields and stale source even outside a subset', () => {
  for (const patch of [{topic:'2.1'}, {id:'E99'}, {field:'note'}, {new:' '}, {new:'改过的句子'}]) {
    assert.throws(() => select([{...rows[0], ...patch},rows[1]],'1.1'))
  }
  for (const subset of ['1.1,1.1','1.3','1.2,']) assert.throws(() => select(rows,subset))
  assert.throws(() => select([]))
  assert.throws(() => select([...rows,rows[1]]))
  assert.throws(() => select(rows,'',[...pubs,pubs[0]]))
  assert.throws(() => select(rows,'',pubs,() => [...scenes(), scenes()[0]]))
  assert.throws(() => select(rows,'',[{...pubs[0],kind:'../private'},pubs[1]]))
})

test('Counts every reviewed field exactly once per width and fails on page or layout errors', () => {
  const groups = select(rows,'1.1')
  const verified = [390,1280].flatMap(w => ['title','body'].map(f => [w,'1.1','E01',f]))
  const log = {verified, errors:[], issues:[]}
  checkCoverage(groups,log)
  for (const patch of [{verified:verified.slice(1)}, {verified:[verified[1],...verified.slice(1)]},
    {errors:['script']}, {issues:['overflow']}]) {
    assert.throws(() => checkCoverage(groups,{...log,...patch}))
  }
  assert.throws(() => checkCoverage([],{...log,verified:[]}))
})

test('Original engines read visible subtitles, posters and proof prompts without evaluating code', () => {
  const body = [null,...Array.from({length:16}, (_,n) => ['body '+(n+1),'extra'])]
  const titles = ['',...Array.from({length:16},(_,n) => 'title '+(n+1))]
  const source = [
    'throw Error("must not execute")',
    'const TEXT='+JSON.stringify(body),
    'const titles='+JSON.stringify(titles),
    'const lines=[\'a<br>b\',\'c\',\'d\']',
    '<div class="subtitle">cover</div>',
    ...[6,12,13,16].map(n => n+":{cue:'cue "+n+"'}")
  ].join('\n')
  const sf = legacyScenes('sf',source)
  assert.equal(sf[0].body,'cover')
  assert.equal(sf[2].body,'ab')
  assert.equal(sf[15].body,'cue 16')
  assert.equal(legacyScenes('jt',source+"\nconst sub=hero?'hero':x")[0].body,'hero')
  const sl = legacyScenes('sl', source.replace(/const lines=.*/, "const lines=[TEXT[3][0],TEXT[8][0],'<b>z</b>']"))
  assert.equal(sl[2].body,'body 3')
  assert.equal(sl[14].body,'z')
  assert.throws(() => legacyScenes('sf',source.replace('16:{','17:{')))
})

test('Freezes only the display fields in publication order, preserving string section numbers', () => {
  const {collect} = require('../skills/textbook-to-html/scripts/check-copy.cjs')
  const catalog = [{topic:'2.1',kind:'a'}, {topic:'2.10',kind:'b'}]
  const sample = () => [{id:'E01',title:'读数',body:'比较两次测量',notes:'INTERNAL'}]
  const all = collect(catalog,undefined,sample)
  assert.deepEqual(all.map(r=>r.screen),['AE01','BE01'])
  assert(!JSON.stringify(all).includes('INTERNAL'))
  assert.deepEqual(collect(catalog,'2.10',sample),all.slice(1))
  assert.throws(()=>collect(catalog,'2.1,2.1',sample))
  assert.throws(()=>collect(catalog,'9.1',sample))
  assert.throws(()=>collect([...catalog,{topic:'3.1',kind:'a'}],undefined,sample))
})
