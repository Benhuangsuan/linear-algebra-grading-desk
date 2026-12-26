import {reviewedDraft} from '../src/reviewActions.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {createApp} from '../server/app.js';
import {blankQuestion,blankConfig,questionKey,reportFor,type Submission,type StoredFile,type Judgment} from '../shared/domain.js';
import {groupId,collectQuestions,latestPapers,passes,planEdit} from '../shared/by-question.js';
const q={...blankQuestion(),number:'7',errorPenalty:.1,missingPenalty:.2};
const key=questionKey(q),group=groupId(1,q);
function sample(id:string):Submission{
 const row:Judgment={key,recognition:'found',verdict:'incorrect',type:q.type,reason:'原始错误',deduction:.1,needsReview:false,reviewed:false,pages:[1]};
 return {id,assignmentId:'a',fileId:id,studentName:'演示',studentId:id,status:'review',manualReport:'',reportBase:'',error:'',revision:1,updatedAt:'',
 grade:{provider:'deepseek',model:'fixture',version:1,at:'',raw:null,rows:[row],config:{...blankConfig(),confirmed:true,questions:[q],policy:'linear-algebra-2'}},review:[{...row}]};
}
test('包含百分比边界、区分规则版本、按学号去重、排除无关来源',()=>{
 const papers=Array.from({length:20},(_,i)=>sample(String(i)));
 for(const s of papers.slice(1))s.grade!.rows[0].deduction=0;
 const other=sample('other');other.grade!.version=2;
 const manual=sample('m');manual.grade!.provider='manual';
 const mock=sample('mock');mock.grade!.provider='mock';
 const inputs=[sample('0'),...papers,manual,mock,other];
 const groups=collectQuestions(latestPapers(inputs,'ai'),'ai');
 assert.equal(groups.length,2);const g=groups.find(x=>x.id===group)!;
 assert.equal(g.count,1);assert.equal(g.total,20);assert.equal(g.people.length,1);
 assert.ok(passes(g,5)&&passes(g,0));assert.ok(passes({...g,count:2},10));
 assert.ok(!passes(g,10));assert.ok(!passes({...g,count:20,total:201},10));
 assert.ok(passes({...g,count:20},100));assert.ok(passes({...g,count:3},10));
 assert.equal(latestPapers(inputs,'final').length,0);
 papers[0].studentId='';papers[1].studentId='';
 assert.equal(latestPapers(papers,'ai').length,20);
});
test('确认后仅备注也可查阅，保留 AI 原因，撤销和待核对分开计数',()=>{
 const s=sample('1'),u=sample('2');
 s.status='confirmed';Object.assign(s.review![0],{verdict:'correct',deduction:0,teacherNote:'提示'});
 const ai=collectQuestions(latestPapers([s,u],'ai'),'ai')[0];
 assert.equal(ai.people.filter(p=>p.waived).length,1);
 assert.equal(ai.people.filter(p=>p.pending).length,1);
 assert.equal(ai.people[0].original.reason,'原始错误');
 const final=collectQuestions(latestPapers([s,u],'final'),'final')[0];
 assert.equal(final.count,0);assert.equal(final.total,1);assert.equal(final.people[0].noteOnly,true);
 assert.ok(passes(final,-1)&&!passes(final,0));
});
test('覆盖原因保留分数及证据，清除重复备注与待核对状态，不改 AI 原始结果',()=>{
 const s=sample('1'),r=s.review![0];
 Object.assign(r,{needsReview:true,reviewReason:'待核对',teacherNote:'请注意书写\n统一理由'});
 const edit={cancel:false,note:'',reason:' 统一理由 '};
 const p=planEdit(s,group,edit);
 assert.equal(p.from,p.to);assert.deepEqual(p.next.pages,[1]);assert.equal(p.next.deduction,.1);
 assert.equal(p.next.reason,'统一理由');assert.equal(p.next.teacherNote,'请注意书写');
 assert.equal(p.next.needsReview,false);assert.equal(p.next.reviewed,true);assert.equal(p.next.reviewReason,'');
 const saved={...s,review:p.updated};
 assert.equal(collectQuestions([saved],'ai')[0].people[0].pending,false);
 assert.equal(collectQuestions([saved],'ai')[0].count,1);
 assert.equal(planEdit(saved,group,edit).changed,false);
 assert.match(reportFor(saved),/统一理由/);assert.doesNotMatch(reportFor(saved),/原始错误|需复核/);
 assert.equal(s.grade!.rows[0].reason,'原始错误');assert.equal(r.reason,'原始错误');
 r.teacherNote='统一理由';assert.equal(planEdit(s,group,edit).next.teacherNote,undefined);
 r.teacherNote='说明统一理由的依据';assert.equal(planEdit(s,group,edit).next.teacherNote,r.teacherNote);
 assert.throws(()=>planEdit(s,group,{...edit,reason:'  '}));assert.throws(()=>planEdit(s,group,{...edit,cancel:true}));
 assert.throws(()=>planEdit(s,group,{...edit,reason:'长'.repeat(10001)}));
 r.deduction=0;assert.throws(()=>planEdit(s,group,edit));
 r.deduction=.1;r.recognition='uncertain';assert.throws(()=>planEdit(s,group,edit));
});
test('保留扣分追加备注也完成本题复核，取消仅检查完成题的漏做扣分，保留证据边界',()=>{
 const s=sample('1');const r=s.review![0];r.teacherNote='已有';
 const a=planEdit(s,group,{note:'补充',cancel:false});
 assert.equal(a.next.teacherNote,'已有\n补充');assert.equal(a.next.deduction,.1);assert.equal(a.next.reviewed,true);
 assert.equal(a.next.reason,'原始错误');
 assert.throws(()=>planEdit(s,group,{note:'过'.repeat(2000),cancel:false}));
 const question={...q,type:'completion_only' as const,errorPenalty:0};s.grade!.config.questions=[question];
 Object.assign(r,{recognition:'not_found',verdict:'missing',pages:[],deduction:.2,type:'completion_only'});
 const b=planEdit(s,groupId(1,question),{cancel:true,note:''});
 assert.equal(b.next.verdict,'completed');assert.deepEqual(b.next.pages,[]);assert.equal(b.next.deduction,0);assert.equal(r.deduction,.2);
});
test('批量修改和撤销原子执行，拒绝错题、重复、过期、已确认及归档记录，重启可撤销',async()=>{
 const root=resolve('codex工作区');mkdirSync(root,{recursive:true});
 const dir=mkdtempSync(resolve(root,'question-batch-'));
 let runtime=createApp(dir,{env:{}});
 let server=runtime.app.use(runtime.errorHandler).listen(0,'127.0.0.1');await once(server,'listening');
 const path=()=>`http://127.0.0.1:${(server.address() as {port:number}).port}/api/assignments/a/question-batch`;
 const post=async(body:unknown,undo=false)=>fetch(path()+(undo?'/undo':''),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const get=(id:string)=>runtime.store.get<Submission>('submissions',id)!;
 const targets=['1','2'].map(id=>({id,revision:1}));
 const batch={targets,group,cancel:true,note:'备注'};
 const stop=async()=>{if(!server.listening)return;server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));runtime.close()};
 try{
  const store=runtime.store;
  store.put('courses',{id:'c',name:'演示',createdAt:''});
  const a={id:'a',courseId:'c',config:blankConfig(),version:1,archived:false,createdAt:'',scope:'',description:'',title:'演示'};
  store.put('assignments',a);
  for(const id of ['1','2','3']){
   store.put('files',{id,assignmentId:'a',pages:2,name:'sample.pdf',kind:'student'} as StoredFile);
   const s=sample(id);if(id==='3')s.status='confirmed';store.put('submissions',s);
  }
  for(const t of [{id:'2',revision:2},{id:'1',revision:1},{id:'3',revision:1}]){
    assert.equal((await post({...batch,targets:[targets[0],t]})).status,409);
    assert.equal(get('1').revision,1);assert.equal(store.all('history').length,0);
  }
  assert.equal((await post({...batch,group:'wrong'})).status,409);
  const overwrite={targets,group,cancel:false,note:'',reason:'新的理由'};
  for(const invalid of [{reason:' '},{reason:'长'.repeat(10001)},{cancel:true},{note:'混合写入'}])
    assert.equal((await post({...overwrite,...invalid})).status,400);
  assert.equal((await post({...overwrite,targets:[targets[0],{id:'3',revision:1}]})).status,409);
  assert.equal(get('1').revision,1);assert.equal(store.all('history').length,0);
  store.put('assignments',{...a,archived:true});assert.equal((await post(batch)).status,409);store.put('assignments',a);
  const ok=await post(batch);assert.equal(ok.status,200);const undo=await ok.json() as {id:string};
  assert.equal(get('1').review![0].teacherNote,'备注');assert.equal(get('1').grade!.rows[0].deduction,.1);
  assert.equal(store.all('history').length,2);
  await stop();runtime=createApp(dir,{env:{}});server=runtime.app.use(runtime.errorHandler).listen(0,'127.0.0.1');await once(server,'listening');
  assert.equal((await post(undo,true)).status,200);assert.equal(get('1').revision,3);
  assert.deepEqual(get('1').review,sample('1').review);
  assert.equal((await post(undo,true)).status,409);
  const next=await (await post({...batch,targets:targets.map(t=>({...t,revision:3}))})).json();
  runtime.store.put('submissions',{...get('2'),status:'confirmed',revision:5});
  assert.equal((await post(next,true)).status,409);assert.equal(get('1').revision,4);
  assert.equal(get('1').review![0].deduction,0);assert.equal(get('2').status,'confirmed');
 }finally{await stop()}
});

