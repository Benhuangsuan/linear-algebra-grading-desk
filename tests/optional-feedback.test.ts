import {uxHarness} from './grading-ux-fixtures.js';
import {rowsForConfirmation,type Assignment} from '../shared/domain.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {skippedOptional,blankQuestion,configSchema,questionKey,summarize,type Grade} from '../shared/domain.js';
import {courseConfig} from '../shared/course.js';
import {optionalDraft,optionalKey,optionalPlan,optionalQuestion} from '../shared/optional.js';
import {reconcileQuestions} from '../shared/questions.js';
import {localGradingConfig,unitConfig} from '../shared/units.js';
import {studentFeedback} from '../shared/student-feedback.js';
import {validateVision} from '../server/ai/validate.js';
import {messagesFor} from '../server/ai/prompt.js';
import {referenceMessages} from '../server/ai/reference.js';

const questions=courseConfig([['6.3','1'],['6.3','2'],['6.4','12'],['6.4','18'],['6.4','20'],['6.4','24']].map(([section,number])=>({...blankQuestion(),section,number,prompt:'求矩阵的秩。'}))).questions;
const text='6.3 小节全部选做，6.4 小节第 12、18、24 题选做。';
test('选做范围按整节、题号和区间匹配，保留已有人工内容及未选中的规则',()=>{
  const {chosen,pending}=optionalPlan(questions,text);
  assert.deepEqual(pending,[]);
  assert.deepEqual([...chosen],questions.filter(q=>q.number!=='20').map(optionalKey));
  assert.equal(optionalPlan(questions,'第6.4小节内的第12至18题设为选做题').chosen.size,2);
  assert.equal(optionalPlan(questions,'6.3小节的作业是选做的，若学生没做也不扣分').chosen.size,2);
  assert.equal(optionalPlan(questions,'6.3、6.4 全部选做').chosen.size,6);
  assert.equal(optionalPlan(questions,'6.3全部选做，6.3第2题必做').chosen.size,0);
  chosen.delete(optionalKey(questions[2]));
  const existing={...questions[0],answer:'保留'};
  const next=reconcileQuestions({...courseConfig(),questions:[existing]},courseConfig(questions),chosen);
  assert.equal(next.questions[0].answer,'保留');
  assert.deepEqual(next.questions.filter(q=>q.optionalFeedback).map(q=>q.number),['1','2','18','24']);
  assert.equal(next.questions[2].errorPenalty,.1);
  assert.equal(next.questions[0].type,'graded');
  assert.equal(existing.type,'completion_only');
});
test('歧义、过期引用、同号题组与无关文字不能改动规则',()=>{
  const grouped=['讲义题','附加题'].map(group=>({...questions[0],group,optionalEvidence:'6.3全部选做'}));
  for(const note of ['6.3第1题选做','6.3部分题选做','6.3不是选做题','第1题选做','6.4全部选做']){
    const result=optionalPlan(grouped,note);assert.equal(result.chosen.size,0);assert.ok(result.pending.length);
  }
  assert.equal(optionalPlan(grouped,'6.3讲义题第1题选做').chosen.size,1);
  assert.equal(optionalPlan(grouped,'注意书写').chosen.size,0);
  const cited='6.3这整节都可让同学自由选择';
  assert.equal(optionalPlan(questions.map(q=>({...q,optionalEvidence:cited})),cited).chosen.size,2);
});
test('独立小问覆盖非零扣分，服务端拒绝矛盾规则',()=>{
  const q=optionalQuestion({...questions[0],kind:'true_false',children:[{id:'a',label:'a',errorPenalty:.8,missingPenalty:.9}]});
  const config=unitConfig({...courseConfig([q]),confirmed:true});
  assert.equal(config.questions[0].errorPenalty,0);assert.equal(config.questions[0].missingPenalty,0);
  assert.throws(()=>configSchema.parse({...config,questions:[{...q,required:true}]}));
  assert.match(JSON.stringify(messagesFor(config,[],[],'student')),/optionalFeedback/);
  assert.ok(JSON.stringify(referenceMessages([],'',text)).includes(text));
});
test('未做跳过，正确不提示，错题转成零扣分备注；必做题正常扣分',()=>{
  const config=unitConfig({...courseConfig(questions.map((q,i)=>i===5?q:optionalQuestion(q))),confirmed:true});
  const facts=config.questions.map((q,i)=>({key:questionKey(q),type:q.type,recognition:i===0?'missing':i===1?'not_found':'found',
    verdict:i<2?'missing':i===2?'correct':i===3?'incorrect':'partial',reason:i<3?'忽略':'第 '+i+' 步符号应为负。',pages:i<2?[]:[1]}));
  const {rows}=validateVision(JSON.stringify({rows:facts}),config,1);
  assert.ok(rows.slice(0,3).every(r=>!r.needsReview&&!r.reason&&!r.teacherNote&&r.deduction===0));
  assert.ok(rows.slice(3,5).every(r=>r.verdict==='correct'&&!!r.teacherNote&&!r.reason&&r.deduction===0));
  assert.deepEqual(rows.slice(3,5).map(r=>r.optionalIssue),['incorrect','partial']);
  assert.equal(summarize(config,rows).score,9.9);
  const grade:Grade={config,rows,at:'',raw:null,version:1,model:'fixture',provider:'deepseek'};
  assert.equal(studentFeedback({grade}),'9.9分，扣分点如下：\n\n6.4 / 18（不扣分）\n第 3 步符号应为负。\n\n6.4 / 20（不扣分）\n第 4 步符号应为负。\n\n6.4 / 24（−0.1）\n第 5 步符号应为负。\n\n祝好！');
  Object.assign(facts[0],{recognition:'uncertain',verdict:'uncertain'});
  const first=validateVision(JSON.stringify({rows:facts}),config,1).rows[0];
  assert.ok(first.needsReview);assert.equal(first.deduction,null);
});

