import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blankConfig,blankQuestion,questionKey,type Grade,type Judgment} from '../shared/domain.js';
import {studentFeedback} from '../shared/student-feedback.js';

const questions=[['6.2','24','a'],['6.2','44',''],['6.4','18','a']].map(([section,number,part])=>({...blankQuestion(),section,number,part}));
const rows:Judgment[]=questions.map(q=>({key:questionKey(q),type:'graded',recognition:'found',verdict:'correct',deduction:0,reason:'',reviewed:true,needsReview:false,pages:[1]}));
const grade:Grade={provider:'deepseek',model:'fixture',version:1,at:'',raw:null,rows,config:{...blankConfig(),questions}};

test('对学生只复制复核后的扣分理由和不扣分备注，保留题序、减号、空行和纯文本题号',()=>{
  const review=structuredClone(rows);
  Object.assign(review[0],{deduction:.1,reason:'正交集可以包含零向量。',reviewReason:'内部核查'});
  Object.assign(review[1],{reason:'已经撤销',teacherNote:'UU^T 第3行第1列应为 -0.2。'});
  Object.assign(review[2],{deduction:.1,reason:'不能构成 W 的基。'});
  assert.equal(studentFeedback({grade,review}),
    '9.8分，扣分点如下：\n\n6.2 / 24 / a（−0.1）\n正交集可以包含零向量。\n\n6.2 / 44（不扣分）\nUU^T 第3行第1列应为 -0.2。\n\n6.4 / 18 / a（−0.1）\n不能构成 W 的基。\n\n祝好！');
});
test('满分有备注保留数学符号，无备注仅一句祝福',()=>{
  const note='命题错误：对任意数 c，正确关系是 ||cv|| = |c|·||v||；你在理由当中也说明了修改过的命题，只是判断错误，不扣分。';
  const item={...rows[0],key:'6.1 / 20 / b',teacherNote:note};
  assert.equal(studentFeedback({grade,review:[item]}),'10分，但需要注意：\n\n6.1 / 20 / b（不扣分）\n'+note+'\n\n祝好！');
  assert.equal(studentFeedback({grade,review:null}),'10分，祝好！');
  assert.equal(studentFeedback({grade,review:[{...item,teacherNote:'  '}]}),'10分，祝好！');
  assert.equal(studentFeedback({grade:{...grade,config:{...grade.config,total:20}},review:null}),'20分，祝好！');
});
test('同题有扣分和备注时保留两段，相同内容只保留一份',()=>{
  const item={...rows[0],deduction:.1,reason:'理由',teacherNote:'备注'};
  assert.equal(studentFeedback({grade,review:[item]}),'9.9分，扣分点如下：\n\n6.2 / 24 / a（−0.1）\n理由\n备注\n\n祝好！');
  assert.equal(studentFeedback({grade,review:[{...item,teacherNote:'理由'}]})?.match(/理由/g)?.length,1);
});
test('旧规则整题未做只扣一次，未确定分数或缺少扣分理由不输出反馈',()=>{
  const qs=['a','b'].map(part=>({...questions[0],part}));
  const missing=qs.map(q=>({...rows[0],key:questionKey(q),recognition:'missing' as const,deduction:.2,reason:'漏做'}));
  assert.equal(studentFeedback({grade:{...grade,config:{...grade.config,questions:qs,policy:'linear-algebra-1.1'}},review:missing}),
    '9.8分，扣分点如下：\n\n6.2 / 24（−0.2）\n整题未做。\n\n祝好！');
  for(const row of [{...rows[0],deduction:null},{...rows[0],deduction:.1},{...rows[0],recognition:'uncertain' as const}])
    assert.equal(studentFeedback({grade,review:[row]}),null);
  assert.equal(studentFeedback({grade:null,review:null}),null);
});
