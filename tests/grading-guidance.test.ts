import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {uxHarness,shortPdf} from './grading-ux-fixtures.js';
import type {AiCall} from '../shared/ai.js';
import type {Assignment,History,State,StoredFile,Submission} from '../shared/domain.js';
import {SYSTEM} from '../server/ai/prompt.js';
import {batchHarness} from './grading-batch-fixtures.js';

const courseNote='接受严谨的等价证明';
const assignmentNote='本次特别核对行列式的非零条件';
const regradeNote='请重新核对第 2 题的推导';
const skip=()=>({skipQuickCheck:true,requestId:randomUUID()});
type Harness=Awaited<ReturnType<typeof uxHarness>>;
const guidance=(h:Harness)=>h.seen.at(-1).messages[1].content.find((c:{text?:string})=>c.text?.startsWith('本次批改说明 JSON：'))?.text;
async function configure(h:Harness){
  await h.request('/courses/'+h.assignment.courseId,{name:'合成课程',aiGradingInstructions:courseNote},200,'PATCH');
  return h.request<Assignment>('/assignments/'+h.assignment.id,{...h.assignment,aiGradingInstructions:assignmentNote},200,'PUT');
}

test('课程与作业说明按对象保存、留空兼容且可清空，旧客户端仍可改名',async()=>{
  const h=await uxHarness();
  try {
    const otherCourse=await h.request('/courses',{name:'独立课程',aiGradingInstructions:'其他课程'},201);
    const second=await h.request('/assignments',{...h.assignment,title:'同课第二份',copyFrom:h.assignment.id},201);
    const third=await h.request('/assignments',{...h.assignment,courseId:otherCourse.id,title:'其他课程作业'},201);
    const a=await configure(h);
    await h.request('/courses/'+a.courseId,{name:'课程改名'},200,'PATCH');
    await h.request('/assignments/'+a.id,{...h.assignment,title:'作业改名'},200,'PUT');
    await h.restart();
    let state=await h.request<State>('/state');
    assert.deepEqual(state.courses.map(c=>c.aiGradingInstructions),[courseNote,'其他课程']);
    assert.deepEqual(state.assignments.map(a=>a.aiGradingInstructions),[assignmentNote,undefined,undefined]);
    await h.request('/assignments/'+a.id,{...a,aiGradingInstructions:'  '},200,'PUT');
    await h.request('/courses/'+a.courseId,{name:'课程改名',aiGradingInstructions:''},200,'PATCH');
    await h.request('/assignments/'+second.id,undefined,200,'DELETE');
    await h.request('/courses/'+otherCourse.id,undefined,200,'DELETE');
    state=await h.request<State>('/state');
    assert.equal(state.assignments.find(a=>a.id===third.id),undefined);
    assert.equal(state.assignments[0].aiGradingInstructions,'');
    assert.equal(state.courses[0].aiGradingInstructions,'');
  } finally {await h.close();}
});

test('实际提示词按固定规则、课程、作业和本次重改排序，临时说明及历史隔离',async()=>{
  const h=await uxHarness();
  try {
    const [first]=h.submissions(),ids=[first.id],url='/submissions/'+first.id;
    await h.queue(await h.check(ids));await h.wait();
    assert.equal(h.seen[0].messages[0].content,SYSTEM);
    const before=h.submissions()[0];
    const edited=await h.request<Submission>(url+'/review',{revision:before.revision,rows:before.review!.map(r=>({...r,reviewed:true,needsReview:false})),manualReport:'合成人工报告',reportBase:'',confirm:true},200,'PUT');
    const a=await configure(h);
    assert.deepEqual(h.submissions()[0],edited);
    await h.request(h.path+'/queue',{...h.options,...skip(),ids,regrade:true,regradeNote},400);
    await h.request(url+'/reopen',{});
    const stale=await h.check(ids,{regrade:true,regradeNote});
    await h.request('/courses/'+a.courseId,{name:'合成课程',aiGradingInstructions:courseNote+'\n核对必要条件'},200,'PATCH');
    await assert.rejects(h.queue(stale,{regrade:true,regradeNote}),/材料或规则已变化/);
    const checked=await h.check(ids,{regrade:true,regradeNote});
    await assert.rejects(h.queue(checked,{regrade:true,regradeNote:'其他说明'}),/检查已失效/);
    await h.queue(checked,{regrade:true,regradeNote});await h.wait();
    const sent=h.seen.at(-1).messages;
    assert.match(sent[0].content,/平台固定规则及已确认的结构化扣分规则、课程级说明、作业级补充说明、本次重改说明/);
    assert.match(sent[0].content,/不得改变计分单元、扣分分值、判定标准或输出格式/);
    assert.deepEqual(JSON.parse(guidance(h).split('JSON：')[1]),{'课程级说明':courseNote+'\n核对必要条件','作业级补充说明':assignmentNote,'本次重改说明':regradeNote});
    assert.deepEqual(h.submissions()[0].grade!.rows.map(r=>r.deduction),before.grade!.rows.map(r=>r.deduction));
    const history=await h.request<History[]>(url+'/history');
    assert.equal(history.filter(x=>x.regradeNote===regradeNote).length,1);
    assert.ok(history.some(x=>x.snapshot.status==='confirmed'&&x.snapshot.manualReport==='合成人工报告'));
    await h.upload('student','SyntheticOther.pdf');
    await h.queue(await h.check([h.submissions()[1].id]));await h.wait();
    assert.ok(guidance(h).includes(assignmentNote)&&!guidance(h).includes(regradeNote));
    await h.request(h.path+'/queue',{...h.options,...skip(),ids,regrade:true,regradeNote:'  '});await h.wait();
    assert.ok(!guidance(h).includes(regradeNote));
    const second=h.submissions()[0];
    await h.request(url+'/review',{revision:second.revision,rows:second.review!.map(r=>({...r,reviewed:true,needsReview:false})),manualReport:'本次核对后确认',reportBase:'',confirm:true},200,'PUT');
    await h.restart();
    assert.equal(h.submissions()[0].status,'confirmed');
    assert.equal((await h.request<History[]>(url+'/history')).filter(x=>x.regradeNote===regradeNote).length,1);
    assert.equal(h.seen.length,4);
  } finally {await h.close();}
});