test('模拟 AI 批改经队列、成绩确认及重启仍保留选做纠错，不产生漏做提示',async()=>{
  const h=await uxHarness({fetcher:async(_url,init)=>{
    const request=JSON.parse(String(init?.body));
    const units=JSON.parse(request.messages[1].content[0].text.split('JSON：')[1]).units;
    assert.ok(units.every((unit:{optionalFeedback?:boolean})=>unit.optionalFeedback));
    assert.equal(units.length,3);assert.ok(!JSON.stringify(units).includes('6.6 / 11'));
    const rows=units.map((unit:{key:string},i:number)=>({key:unit.key,type:'graded',recognition:i?'found':'not_found',
      verdict:['missing','correct','incorrect'][i],pages:i?[1]:[],reason:i===2?'对角线元素应相乘。':''}));
    return Response.json({model:request.model,choices:[{message:{content:JSON.stringify({rows})},finish_reason:'stop'}],usage:{prompt_tokens:1000,completion_tokens:300}});
  }});
  try{
    const {title,scope,description,config,version}=h.assignment;
    const saved=await h.request<Assignment>('/assignments/'+h.assignment.id,{title,description,scope,version,
      config:{...config,questions:[...config.questions.map(optionalQuestion),optionalQuestion({...blankQuestion(),section:'6.6',number:'11'})]}},200,'PUT');
    const change={expectedVersion:saved.version};
    await h.queue(await h.check(undefined,change),change);
    await h.wait();
    const s=h.submissions()[0];
    assert.equal(s.status,'review',s.error);
    assert.ok(s.review?.every(r=>!r.needsReview&&r.deduction===0));
    await h.request('/submissions/'+s.id+'/review',{revision:s.revision,rows:rowsForConfirmation(s.review!),manualReport:'',reportBase:'',confirm:true},200,'PUT');
    await h.restart();
    const confirmed=h.submissions()[0];
    assert.equal(confirmed.status,'confirmed');
    assert.equal(studentFeedback(confirmed),'10分，但需要注意：\n\n补充章 / 3（不扣分）\n对角线元素应相乘。\n\n祝好！');
  }finally{await h.close();}
});

const section66=courseConfig(['3','11','14','20'].map(number=>({...blankQuestion(),section:'6.6',number,prompt:Number(number)%2?'':'求矩阵的秩。'})));
const originalNote='6.6小节的作业都是选做的（不论奇偶题）';

