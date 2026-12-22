import test from 'node:test';
import assert from 'node:assert/strict';
import {blankQuestion,questionKey,type Judgment,type Question} from '../shared/domain.js';
import {readingLocation} from '../src/reviewLocation.js';

function fixture(){
  const questions=Array.from({length:7},(_,i)=>({...blankQuestion(),section:'5.3',number:String(i+1)}));
  const rows=questions.map((q,i)=>({key:questionKey(q),pages:[i+1],recognition:'found' as Judgment['recognition']}));
  const row=rows[3];row.recognition='not_found';row.pages=[];
  function set(i:number,pages:number[],changes:Partial<Question>={},recognition:Judgment['recognition']='found'){
    Object.assign(questions[i],changes);
    Object.assign(rows[i],{key:questionKey(questions[i]),pages,recognition});
  }
  return {questions,rows,row,set,locate:()=>readingLocation(questions,rows.slice().reverse(),row,12)};
}
test('未做及未检索到按配置顺序寻找同节同类型，跳过未定位、异节异类题',()=>{
  const f=fixture();
  f.set(2,[2],{type:'completion_only'});f.set(1,[1],{section:'5.2'});f.set(0,[6]);
  f.set(4,[],{},'missing');f.set(5,[4],{},'uncertain');f.set(6,[8]);
  for(const state of ['missing','not_found'] as const){
    f.row.recognition=state;
    const snapshot=structuredClone(f.rows);
    assert.deepEqual(f.locate(),{kind:'nearby',before:6,after:8,page:7});
    assert.deepEqual(f.rows,snapshot);
  }
});
test('多页采用前题末页和后题首页，忽略越界页，奇数跨度优先较早一页',()=>{
  const f=fixture();f.set(2,[6,5,13]);f.set(4,[10,9,0]);
  assert.deepEqual(f.locate(),{kind:'nearby',before:6,after:9,page:7});
});
test('同页、相邻页、乱序均从前题页开始',()=>{
  const f=fixture();f.set(2,[7]);
  for(const after of [7,8,3]){
    f.set(4,[after]);assert.deepEqual(f.locate(),{kind:'nearby',before:7,after,page:7});
  }
});
test('仅检查完成不借用正确性题，单侧可用就从该侧开始，否则回到第一页',()=>{
  const f=fixture();f.questions[3].type='completion_only';
  assert.deepEqual(f.locate(),{kind:'default',page:1});
  f.set(6,[9,10],{type:'completion_only'});assert.equal(f.locate().page,9);
  f.set(6,[],{type:'completion_only'});f.set(0,[3,4],{type:'completion_only'});assert.equal(f.locate().page,4);
});
test('实际证据优先，未标页的正常题和不清晰题不自动推测',()=>{
  const f=fixture();f.row.pages=[11];assert.deepEqual(f.locate(),{kind:'evidence',page:11});
  f.row.pages=[];for(const state of ['found','uncertain'] as const){f.row.recognition=state;assert.deepEqual(f.locate(),{kind:'default',page:1})}
});
