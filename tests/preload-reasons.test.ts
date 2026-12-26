import test from 'node:test';
import assert from 'node:assert/strict';
import {readerPlan,adjacent,targetsFor} from '../src/reviewPlan.js';
import {sameReasons} from '../src/ReasonField.js';
import {blankQuestion,questionKey,type Submission,type StoredFile,type Judgment} from '../shared/domain.js';

const q={...blankQuestion(),section:'5.1',number:'6',part:'b'};
const key=questionKey(q);
const row={key,reason:'符号有误',pages:[5,6,7],recognition:'found',deduction:.1} as Judgment;
const file={id:'a',pages:12} as StoredFile;
function paper(id:string,reason:string,version=1){
  return {id,studentId:id,assignmentId:'hw',fileId:id,status:'review',grade:{version,config:{questions:[q]},rows:[{...row,reason}]}} as Submission;
}
test('同题理由按作业、学号、规则版本、小问和当前扣分过滤，去重且优先已核对',()=>{
  const student=paper('a','原文');
  const wrongPart=paper('g','另一问');wrongPart.grade!.config.questions=[{...q,part:'c'}];
  const waived=paper('h','已撤销');waived.review=[{...row,deduction:0}];
  const first=paper('j','旧建议');first.review=[{...row,reason:'修订',reviewed:true}];
  const choices=sameReasons(student,q,[student,{...paper('aa','同人'),studentId:'a'},paper('b','旧版',2),
    {...paper('c','其他作业'),assignmentId:'hw2'},paper('d','重复'),paper('e','重复 '),wrongPart,waived,first]);
  assert.deepEqual(choices.map(c=>[c.text,c.count]),[['修订',1],['重复',2]]);
});
test('按题准备同题多页和三名后续学生，按不同文件定位，跳过无效页',()=>{
  const current=paper('a','x');
  assert.deepEqual(targetsFor(current,[file],key).map(t=>t.page),[5,6,7]);
  assert.deepEqual(targetsFor(current,[file],'其他小问'),[]);
  const following=['b','c','d'].map(id=>adjacent(id,8,12,[0,1]));
  const plan=readerPlan({byQuestion:true,following},file,5,1,row,[{id:'ref',page:2}]);
  assert.deepEqual(plan.map(t=>t.id+t.page),['a5','a6','a7','ref2','b8','b9','c8','d8','a6','a4','c9','d9']);
});
test('个人阅读优先随翻页方向，兼顾下一题和前后页，不越界',()=>{
  const plan={byQuestion:false,following:[],nextQuestion:{id:'a',page:10}};
  const pages=(n:number,d:number)=>readerPlan(plan,file,n,d,{...row,pages:[]},[]).map(t=>t.page);
  assert.deepEqual(pages(5,1),[5,6,10,7,4,8,3,9]);
  assert.deepEqual(pages(3,-1),[3,2,10,1,4,5]);
});