function correction(id:string){
  const s=sample(id);
  s.grade!.config.questions[0]={...q,optionalFeedback:true,required:false,missingPenalty:0,errorPenalty:0};
  Object.assign(s.grade!.rows[0],{verdict:'correct',reason:'',deduction:0,teacherNote:'原纠错备注'});
  s.review=structuredClone(s.grade!.rows);return s;
}
test('选做题按原始纠错收集，兼容旧备注，未做不参与占比，手工备注不当作 AI 判断',()=>{
  const papers=Array.from({length:11},(_,i)=>correction(String(i)));
  for(const s of papers.slice(1))delete s.grade!.rows[0].teacherNote;
  Object.assign(papers[10].grade!.rows[0],{recognition:'not_found',verdict:'missing'});
  const g=collectQuestions(papers,'optional')[0];
  assert.equal(g.count,1);assert.equal(g.total,10);
  assert.ok(passes(g,10)&&!passes(g,15));
  assert.ok(g.people[0].pending&&!g.people[0].waived);
  assert.equal(collectQuestions(papers,'ai').length,0);
  papers[0].review![0].reviewed=true;delete papers[0].review![0].teacherNote;
  const updated=collectQuestions(papers,'optional')[0];
  assert.equal(updated.count,1);assert.equal(updated.people[0].pending,false);
  const regular=sample('regular');
  regular.grade!.rows[0].teacherNote='人工备注';regular.grade!.rows[0].deduction=0;
  assert.equal(collectQuestions([regular],'optional').length,0);
});
test('选做题批量保留、覆盖及移除均完成单题复核，不影响成绩和原始纠错',()=>{
  const s=correction('1');
  for(const action of ['keep','replace','clear'] as const){
    const plan=planEdit(s,group,{correction:action,note:action==='replace'?'新备注':'',cancel:false});
    assert.equal(plan.from,10);assert.equal(plan.to,10);assert.ok(plan.next.reviewed);
    assert.equal(plan.next.teacherNote,action==='keep'?'原纠错备注':action==='replace'?'新备注':undefined);
    assert.equal(s.grade!.rows[0].teacherNote,'原纠错备注');
  }
  const edit={cancel:false,note:'',correction:'keep' as const};
  assert.throws(()=>planEdit(sample('required'),group,edit));
  assert.throws(()=>planEdit(s,group,{...edit,cancel:true}));
  assert.throws(()=>planEdit(s,group,{...edit,correction:'replace'}));
  s.review![0].needsReview=true;assert.throws(()=>planEdit(s,group,edit));
  s.review![0].needsReview=false;s.status='confirmed';assert.throws(()=>planEdit(s,group,edit));
});

