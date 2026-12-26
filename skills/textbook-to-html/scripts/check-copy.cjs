'use strict'
// Run from the course project. Do not copy the private review list into this repository.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createRequire} = require('node:module')
const widths = [390, 1280]
const legacy = new Set(['jt', 'sf', 'sl'])
const readJSON = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const present = text => typeof text === 'string' && text.trim().length > 0

// The original three lessons have no plan.json. Read their literals without executing lesson.js.
// Poster captions and the flow lesson's proof prompts supersede TEXT on those pages.
function legacyScenes(kind, source) {
  const literal = name => {
    const match = source.match(new RegExp('^ *const '+name+'=(.+?);?$', 'm'))
    assert(match, 'Missing legacy '+name)
    return match[1]
  }
  const strings = name => Array.from(literal(name).matchAll(/(['"])([^'"\\]*?)\1/g), m => m[2])
  const titles = strings('titles')
  const copy = JSON.parse(literal('TEXT'))
  const lines = strings('lines')
  const panels = kind === 'sl' ? [15] : [3,8,15]
  assert(titles.length === copy.length && titles[0] === '' && copy[0] === null, 'Legacy title count')
  assert.equal(lines.length, panels.length, 'Legacy poster count')
  const subtitle = kind === 'jt' ? /const sub=hero\?'([^']+)'/ : /<div class="subtitle">([^<]+)<\/div>/
  const special = new Map([[1, source.match(subtitle)?.[1]]])
  panels.forEach((n,i) => special.set(n, lines[i]))
  if (kind === 'sf') {
    const cues = [...source.matchAll(/(\d+):\{\s*cue:'([^']+)'/g)]
    assert.deepEqual(cues.map(m => +m[1]), [6,12,13,16], 'Legacy proof prompts')
    for (const m of cues) special.set(+m[1], m[2])
  }
  return titles.slice(1).map((title,i) => {
    const n = i+1
    const body = special.has(n) ? special.get(n) : copy[n][0]
    assert(present(body), 'Missing legacy body')
    return {id:'E'+String(n).padStart(2,'0'), title, body:body.replace(/<\/?b>|<br>/g,'')}
  })
}

function sourceFor({kind,topic}) {
  const directory = path.join('src', kind)
  if (legacy.has(kind)) return legacyScenes(kind, fs.readFileSync(path.join(directory,'lesson.js'),'utf8'))
  const plan = readJSON(path.join(directory, 'plan.json'))
  assert.equal(plan.topic, topic, 'Plan topic')
  return plan.scenes
}

// Check the entire manifest before selecting a smaller public smoke test.
function selectChanges(publications, rows, subset = '', readScenes = sourceFor) {
  assert(Array.isArray(publications) && publications.length && Array.isArray(rows) && rows.length, 'Empty catalog or review')
  const catalog = new Map(), seen = new Set(), groups = new Map()
  for (const entry of publications) {
    const {topic, kind} = entry
    assert(present(topic) && present(kind) && /^[a-zA-Z0-9_-]+$/.test(kind) && !catalog.has(topic), 'Invalid or duplicate topic')
    catalog.set(topic, entry)
  }
  for (const {topic, id, field, new:text} of rows) {
    const entry = catalog.get(topic)
    assert(entry && present(id) && ['title','body'].includes(field) && present(text), 'Invalid or missing review field')
    const key = JSON.stringify([topic,id,field])
    assert(!seen.has(key), 'Duplicate review '+key)
    seen.add(key)
    if (!groups.has(topic)) {
      const scenes = readScenes(entry)
      assert(Array.isArray(scenes) && scenes.length && scenes.every(s => present(s.id)), 'Invalid scenes '+topic)
      assert.equal(new Set(scenes.map(s => s.id)).size, scenes.length, 'Duplicate scene '+topic)
      groups.set(topic, {topic,kind:entry.kind,scenes,changes:[]})
    }
    const group = groups.get(topic)
    const index = group.scenes.findIndex(scene => scene.id === id)
    assert(index >= 0 && group.scenes[index][field] === text, 'Missing scene or stale source '+key)
    group.changes.push({id, field, text, page:index+1})
  }
  const selected = subset ? subset.split(',') : [...groups.keys()]
  assert(selected.every(t => groups.has(t)) && new Set(selected).size === selected.length, 'Missing or repeated selected topic')
  return publications.filter(e => selected.includes(e.topic)).map(e => groups.get(e.topic))
}

function checkCoverage(groups, log) {
  assert(!log.errors.length && !log.issues.length, 'Page, copy or layout error')
  const expected = widths.flatMap(width => groups.flatMap(g => g.changes.map(c => [width,g.topic,c.id,c.field])))
  assert(expected.length > 0, 'No fields tested')
  assert.deepEqual(log.verified, expected, 'Missing, repeated or unordered copy check')
}

// Runs in the browser. Only selectors and field identifiers enter the page, never the review file.
async function inspect({kind, id, field, page, notes, old}) {
  await document.fonts.ready
  const root = document.querySelector('#page')
  if (window.__studio.kind !== kind || !root?.classList.contains('p'+page) ||
      (!old && window.__studio.state.scene !== id)) return {error:'wrong scene'}
  const title = field === 'title'
  let selector = title ? 'header h1' : 'header p'
  if (notes) selector = title ? '.drawer > h3' : '.drawer > p'
  else if (old && page === 1) selector = title ? '.hero' : '.subtitle'
  else if (old && root.classList.contains('isPoster')) selector = title ? '.posterPart h2' : '.posterPart p'
  const container = notes ? document.querySelector('#layer[data-kind="n"]') : root
  const el = container?.querySelector(selector)
  if (!el || !el.getClientRects().length || !el.offsetHeight || !el.offsetWidth || getComputedStyle(el).visibility !== 'visible')
    return {error:'missing or hidden field'}
  const limit = el.closest('header') && root.querySelector('.content')
  const overlap = limit ? el.getBoundingClientRect().bottom - limit.getBoundingClientRect().top : 0
  const dx = el.scrollWidth - el.clientWidth, dy = el.scrollHeight - el.clientHeight
  if (dx > 3 || dy > 3 || overlap > 1) return {error:'overflow',dx,dy,overlap}
  return {text:el.innerText}
}

function collect(publications, filter, readScenes = sourceFor) {
  const selected = filter ? filter.split(',') : publications.map(e => e.topic)
  const topics = new Set(), screens = new Set(), rows = []
  for (const entry of publications) {
    const {topic,kind} = entry
    assert(/^[0-9]+[.][0-9]+$/.test(topic) && typeof topic === 'string' &&
      !topics.has(topic) && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(kind), 'Invalid catalog')
    topics.add(topic)
    if (!selected.includes(topic)) continue
    const scenes = readScenes(entry)
    assert(scenes.length, 'Empty topic '+topic)
    for (const {id,title,body} of scenes) {
      const screen = kind.toUpperCase()+id
      assert([id,title,body].every(present) && !screens.has(screen), 'Empty text or ambiguous screen ID')
      screens.add(screen)
      rows.push({topic,id,screen,title,body})
    }
  }
  assert(rows.length && new Set(selected).size===selected.length && selected.every(t=>topics.has(t)), 'Missing or repeated topic')
  return rows
}

async function run([base, file, tag, subset, ...extra]) {
  if (base === '--freeze') {
    assert(file && !subset && !extra.length, 'Expected --freeze private.json [topic,topic]')
    const rows = collect(readJSON('src/publications.json'),tag)
    fs.writeFileSync(file,JSON.stringify(rows,null,2)+'\n',{flag:'wx',mode:0o600})
    console.log(new Set(rows.map(s=>s.topic)).size,'topics',rows.length,'scenes')
    return
  }
  const url = new URL(base)
  assert(/^https?:$/.test(url.protocol) && !url.search && !url.hash && !url.username && !url.password &&
    base.endsWith('/') && file && tag && /^[a-zA-Z0-9_-]+$/.test(tag) && !extra.length,
    'Expected baseURL/ review.json report-name [topic,topic]')
  const groups = selectChanges(readJSON('src/publications.json'), readJSON(file), subset)
  const log = {base,start:new Date(),errors:[],issues:[],verified:[]}
  const dest = path.join('artifacts','logs',tag+'.json')
  fs.mkdirSync(path.dirname(dest),{recursive:true})
  fs.writeFileSync(dest,'', {flag:'wx', mode:0o600})
  const save = () => fs.writeFileSync(dest, JSON.stringify(log,null,1)+'\n')
  const {chromium} = createRequire(path.resolve('package.json'))('playwright')
  const browser = await chromium.launch({channel:'chrome'})
  const norm = s => s.replace(/\s+/g,'')
  try {
    for (const width of widths) {
      const mobile = width === 390
      const ctx = await browser.newContext({viewport:{width,height:mobile?844:720},hasTouch:mobile,isMobile:mobile,reducedMotion:'reduce'})
      const p = await ctx.newPage()
      p.setDefaultTimeout(35000)
      let active
      p.on('pageerror', e => log.errors.push([width,active,e.name]))
      for (const {topic,kind,changes} of groups) {
        active = topic
        const old = legacy.has(kind)
        await p.goto(base+'?topic='+encodeURIComponent(topic),{waitUntil:'domcontentloaded'})
        await p.waitForFunction(() => window.__studio?.room)
        await p.keyboard.press('Escape')
        await p.waitForSelector('#page.p1')
        for (const {id, field, page, text} of changes) {
          const key = [width,topic,id,field]
          if (old) {
            await p.keyboard.press('Home')
            for (let i=1; i<page; i++) await p.keyboard.press('ArrowRight')
          } else await p.evaluate(n => window.__studio.act('go:'+n), page)
          const notes = !old && page === 1
          if (notes) await p.keyboard.press('n')
          const result = await p.evaluate(inspect,{kind,id,field,page,notes,old})
          if (notes) await p.keyboard.press('Escape')
          if (result.error) log.issues.push([...key,result])
          else if (norm(result.text) !== norm(text)) log.issues.push([...key,{error:'text mismatch'}])
          else log.verified.push(key)
        }
        save()
      }
      await ctx.close()
    }
    console.log(log.verified.length,'verified',log.issues.length,'issues',log.errors.length,'errors',dest)
    checkCoverage(groups, log)
    log.done = new Date()
  } finally {
    save()
    await browser.close()
  }
}

module.exports = {collect, legacyScenes, selectChanges, checkCoverage}
if (require.main === module) run(process.argv.slice(2)).catch(e => {console.error(e);process.exitCode=1})
