import {shape,compareShape,triangles,compareMesh,difference,grade,compareBaseline,verify} from './audit-instrument-similarity.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
const a=[0,0,0, 1,0,0, 0,1,1],b=[0,1,1, 1,0,0, 0,0,0]
const A=triangles([{coords:[...a,...a, ...b,0,0,0,0,0,0,0,0,1]}])
const B=triangles([{coords:b}])
assert.deepEqual(compareMesh(A,B),{common:1,union:1,jaccard:1})
const c=a.map((v,i)=>3*v+7),C=triangles([{coords:c}])
assert.equal(compareMesh(A,C).jaccard,0)
const S=shape([a],{min:[0,0,0],max:[1,1,1]})
assert.equal(compareShape(S,shape([c],{min:[7,7,7],max:[10,10,10]})).centered,1)
assert.equal(compareShape(S,shape([c.map((v,i)=>i%3?v:17-v)],{min:[7,7,7],max:[10,10,10]})).reflected,1)
assert.throws(()=>triangles([{coords:[0,0,0,0,0,0,1,2,3]}]))
assert.throws(()=>triangles([{coords:[...a,NaN,0,1,2,3,4,5,6,7]}]))
assert.equal(difference([233,232,229,0,0,0],[233,232,229,20,0,0]),0)
assert.equal(difference([233,232,229,0,0,0],[233,232,229,21,0,0]),1)
assert.throws(()=>difference([233,232,229],[233,232,229]))
const p={a:'1.1',b:'1.2',difference:.05,jaccard:0,centered:0,reflected:0}
assert.equal(grade(p),'amber')
assert.equal(grade({...p,reflected:.91}),'red')
assert.equal(grade({...p,difference:.04}),'red')
assert.equal(grade({...p,difference:.30}),'clear')
const records=['1.1','1.2'].map(topic=>({topic,model:topic,hash:topic,image:topic,cover:topic})),red={...p,grade:'red'}
assert.equal(compareBaseline(records,[{...red}],{records,pairs:[red]}).problems.length,0)
assert.equal(compareBaseline(records,[{...red}],{records,pairs:[red]},['1.1']).problems.length,1)
assert.equal(compareBaseline([{...records[0],image:'new'},records[1]],[{...red}],{records,pairs:[red]}).problems.length,1)
assert.equal(compareBaseline(records.slice(0,1),[],{records,pairs:[red]}).problems.length,1)
const hash=b=>createHash('sha256').update(b).digest('hex')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rig-audit-'))
try{
 const write=(f,b)=>{const dest=path.join(tmp,f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b);return dest}
 const rs=[{topic:'1.1',model:'one',hash:hash('abc'),image:hash('def')}]
 write('src/publications.json',JSON.stringify(rs))
 write('assets/glb/one.glb','abc')
 write('assets/covers/one.webp','def')
 write('screen.png','fixture')
 const r=JSON.stringify({format:'instrument-mesh-v1',state:'awaiting-manual-review',changed:['1.1'],records:rs,pairs:[],problems:[]})
 const report=write('report.json',r)
 const row={topic:'1.1',intervention:'command',mechanism:'test',response:'response',evidence:'screen.png'}
 const save=lesson=>write('review.json',JSON.stringify({reportSHA:hash(r),lessons:[lesson],amber:[]}))
 assert.throws(()=>verify(tmp,report,save({...row,response:''})))
 assert.throws(()=>verify(tmp,report,save({...row,evidence:'missing.png'})))
 assert.equal(verify(tmp,report,save(row)).lessons,1)
 write('assets/glb/one.glb','other')
 assert.throws(()=>verify(tmp,report,save(row)))
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
console.log('PASS world-space sets, quantization, translation, scaling, reflection, image thresholds, scope, manual review and stale assets')
