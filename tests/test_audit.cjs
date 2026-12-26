const {test}=require('node:test'),assert=require('node:assert/strict')
const {checkSeries}=require('../skills/textbook-to-html/scripts/audit-series.cjs')
const lessons=[{topic:'6.1',scenes:12},{topic:'6.2',scenes:7}]
const sample=()=>lessons.flatMap(({topic,scenes})=>[1280,390].map(width=>({topic,width,visited:scenes,checks:30,roundtrips:3,issues:[],errors:[]})))
test('Covers each planned lesson at each width',()=>checkSeries(sample(),lessons))
test('Rejects empty, duplicate or truncated coverage',()=>{
 const rows=sample()
 for(const bad of [[],rows.slice(1),[rows[1],...rows.slice(1)],null])assert.throws(()=>checkSeries(bad,lessons))
})
test('Stops on a regression, absent reversal, error or skipped scene',()=>{
 for(const defect of [{issues:['notation']},{errors:['script']},{checks:0},{visited:11},{roundtrips:0},{checks:NaN}]){
  const rows=sample();Object.assign(rows[0],defect);assert.throws(()=>checkSeries(rows,lessons))
 }
})