test('同屏修改扣分理由仅复核实际修改的题，保留分值、原建议与其他题状态',()=>{
  const s=sample('1'),base=s.review![0];
  const other={...base,key:'other'};
  const pending={...base,needsReview:true,reviewReason:'待核实'};
  const changed={...pending,reason:'计算第二步的符号有误'};
  const result=reviewedDraft([changed,other],[other,pending]);
  assert.deepEqual(result[0],{...changed,reviewed:true,needsReview:false,reviewReason:''});
  assert.equal(result[1],other);
  assert.equal(s.grade!.rows[0].reason,'原始错误');
  assert.equal(s.grade!.rows[0].reviewed,false);
  s.review=reviewedDraft([changed],[pending]);
  assert.equal(collectQuestions([s],'ai')[0].people[0].pending,false);
  assert.equal(s.status,'review');
});
test('同屏未实改、清空、撤回、未定判定、无扣分不自动复核，手动核对仍保留',()=>{
  const base=sample('2').review![0];
  for(const patch of [{},{pages:[2]},{reason:'  原始错误 '},{reason:' '},{reason:'改',deduction:0},
    {reason:'改',deduction:null},{reason:'改',recognition:'uncertain' as const},{reason:'改',verdict:'uncertain' as const}]){
    const row={...base,...patch};
    assert.equal(reviewedDraft([row],[base])[0].reviewed,false);
  }
  assert.equal(reviewedDraft([{...base,reviewed:true}],[base])[0].reviewed,true);
});
