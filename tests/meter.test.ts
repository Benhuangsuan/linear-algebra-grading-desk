import test from 'node:test';import assert from 'node:assert/strict';import {once} from 'node:events';
import {createApp} from '../server/app.js';import {testDirectory,syntheticPdf} from './fixtures.js';import {styledReference} from './reference-fixtures.js';
import {courseConfig,parseCourseMaterials} from '../shared/course.js';import {questionKey,type Assignment,type StoredFile,type State} from '../shared/domain.js';
import type {ReferenceTask} from '../shared/reference-task.js';import {referenceFacts,referenceBatchCandidate,checkReferenceCompleteness,personalInformation} from '../server/ai/reference-batch.js';
import {parseReferenceMaterials} from '../server/reference-parser.js';import type {AiCall} from '../shared/ai.js';

import {batchResponse} from './reference-batch-fixtures.js';
async function harness(long=false){
 const dir=testDirectory('reference-batch-');let count=0,mode='normal';let gate:Promise<void>|undefined;const bodies:any[]=[];
 const runtime=createApp(dir,{env:{AI_ALLOW_PAID:'true',DEEPSEEK_API_KEY:'fixture-only'},fetcher:async(_u,init)=>{count++;const body=JSON.parse(String(init?.body));bodies.push(body);if(gate)await gate;if(mode==='timeout')throw Error('Synthetic timeout');const context=JSON.parse(body.messages[1].content[0].text);const file=runtime.store.all<StoredFile>('files').find(f=>f.name.startsWith(context.sections[0]))!;const data=batchResponse(file,context.pages);return streamJSON(data)}});runtime.app.use(runtime.errorHandler);
 const server=runtime.app.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api';
 async function req<T>(path:string,body?:unknown,method=body?'POST':'GET',status=method==='POST'&&(['/courses','/assignments'].includes(path)||path.endsWith('/files'))?201:200):Promise<T>{const form=body instanceof FormData;const r=await fetch(base+path,{method,headers:body&&!form?{'content-type':'application/json'}:undefined,body:body?(form?body:JSON.stringify(body)):undefined});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data as T;}
 const c=await req<{id:string}>('/courses',{name:'Synthetic batch course'});const a=await req<Assignment>('/assignments',{courseId:c.id,title:'Synthetic reference batch',scope:'自由范围',description:'',config:courseConfig()});
 const files:StoredFile[]=[];for(const [name,bytes] of [['3.3 synthetic.pdf',await styledReference()],['4.1 synthetic.pdf',await syntheticPdf('习题4.1 参考答案\n注：奇数题仅检查完成，偶数题需批改。\n奇数题：\nSynthetic 习题4.1，题目1,3\n偶数题答案：\n2. Synthetic prompt\nSynthetic answer')]] as const){const form=new FormData();form.append('kind','reference');form.append('file',new Blob([new Uint8Array(bytes)]),name);files.push(await req<StoredFile>('/assignments/'+a.id+'/files',form));}
 if(long){const form=new FormData();form.append('kind','reference');form.append('file',new Blob([new Uint8Array(await syntheticPdf('习题4.2 参考答案\n2. Synthetic long prompt\n'+Array(140).fill('Synthetic continuation').join('\n')))]),'4.2 long.pdf');files.push(await req<StoredFile>('/assignments/'+a.id+'/files',form));}
 const path='/assignments/'+a.id+'/reference-ai',options={fileIds:files.map(f=>f.id),provider:'deepseek',scope:a.scope,expectedVersion:a.version,totalBudget:2};
 const wait=async()=>{for(let i=0;i<500;i++){const t=await req<ReferenceTask>(path+'/tasks/latest');if(t.status!=='running')return t;await new Promise(r=>setTimeout(r,10));}throw Error('Task not finished');};
 return {base,runtime,req,a,files,path,options,wait,bodies,dir,get count(){return count;},mode:(s:string)=>mode=s,gate:(p:Promise<void>)=>gate=p,close:async()=>{await new Promise<void>(r=>server.close(()=>r()));runtime.close();}};
}
import {blankQuestion} from '../shared/domain.js'
import {uxHarness} from './grading-ux-fixtures.js'
import {GradeMeter,objects,ReferenceMeter,inventory,parent} from '../server/ai/progress.js'
import {writeFileSync} from 'node:fs'
import {setTimeout as waitMs} from 'node:timers/promises'
function streamJSON(data:unknown){
 const value=JSON.stringify(data)
 return new Response(new ReadableStream({async start(controller){
  for(const delta of value.split(/(?<=\}),(?=\{)/).map((part,i)=>i?','+part:part)){
   controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:delta}}]})+'\n'))
   await waitMs(200)
  }
  controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:100}})+'\n'))
  controller.close()
 }}),{headers:{'content-type':'text/event-stream'}})
}
test('streamed row boundaries, nested objects and quoted braces',()=>{
 const values:unknown[]=[]
 const push=objects('rows',r=>values.push(r))
 const v={rows:[{text:'escaped " } {',children:[{key:1}]},{value:1}]}
 for(const char of JSON.stringify(v))push(char)
 assert.deepEqual(values,v.rows)
})
test('question identity and overlapping reference pages',()=>{
 const p={done:0,total:0} as import('../shared/progress.js').Progress
 const t=new ReferenceMeter(p),q={section:'1.1',number:'2'}
 t.add([parent(q),parent(q)],0);t.add([parent(q),parent({...q,group:'附加题'})],1)
 assert.equal(p.total,0);t.start();t.accept(parent(q),0);assert.equal(p.done,0);assert.equal(p.total,2)
 t.accept(parent(q),1);t.accept(parent(q),1);assert.equal(p.done,1)
 assert.throws(()=>inventory('{"processedPages":[1],"questions":[]}',[1,2]))
})
test('subparts and incomplete responses',()=>{
 const v={done:0,total:0,missing:0,unclear:0} as import('../shared/progress.js').Progress
 const config=courseConfig();config.questions=['a','b'].map(part=>({...blankQuestion(),section:'1',number:'1',part}))
 const g=new GradeMeter(v,config,1);assert.equal(v.total,1)
 g.record('other','missing');g.record(questionKey(config.questions[0]),'found');assert.equal(v.done,0)
 g.record(questionKey(config.questions[1]),'not_found');assert.equal(v.done,1);assert.equal(v.missing,1)
 g.record(questionKey(config.questions[1]),'uncertain');assert.equal(v.missing,0);assert.equal(v.unclear,1)
})
test('reference inventory, billed calls, real streamed question updates, clear on finish',async()=>{
 const h=await harness()
 const controller=new AbortController()
 try{
 const res=await fetch(h.base+"/assignments/"+h.a.id+"/question-progress/events",{signal:controller.signal})
 const live:number[]=[]
 const events=(async()=>{let text="";for await(const chunk of res.body! as any){text+=new TextDecoder().decode(chunk);let end;while((end=text.indexOf("\n\n"))>=0){const line=text.slice(0,end);text=text.slice(end+2);if(line.startsWith("data: ")){const p=JSON.parse(line.slice(6));if(p?.phase==="organize")live.push(p.done);if(!p&&live.length)return}}}})()
 const options={...h.options,countQuestions:true,fileIds:[h.files[1].id]}
 const quote=await h.req<any>(h.path+'/batch-preview',options)
 assert.equal(h.count,0);assert.equal(quote.requests,2);assert.equal(quote.countRequests,1)
 await h.req(h.path+'/tasks',{...options,consent:true,previewToken:quote.previewToken})
 const trace=[]
 for(let i=0;i<200;i++){
 const v=await h.req<any>('/assignments/'+h.a.id+'/question-progress')
 if(!v){if(trace.length)break;await waitMs(15);continue}
 trace.push(v);await waitMs(18)
 }
 const result=await h.wait()
 assert.equal(result.status,'completed',JSON.stringify(result.error))
 assert.equal(h.count,2)
 assert.ok(trace.some(v=>v.phase==='count'))
 assert.ok(trace.every(v=>v.total===(v.phase==='count'?0:3)))
 assert.ok(trace.some(v=>v.done===1&&v.total===3),JSON.stringify(trace.at(-1)))
 assert.equal(await h.req('/assignments/'+h.a.id+'/question-progress'),null)
 await Promise.race([events,waitMs(1000)])
 assert.deepEqual([...new Set(live)],[0,1,2,3])
 writeFileSync('reference-trace.json',JSON.stringify(trace))
 }finally{controller.abort();await h.close()}
})
test('student: missing answer returned, uncertain, then correct; final progress hidden',async()=>{
 const h=await uxHarness({fetcher:async(u,init)=>{
 const body=JSON.parse(String(init?.body))
 const units=JSON.parse(body.messages[1].content[0].text.split('JSON：')[1]).units
 return streamJSON({rows:units.map((q:any,i:number)=>({key:q.key,type:q.type,recognition:['not_found','uncertain','found'][i],verdict:['missing','uncertain','correct'][i],reason:'',pages:i?[1]:[],reviewReason:''})),zoomRequests:[]})
 }})
 try{
 const trace=[]
 const checked=await h.check()
 await h.queue(checked)
 for(let i=0;i<300;i++){
 const v=await h.request('/assignments/'+h.assignment.id+'/question-progress')
 if(v)trace.push(v)
 else if(trace.length)break
 await waitMs(15)
 }
 const result=await h.wait()
 assert.equal(result.items[0].state,'completed',result.items[0].error)
 assert.ok(trace.some(v=>v.total===3&&v.done===1&&v.missing===1))
 assert.ok(trace.some(v=>v.done===2&&v.unclear===1))
 assert.equal(h.submissions()[0].review![0].needsReview,true)
 assert.equal(h.submissions()[0].review![1].deduction,null)
 assert.equal(await h.request('/assignments/'+h.assignment.id+'/question-progress'),null)
 writeFileSync('student-trace.json',JSON.stringify(trace))
 }finally{await h.close()}
})