test('跳过授权、题目确认、隐私与付费门禁独立；预算不足时无模拟请求',async()=>{
  const h=await uxHarness();
  try {
    const ids=h.submissions().map(s=>s.id),url=h.path+'/queue';
    await h.request(url,{...h.options,ids},400);
    await h.request(url,{...h.options,ids,skipQuickCheck:true},400);
    await h.request(url,{...h.options,...skip(),ids,regradeNote},400);
    for(const flag of ['consent','deidentified','unitsConfirmed'])await h.request(url,{...h.options,...skip(),ids,[flag]:false},400);
    h.runtime.store.put('assignments',{...h.assignment,config:{...h.assignment.config,confirmed:false}});
    await h.request(url,{...h.options,...skip(),ids},400);
    h.runtime.store.put('assignments',h.assignment);
    const key=h.env.DEEPSEEK_API_KEY;h.env.DEEPSEEK_API_KEY='';
    await h.request(url,{...h.options,...skip(),ids},400);
    h.env.DEEPSEEK_API_KEY=key;h.env.AI_ALLOW_PAID='false';
    await h.request(url,{...h.options,...skip(),ids},400);
    h.env.AI_ALLOW_PAID='true';
    for(const budget of ['perSubmissionBudget','totalBudget']){
      await h.request(url,{...h.options,...skip(),ids,[budget]:.001});
      const batch=await h.wait();
      assert.equal(batch.items[0].failure?.code,'budget');
    }
    assert.equal(h.seen.length,0);
    assert.equal(h.runtime.store.all('ai_calls').length,0);
  } finally {await h.close();}
});

test('直接批改隔离损坏 PDF、按份保留结果，重放不扣费且只重试失败份',async()=>{
  const h=await uxHarness({fetcher:async(_url,init)=>{
    const calls=h.runtime.store.all<AiCall>('ai_calls');
    assert.ok(calls.some(c=>c.status==='reserved'&&c.reservedCny>0));
    const body=JSON.parse(String(init?.body));
    const units=JSON.parse(body.messages[1].content[0].text.split('JSON：')[1]).units;
    return Response.json({choices:[{message:{content:JSON.stringify({rows:units.map((q:{key:string;type:string})=>({key:q.key,type:q.type,recognition:'found',verdict:'correct',pages:[1]}))})},finish_reason:'stop'}],usage:{prompt_tokens:1200,completion_tokens:200}});
  }});
  try {
    await h.upload('student','SyntheticBroken.pdf');await h.upload('student','SyntheticLast.pdf');
    const [first,broken,last]=h.submissions(),file=h.runtime.store.get<StoredFile>('files',broken.fileId)!;
    const pdf=join(h.runtime.store.uploads,file.diskName);
    await writeFile(pdf,'corrupted test file');
    const payload={...h.options,...skip(),ids:[first.id,broken.id,last.id]};
    const submitted=await Promise.allSettled([h.request(h.path+'/queue',payload),h.request(h.path+'/queue',payload)]);
    assert.equal(submitted.filter(r=>r.status==='fulfilled').length,1);
    const result=await h.wait();
    assert.deepEqual(result.items.map(i=>i.state),['completed','failed','completed']);
    assert.match(result.items[1].error,/PDF/);
    assert.equal(h.submissions()[1].grade,null);
    assert.equal(h.submissions()[1].status,'failed');
    assert.equal(h.seen.length,2);
    await h.request(h.path+'/queue',payload,400);
    assert.equal(h.seen.length,2);
    const preserved=h.submissions().filter(s=>s.id!==broken.id);
    await writeFile(pdf,await shortPdf());
    await h.queue(await h.check([broken.id],{regrade:true}),{regrade:true});await h.wait();
    assert.equal(h.seen.length,3);
    assert.equal(h.submissions()[1].status,'review');
    assert.deepEqual(h.submissions().filter(s=>s.id!==broken.id),preserved);
  } finally {await h.close();}
});

test('分批识别保持完整转录，汇总评分收到三层说明并保留跨页证据',async()=>{
  const h=await batchHarness();
  try {
    await h.request('/courses/'+h.assignment.courseId,{name:'合成课程',aiGradingInstructions:courseNote},200,'PATCH');
    await h.request('/assignments/'+h.assignment.id,{...h.assignment,aiGradingInstructions:assignmentNote},200,'PUT');
    await h.request('/assignments/'+h.assignment.id+'/ai/queue',{...h.batchOptions,...skip(),regrade:true,regradeNote});
    await h.wait();
    const extraction=h.seen.filter(r=>r.stage==='extract'),grading=h.seen.filter(r=>r.stage==='grade');
    assert.ok(extraction.length>1&&grading.length>0);
    assert.ok(extraction.every(r=>!JSON.stringify(r.body).includes(regradeNote)));
    for(const {body} of grading){
      const prompt=JSON.stringify(body.messages);
      for(const note of [courseNote,assignmentNote,regradeNote])assert.ok(prompt.includes(note));
    }
    assert.deepEqual(h.submission().grade?.rows[0].pages,[1,6]);
  } finally {await h.close();}
});
