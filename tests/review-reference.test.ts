import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePages,referenceTop} from '../src/referencePages.ts';
import {blankQuestion,type StoredFile} from '../shared/domain.ts';

const pdf={id:'ref',kind:'reference',mime:'application/pdf',pages:3} as StoredFile;
const link=(fileId:string,page:number)=>({fileId,page,graphic:false});
test('原图仅列出可读的参考 PDF，去重并保持来源顺序，合并小问参考页',()=>{
  const files=[pdf,{...pdf,id:'student',kind:'student' as const},{...pdf,id:'word',mime:'application/msword'}];
  const question={...blankQuestion(),referenceSources:[link('student',1),link('word',1),link('ref',3),
    link('ref',3),link('removed',2),link('ref',4),link('ref',0)],
    children:[{referenceSources:[link('ref',1)]}]} as ReturnType<typeof blankQuestion>;
  const {pdfs,linked}=referencePages(question,files);
  assert.deepEqual(pdfs,[pdf]);assert.deepEqual(linked.map(s=>s.page),[3,1]);
  assert.deepEqual(referencePages(blankQuestion(),files).linked,[]);
});
test('有唯一题号时滚动到题干附近，题号缺失或重复时保留整页起点',()=>{
  const heading={text:'8. 求矩阵',x:0.12,y:0.56,width:0.2,height:0.04,color:'black' as const};
  const spans=[heading,{...heading,color:'red' as const}];
  const file:StoredFile={...pdf,referenceLayout:{version:1,warnings:[],pages:[{page:1,width:800,height:900,spans,graphics:[]}]}};
  assert.ok(Math.abs(referenceTop(file,1,'8')-0.515)<1e-8);
  assert.equal(referenceTop(file,2,'8'),0);
  spans.push({...heading,y:0.85});assert.equal(referenceTop(file,1,'8'),0);
});