import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Meter} from '../src/QuestionProgress.js'
test('先清点两批共八题，不显示中间总数，遇到额外题号或重复题号时分母仍为八',()=>{
 const view:import('../shared/progress.js').Progress={kind:'reference',phase:'count',assignmentId:'a',id:'f',label:'参考答案',total:0,done:0,missing:0,unclear:0}
 const meter=new ReferenceMeter(view)
 const html=()=>renderToStaticMarkup(createElement(Meter,{value:view}))
 const keys=Array.from({length:8},(_,i)=>parent({section:'6.1',number:String(i+1)}))
 meter.add(keys.slice(0,4),0)
 assert.doesNotMatch(html(),/<progress|\/ 4/)
 meter.add(keys.slice(4),1)
 assert.doesNotMatch(html(),/<progress|\/ 8/)
 meter.start()
 assert.match(html(),/0 \/ 8 题/)
 for(let i=0;i<4;i++)meter.accept(keys[i],0)
 for(let i=0;i<4;i++)meter.accept('unknown'+i,0)
 assert.match(html(),/4 \/ 8 题/)
 for(const key of keys)meter.accept(key,1)
 assert.equal(view.total,8)
 assert.equal(view.done,8)
 assert.throws(()=>meter.add(['extra'],2))
 assert.match(html(),/8 \/ 8 题/)
})
test('重试时已完成题只算一次，跨页题等最后一批完成',()=>{
 const v={done:0,total:0} as import('../shared/progress.js').Progress
 const m=new ReferenceMeter(v)
 m.add(['1','2'],-1);m.add(['2','3'],0);m.start()
 for(const key of ['1','2'])m.accept(key,-1)
 assert.deepEqual([v.done,v.total],[1,3])
 for(const key of ['1','2','3'])m.accept(key,0)
 assert.deepEqual([v.done,v.total],[3,3])
})
