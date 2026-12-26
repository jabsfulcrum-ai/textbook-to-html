// node /path/to/audit-instrument-similarity.mjs --out artifacts/logs/NEW --baseline .../report.json
// See rig-audit-guide.md. Project dependencies are resolved under --root, never under the skill.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const sha=b=>createHash('sha256').update(b).digest('hex')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const put=(dir,name,v)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(v,null,2)+'\n',{flag:'wx'})
const format='instrument-mesh-v1'
export const limits={red:{imageBelow:.05,mesh:.85,shape:.90},amber:{imageBelow:.10,mesh:.60,shape:.60}}
const side=64
const bitCount=n=>{n-=n>>>1&0x55555555;n=(n&0x33333333)+(n>>>2&0x33333333);return ((n+(n>>>4)&0xf0f0f0f)*0x1010101)>>>24}
function setBit(dst,index){dst[index>>>5]|=1<<(index&31)}
// Normalize translation, uniform scale and left/right reflection. Do not stretch individual axes.
export function shape(points,bounds){
 const plain=new Uint32Array(side**3/32),mirror=new Uint32Array(plain.length)
 const {min,max}=bounds
 const mid=min.map((v,i)=>(v+max[i])/2)
 const scale=(side-1)/Math.max(...min.map((v,i)=>max[i]-v))
 assert(Number.isFinite(scale)&&scale>0,'empty 3D bounds')
 // floor from a half-voxel pad, with deterministic tie breaking on transformed boundaries
 const quant=(x,i)=>Math.floor(side/2+(x-mid[i])*scale+1e-8)
 for(const coords of points)for(let i=0;i<coords.length;i+=3){
  const x=quant(coords[i],0),offset=side*(quant(coords[i+1],1)+side*quant(coords[i+2],2))
  setBit(plain,offset+x);setBit(mirror,offset+quant(2*mid[0]-coords[i],0))
 }
 const size=plain.reduce((s,n)=>s+bitCount(n),0)
 return {plain,mirror,size}
}
export function compareShape(a,b){
 let hits=0,mirroredHits=0
 for(let i=0;i<a.plain.length;i++){
  hits+=bitCount(a.plain[i]&b.plain[i])
  mirroredHits+=bitCount(a.plain[i]&b.mirror[i])
 }
 const jac=n=>n/(a.size+b.size-n)
 return {centered:jac(hits),reflected:jac(mirroredHits)}
}
// Keep each vertex exact as a 48-bit integer. Sort triples once per asset. No hashed face collisions.
export function triangles(parts){
 let total=0
 for(const {coords,idx} of parts){const n=idx?idx.count:coords.length/3;assert.equal(n%3,0);total+=n}
 const a=new Float64Array(total)
 let end=0
 for(const {coords,idx} of parts){
  const v=new Float64Array(coords.length/3)
  for(let i=0;i<v.length;i++){
   const x=Math.round(coords[3*i]*500),y=Math.round(coords[3*i+1]*500),z=Math.round(coords[3*i+2]*500)
   assert(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<32768,'invalid coordinate or model outside ±65.534')
   v[i]=((x+32768)*65536+y+32768)*65536+z+32768
  }
  for(let j=0;j<(idx?idx.count:v.length);j+=3){
   let x=v[idx?idx.getX(j):j],y=v[idx?idx.getX(j+1):j+1],z=v[idx?idx.getX(j+2):j+2]
   if(x>y){const t=x;x=y;y=t}
   if(y>z){const t=y;y=z;z=t}
   if(x>y){const t=x;x=y;y=t}
   if(x===y||y===z)continue
   a[end++]=x;a[end++]=y;a[end++]=z
  }
 }
 assert(end>0,'no valid faces')
 const order=new Uint32Array(end/3)
 for(let i=0;i<order.length;i++)order[i]=3*i
 order.sort((i,j)=>a[i]-a[j]||a[i+1]-a[j+1]||a[i+2]-a[j+2])
 const out=new Float64Array(end)
 let m=0
 for(const i of order){
  if(m&&a[i]===out[m-3]&&a[i+1]===out[m-2]&&a[i+2]===out[m-1])continue
  out[m++]=a[i];out[m++]=a[i+1];out[m++]=a[i+2]
 }
 return out.subarray(0,m)
}
export function compareMesh(a,b){
 let common=0
 for(let i=0,j=0;i<a.length&&j<b.length;){
  const d=a[i]-b[j]||a[i+1]-b[j+1]||a[i+2]-b[j+2]
  if(d<=0)i+=3
  if(d>=0)j+=3
  if(!d)common++
 }
 const union=(a.length+b.length)/3-common
 return {common,union,jaccard:common/union}
}
const fg=(a,i)=>Math.abs(a[i]-233)+Math.abs(a[i+1]-232)+Math.abs(a[i+2]-229)>28
export function difference(a,b){
 let changed=0,union=0
 assert.equal(a.length,b.length)
 for(let i=0;i<a.length;i+=3){
  if(fg(a,i)||fg(b,i)){
   union++
   if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>20)changed++
  }
 }
 assert(union,'blank previews')
 return changed/union
}
export function grade(p){
 for(const [name,t] of Object.entries(limits)){
  if(p.difference<t.imageBelow||p.jaccard>=t.mesh||Math.max(p.centered,p.reflected)>=t.shape)return name
 }
 return 'clear'
}
function paths(root,{topic,model,cover}){
 assert(typeof topic==='string'&&/^\d+\.\d+$/.test(topic),String(topic))
 for(const k of [model,cover||model])assert(typeof k==='string'&&/^[A-Za-z0-9_-]+$/.test(k),String(k))
 return [path.join(root,'assets/glb',model+'.glb'),path.join(root,'assets/covers',(cover||model)+'.webp')]
}
const inventory=root=>read(path.join(root,'src/publications.json'))
async function dependencies(root){
 const req=createRequire(path.resolve(root,'package.json'))
 const load=name=>import(pathToFileURL(req.resolve(name)).href)
 const {GLTFLoader}=await load('three/addons/loaders/GLTFLoader.js')
 const {MeshoptDecoder}=await load('three/addons/libs/meshopt_decoder.module.js')
 return {sharp:req('sharp'),loader:new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),Vector3:req('three').Vector3}
}
async function decode(root,item,{sharp,loader,Vector3}){
 const {topic,model}=item,[g,c]=paths(root,item)
 const glb=fs.readFileSync(g),cover=fs.readFileSync(c)
 const img=await sharp(cover).flatten({background:'#e9e8e5'}).resize(168,106,{fit:'contain',background:'#e9e8e5'}).removeAlpha().raw().toBuffer()
 assert.equal(img.length,168*106*3)
 difference(img,img)
 const {scene}=await loader.parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')
 scene.updateMatrixWorld(true)
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],parts=[],pt=new Vector3()
 scene.traverse(obj=>{
  if(!obj.isMesh)return
  assert(!obj.isInstancedMesh&&!obj.isSkinnedMesh,'expand instanced/skinned geometry first')
  const p=obj.geometry.attributes.position,coords=new Float64Array(3*p.count)
  for(let i=0;i<p.count;i++){
   pt.fromBufferAttribute(p,i).applyMatrix4(obj.matrixWorld).toArray(coords,i*3)
   for(let d=0;d<3;d++){
    const n=coords[3*i+d]
    min[d]=Math.min(min[d],n);max[d]=Math.max(max[d],n)
   }
  }
  parts.push({coords,idx:obj.geometry.index})
 })
 const faces=triangles(parts),grid=shape(parts.map(p=>p.coords),{min,max})
 const record={topic,model,hash:sha(glb),image:sha(cover),cover:sha(img),faces:faces.length/3,voxels:grid.size}
 return {record,faces,grid,img}
}
function compare(a,b){
 const p={a:a.record.topic,b:b.record.topic,difference:difference(a.img,b.img),...compareMesh(a.faces,b.faces),...compareShape(a.grid,b.grid)}
 p.grade=grade(p)
 return p
}
const pairId=(a,b)=>[a,b].sort().join('/')
const indexPairs=pairs=>new Map(pairs.map(p=>[pairId(p.a,p.b),p]))
const byTopic=records=>new Map(records.map(x=>[x.topic,x]))
export async function measure(root){
 const list=inventory(root),deps=await dependencies(root)
 assert(list.length>=2&&byTopic(list).size===list.length,'missing or repeated topic')
 const data=[],pairs=[]
 for(const item of list){
  const x=await decode(root,item,deps)
  for(const old of data)pairs.push(compare(old,x))
  data.push(x)
  if(data.length%10===0)console.log('decoded',data.length,'of',list.length)
 }
 return {data,pairs,deps}
}
export function compareBaseline(records,pairs,before,required=[]){
 const prior=byTopic(before?.records||[]),current=byTopic(records)
 const changed=records.filter(r=>{
  const b=prior.get(r.topic)
  return !b||r.model!==b.model||r.hash!==b.hash||r.image!==b.image
 }).map(r=>r.topic)
 const changedSet=new Set(changed),old=indexPairs(before?.pairs||[])
 const problems=[]
 for(const t of prior.keys())if(!current.has(t))problems.push('removed topic '+t)
 for(const t of required){
  const r=current.get(t),b=prior.get(t)
  if(!r||!b||r.hash===b.hash||r.cover===b.cover)problems.push('missing model or preview rebuild '+t)
 }
 for(const p of pairs){
  const q=old.get(pairId(p.a,p.b))
  p.inherited=!!(q&&!changedSet.has(p.a)&&!changedSet.has(p.b)&&q.grade===p.grade)
  if(p.grade==='red'&&!p.inherited)problems.push('new red pair '+p.a+' / '+p.b)
 }
 return {changed,problems}
}
const hints=(p)=>[p.a,p.b,...['difference','jaccard','centered','reflected'].map(k=>(p[k]*100).toFixed(2)),p.grade,p.inherited?'inherited':'current']
async function board(sharp,dir,name,tiles){
 const cols=tiles.length<6?2:6,w=191,h=133,layers=[]
 for(const [i,[x,label]] of tiles.entries()){
  const left=i%cols*w+9,top=Math.floor(i/cols)*h
  assert(/^[A-Za-z0-9. _-]+$/.test(label))
  layers.push({input:x.img,raw:{width:168,height:106,channels:3},left,top},
  {input:Buffer.from('<svg width="182" height="21"><text x="1" y="14" font-size="12" font-family="Arial">'+label+'</text></svg>'),left,top:top+106})
 }
 if(layers.length)await sharp({create:{width:w*cols,height:h*Math.ceil(tiles.length/cols),channels:3,background:'#e9e8e5'}}).composite(layers).jpeg({quality:94}).toFile(path.join(dir,name+'.jpg'))
}
function reviewTemplate(report,reportSHA){
 const {changed,pairs}=report
 return {reportSHA,lessons:changed.map(topic=>({topic,intervention:'',mechanism:'',response:'',evidence:''})),
   amber:pairs.filter(p=>!p.inherited&&p.grade==='amber').map(({a,b})=>({a,b,reason:''}))}
}
const filled=s=>typeof s==='string'&&s.trim().length>0
export function verify(root,reportPath,reviewPath){
 const report=read(reportPath),review=read(reviewPath)
 assert(report.format===format&&report.state==='awaiting-manual-review','inventory or failed audit cannot pass')
 assert.deepEqual(report.problems,[])
 const template=reviewTemplate(report,sha(fs.readFileSync(reportPath)))
 assert.equal(review.reportSHA,template.reportSHA,'report changed')
 const list=inventory(root)
 assert.deepEqual(list.map(r=>r.topic),report.records.map(r=>r.topic),'catalog changed')
 for(const [i,item] of list.entries()){
  const [g,c]=paths(root,item),r=report.records[i]
  assert.equal(r.model,item.model)
  assert.equal(sha(fs.readFileSync(g)),r.hash,'GLB changed '+item.topic)
  assert.equal(sha(fs.readFileSync(c)),r.image,'preview changed '+item.topic)
 }
 assert.deepEqual(review.lessons.map(r=>r.topic),report.changed,'incomplete lessons')
 const evidence=new Set()
 for(const row of review.lessons){
  for(const field of ['intervention','mechanism','response','evidence'])assert(filled(row[field]),row.topic+' missing '+field)
  const file=path.resolve(root,row.evidence)
  assert(fs.realpathSync(file).startsWith(fs.realpathSync(root)+path.sep)&&/\.(png|jpe?g|webp|mp4|webm)$/i.test(file),'use a local screenshot or film')
  assert(fs.statSync(file).size>0&&fs.statSync(file).isFile())
  const digest=sha(fs.readFileSync(file))
  assert(!evidence.has(digest),'duplicate proof '+row.topic)
  evidence.add(digest)
 }
 assert.deepEqual(review.amber.map(r=>pairId(r.a,r.b)),template.amber.map(r=>pairId(r.a,r.b)),'missing amber pair')
 for(const row of review.amber)assert(filled(row.reason),row.a+' / '+row.b+' missing comparison')
 return {lessons:report.changed.length,amber:review.amber.length,reportSHA:review.reportSHA,reviewSHA:sha(fs.readFileSync(reviewPath))}
}
async function main(){
 const {values:v}=parseArgs({options:{root:{type:'string',default:'.'},out:{type:'string'},baseline:{type:'string'},'previous-root':{type:'string'},changed:{type:'string'},inventory:{type:'boolean'},verify:{type:'string'},review:{type:'string'}}})
 const root=path.resolve(v.root)
 if(v.verify){
  assert(v.review&&!v.out&&!v.inventory&&!v.baseline&&!v.changed&&!v['previous-root'],'--verify report.json --review review.json')
  console.log('PASS review completeness and current assets',verify(root,v.verify,v.review));return
 }
 assert(v.out&&!v.review,'--out NEW_DIRECTORY required')
 if(v.inventory)assert(!v.baseline&&!v.changed&&!v['previous-root'],'--inventory is read-only historical measurement')
 if(v['previous-root']||v.changed)assert(v.baseline,'--baseline required for replacements')
 if(v.changed)assert(v['previous-root'],'--previous-root required when remodelling')
 const before=v.baseline?read(v.baseline):null,dir=path.resolve(v.out)
 if(before)assert.equal(before.format,format,'incompatible baseline')
 fs.mkdirSync(path.dirname(dir),{recursive:true});fs.mkdirSync(dir)
 const {data,pairs,deps}=await measure(root),records=data.map(x=>x.record)
 const {changed,problems}=compareBaseline(records,pairs,before,v.changed?.split(',')||[])
 const replacements=[],oldNew=[],lookup=new Map(data.map(x=>[x.record.topic,x]))
 if(v['previous-root']){
  const previous=path.resolve(v['previous-root']),prevItems=byTopic(inventory(previous)),prevRecords=byTopic(before.records)
  for(const t of changed){
   if(!prevRecords.has(t))continue
   const old=await decode(previous,prevItems.get(t),deps),current=lookup.get(t)
   assert.deepEqual(old.record,prevRecords.get(t),'baseline does not match prior GLB or preview '+t)
   const p=compare(old,current);replacements.push(p)
   if(v.changed?.split(',').includes(t)&&p.grade==='red')problems.push('rebuild too close to previous '+t)
   oldNew.push([{img:old.img},'before '+t],[current,'after '+t])
  }
 }
 const count=(a,g)=>a.filter(p=>p.grade===g).length
 const summary={lessons:records.length,pairs:pairs.length,red:count(pairs,'red'),amber:count(pairs,'amber'),
   newRed:count(pairs.filter(p=>!p.inherited),'red'),newAmber:count(pairs.filter(p=>!p.inherited),'amber'),
   coverBelow5:pairs.filter(p=>p.difference<.05).length,changed:changed.length}
 const index=indexPairs(pairs)
 const delta=before?.pairs.filter(p=>p.grade==='red').map(p=>{
   const q=index.get(pairId(p.a,p.b))
   return {a:p.a,b:p.b,before:p.grade,now:q?.grade||'missing',meshBefore:p.jaccard,meshNow:q?.jaccard,differenceBefore:p.difference,differenceNow:q?.difference}
 })
 const state=v.inventory?'inventory':problems.length?'blocked':'awaiting-manual-review'
 const report={format,state,limits,summary,baseline:v.baseline?sha(fs.readFileSync(v.baseline)):null,changed,problems,records,delta,replacements,pairs}
 const reviewRows=pairs.filter(p=>p.grade!=='clear').sort((a,b)=>Number(a.inherited)-Number(b.inherited)||b.grade.localeCompare(a.grade)||b.jaccard-a.jaccard)
 const nearest=changed.map(t=>{
  const others=pairs.filter(p=>p.a===t||p.b===t),best=f=>others.reduce((a,b)=>f(a)>f(b)?a:b)
  const other=p=>p.a===t?p.b:p.a
  return {topic:t,image:other(best(p=>1-p.difference)),mesh:other(best(p=>p.jaccard)),shape:other(best(p=>Math.max(p.centered,p.reflected)))}
 })
 report.nearest=nearest
 await board(deps.sharp,dir,'models',data.map(x=>[x,x.record.topic+' '+x.record.model]))
 await board(deps.sharp,dir,'changes',oldNew)
 await board(deps.sharp,dir,'review-pairs',reviewRows.flatMap((p,i)=>[p.a,p.b].map(t=>[lookup.get(t),(i+1)+' '+p.grade+' '+t])))
 await board(deps.sharp,dir,'nearest',nearest.flatMap(r=>['image','mesh','shape'].flatMap(k=>[[lookup.get(r.topic),r.topic+' '+k],[lookup.get(r[k]),r[k]+' '+k]])))
 const csv=['a,b,cover_different_pct,triangle_jaccard_pct,centered_pct,mirrored_pct,risk,scope',...reviewRows.map(p=>hints(p).join(','))]
 fs.writeFileSync(path.join(dir,'risks.csv'),csv.join('\n')+'\n',{flag:'wx'})
 put(dir,'report.json',report)
 if(state==='awaiting-manual-review')put(dir,'review-template.json',reviewTemplate(report,sha(fs.readFileSync(path.join(dir,'report.json')))))
 console.log(state,summary)
 if(state==='blocked'){console.error(problems);process.exitCode=2}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e);process.exitCode=1})