test('6.6 整节选做不论奇偶题：AI 草稿、复用结果、现有题目和批改快照均零扣分',()=>{
  const others=[{...section66.questions[0],section:'6.5'},{...section66.questions[2],section:'6.60'}];
  const existing={...section66,questions:[...section66.questions,...others]};
  assert.deepEqual(section66.questions.map(q=>q.type),['completion_only','completion_only','graded','graded']);
  for(const note of [originalNote,'6.6小节的作业都是选做的(不论奇偶题)','6.6节不分奇偶，全部选做。','第 6.6 节的题目，无论是奇数题还是偶数题，都是选做题','6.6节全是选做题（不管奇数题、偶数题）','6.6 节全部选做（不区分题号的奇偶性）']){
    for(const items of [existing.questions,existing.questions.map(q=>({...q,optionalEvidence:note}))]){
      const planned=optionalDraft({...existing,questions:items},note);
      assert.deepEqual(planned.warnings,[],note);
      assert.deepEqual(planned.config.questions.filter(q=>q.optionalFeedback).map(q=>q.number),['3','11','14','20']);
      const {chosen,pending}=optionalPlan(items,note);
      assert.deepEqual(pending,[]);
      const updated=reconcileQuestions(existing,{...existing,questions:items},chosen);
      const snapshot=unitConfig({...updated,confirmed:true});
      assert.deepEqual(snapshot.questions.filter(q=>q.section==='6.6').map(q=>q.number),['14','20']);
      assert.ok(snapshot.questions.slice(0,2).every(q=>q.optionalFeedback&&!q.required&&q.missingPenalty===0&&q.errorPenalty===0&&q.typeConfirmed));
      assert.equal(snapshot.questions.length,4);
      assert.ok(snapshot.questions.slice(2).every(q=>q.required&&!q.optionalFeedback));
    }
  }
  assert.ok(existing.questions.every(q=>q.required));
});

test('奇偶说明不扩大明确题号范围，括号内例外、单一奇偶限制和歧义仍然待核对',()=>{
  const selected=optionalPlan(section66.questions,'6.6 节第 3、14 题为选做题（不论奇偶题）');
  assert.deepEqual([...selected.chosen],[section66.questions[0],section66.questions[2]].map(optionalKey));
  for(const note of ['6.6节全部选做（第14题除外）','6.6节全部选做（仅奇数题）','6.6小节都是选做的（除了偶数题）','6.6节全部选做（不论奇偶题，20题必做）','6.6部分题选做（不论奇偶题）','6.6节不是选做题（不论奇偶题）']){
    const result=optionalPlan(section66.questions.map(q=>({...q,optionalEvidence:note})),note);
    assert.equal(result.chosen.size,0,note);
    assert.ok(result.pending.length,note);
  }
});

test('只跳过无实质内容的选做题，保留必做检查、奇数题题干、小问及带题干的图形题，补录后自动恢复',()=>{
  const bare=optionalQuestion({...section66.questions[0],notes:'材料仅列出了题号，无参考解。',
    sourceExcerpt:'奇数题：3、11',referenceSources:[{fileId:'pdf',page:1,graphic:false}]});
  const required=section66.questions[1];
  const items=[bare,required,optionalQuestion({...bare,number:'15',prompt:'证明向量组线性无关。'}),
    optionalQuestion({...bare,number:'16',prompt:'第16题'}),
    optionalQuestion({...bare,number:'17',children:[{id:'a',label:'a',prompt:'求矩阵的迹。'}]}),
    optionalQuestion({...bare,number:'19',prompt:'如图，求两直线的交点。',referenceSources:[{fileId:'pdf',page:2,graphic:true}]}),
    optionalQuestion({...bare,number:'21',answer:'行列式为 6。'}),
    optionalQuestion({...bare,number:'23',prompt:'仅列题号',referenceSources:[{fileId:'pdf',page:2,graphic:true}]})];
  const config={...courseConfig(),confirmed:true,questions:items};
  assert.deepEqual(items.filter(skippedOptional).map(q=>q.number),['3','16','23']);
  for(const project of [localGradingConfig,unitConfig]){
    const actual=project(config);
    assert.deepEqual(actual.questions.map(q=>q.number),['11','15','17','19','21']);
    assert.equal(actual.questions[0].missingPenalty,.2);
    assert.equal(actual.questions[0].type,'completion_only');
    assert.throws(()=>project({...config,questions:[bare]}),/暂无可批改/);
    const restored=project({...config,questions:[{...bare,prompt:'证明矩阵可逆。'}]});
    assert.equal(restored.questions.length,1);assert.equal(restored.questions[0].errorPenalty,0);
  }
  assert.equal(config.questions.length,8);
});

test('复用只有题号的材料时，以合并后保留的教师题干决定是否跳过',()=>{
  const q=section66.questions[0],existing={...courseConfig(),questions:[{...q,prompt:'教师补录题干'}]};
  const merged=reconcileQuestions(existing,section66,new Set(section66.questions.map(optionalKey)));
  assert.deepEqual(merged.questions.filter(skippedOptional).map(q=>q.number),['11']);
  assert.equal(merged.questions[0].prompt,'教师补录题干');
});
