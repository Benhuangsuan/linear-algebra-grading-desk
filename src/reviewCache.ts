import type {Target} from './reviewPlan';
import {useEffect} from 'react';
import type {PDFDocumentLoadingTask,RenderTask} from 'pdfjs-dist';
import {questionKey,type StoredFile,type Submission} from '../shared/domain';
import {contentUrl} from './api';
import {important} from './reviewActions';
import {readingLocation} from './reviewLocation';
import {referencePages} from './referencePages';

type DocumentEntry={task:PDFDocumentLoadingTask; active:number};
type PageEntry={bytes:number;pending:boolean;result:Promise<HTMLCanvasElement>;cancel:()=>void};
// A background request must never evict either visible pane, even mid-render.
const displayed=new Map<string,number>();
export function retainReviewPage(id:string,page:number){
  const key=id+':'+page;
  displayed.set(key,(displayed.get(key)??0)+1);
  return ()=>{
    const left=(displayed.get(key)??1)-1;
    if(left)displayed.set(key,left);else displayed.delete(key);
  };
}
const docs=new Map<string,DocumentEntry>();
const pages=new Map<string,PageEntry>();

function trimDocuments(){
  for(const [id,d] of docs){
    if(docs.size<=5)break;
    if(!d.active&&![...displayed.keys()].some(key=>key.startsWith(id+':'))){docs.delete(id);void d.task.destroy().catch(()=>{})}
  }
}

const budget=256*1024*1024;
const keyOf=(t:Target)=>t.id+':'+t.page;
let priorities:string[]=[];
function makeRoom(key:string,bytes:number,background:boolean){
  let total=bytes;
  for(const entry of pages.values())total+=entry.bytes;
  const rank=(k:string)=>priorities.includes(k)?priorities.indexOf(k):Infinity;
  const victims=[...pages.keys()].filter(k=>k!==key&&!displayed.has(k)&&!pages.get(k)!.pending&&
    (!background||rank(k)>rank(key))).sort((a,b)=>rank(b)-rank(a));
  while(total>budget||pages.size>12){
    const victim=victims.shift();
    if(!victim)return !background;
    total-=pages.get(victim)!.bytes;
    pages.delete(victim);
  }
  return true;
}

// Shared by foreground views and speculative loads. Keep only recent documents
// and full-resolution pages, never a canvas for every page of every submission.
export function getReviewPage(id:string,page:number,background=false){
  const key=id+':'+page;
  const hit=pages.get(key);
  if(hit){pages.delete(key);pages.set(key,hit);return hit.result}
  let cancelled=false,job:RenderTask|undefined;
  async function render(){
    const [pdf,worker]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    if(cancelled)throw Error('cancelled');
    pdf.GlobalWorkerOptions.workerSrc=worker.default;
    let d=docs.get(id);
    if(!d){
      const task=pdf.getDocument({url:contentUrl(id),cMapUrl:'/pdf-resources/cmaps/',cMapPacked:true,
        standardFontDataUrl:'/pdf-resources/standard_fonts/',wasmUrl:'/pdf-resources/wasm/'});
      d={task,active:0};
    }
    docs.delete(id);docs.set(id,d);d.active++;trimDocuments();
    try{
      const doc=await d.task.promise;
      if(cancelled)throw Error('cancelled');
      const sheet=await doc.getPage(page);
      if(cancelled)throw Error('cancelled');
      const {width,height}=sheet.getViewport({scale:1});
      const scale=Math.min(2400/width,12000/height,Math.sqrt(8500000/(width*height)));
      const viewport=sheet.getViewport({scale});
      const bytes=Math.ceil(viewport.width)*Math.ceil(viewport.height)*4;
      const speculative=!displayed.has(key);
      if((speculative&&(!priorities.includes(key)||document.hidden))||!makeRoom(key,bytes,speculative)){
        cancelled=true;sheet.cleanup();throw Error('deferred');
      }
      entry.bytes=bytes;
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      job=sheet.render({canvas,viewport});
      if(background)job.onContinue=(resume:()=>void)=>{
        const proceed=()=>{
          if(cancelled)return;
          if(displayed.has(key)){resume();return}
          if(document.hidden||!priorities.includes(key)){
            cancelled=true;job?.cancel();return;
          }
          if(hasForegroundWork()){window.setTimeout(proceed,32);return}
          resume();
        };
        if(displayed.has(key))resume();else window.setTimeout(proceed,8);
      };
      await job.promise;
      sheet.cleanup();
      return canvas;
    }catch(e){
      if(!cancelled&&d.active===1&&docs.get(id)===d){
        docs.delete(id);
        void d.task.destroy().catch(()=>{});
      }
      throw e;
    }finally{d.active--;trimDocuments()}
  }
  const entry:PageEntry={bytes:0,pending:true,result:render(),cancel(){cancelled=true;job?.cancel()}};
  pages.set(key,entry);
  entry.result.then(()=>{entry.pending=false;makeRoom('',0,false)},()=>{if(pages.get(key)===entry)pages.delete(key)});
  return entry.result;
}

export function clearReviewCache(){
  for(const p of pages.values())p.cancel();
  pages.clear();
  for(const d of docs.values())void d.task.destroy().catch(()=>{});
  docs.clear();
}

export function reviewTargets(s:Submission|undefined,files:StoredFile[],item?:string){
  if(!s?.grade)return [];
  const rows=s.review??s.grade.rows;
  const row=rows.find(r=>r.key===item)??rows.find(important)??rows[0];
  const questions=s.grade.config.questions;
  const q=row&&questions.find(q=>questionKey(q)===row.key);
  const file=files.find(f=>f.id===s.fileId);
  if(!q||!file)return [];
  const start=readingLocation(questions,rows,row,file.pages??1);
  const ref=referencePages(q,files).linked[0];
  return [{id:file.id,page:start.page},...(ref?[{id:ref.file.id,page:ref.page}]:[])];
}

// In question mode the same key may land on a different page in each paper.
export function reviewPair(first:Submission|undefined,second:Submission|undefined,files:StoredFile[],item?:string){
  const current=reviewTargets(first,files,item);
  const next=reviewTargets(second,files,item)[0];
  return next?[...current,next]:current;
}

// One speculative job across the list, reader and reference pane. Foreground
// requests bypass the queue, including promotion of the same in-flight job.
const plans=new Map<symbol,{targets:Target[];reference:boolean}>();
export function setGradingActive(active:boolean){throttled=active;rebuild()}
let todo:Target[]=[],working=false,timer=0,idle=0,throttled=false;
function hasForegroundWork(){
  return [...displayed.keys()].some(key=>pages.get(key)?.pending);
}
function schedule(delay:number){
  clearTimeout(timer);
  if(idle){window.cancelIdleCallback(idle);idle=0}
  if(!working&&!document.hidden&&todo.length)timer=window.setTimeout(()=>{
    if(typeof window.requestIdleCallback==='function'){
      idle=window.requestIdleCallback(()=>{idle=0;void pump()},{timeout:800});
    }else void pump();
  },delay);
}
async function pump(){
  if(working||document.hidden)return;
  if(hasForegroundWork()){schedule(100);return}
  while(todo.length){
    const target=todo.shift()!;
    if(pages.has(keyOf(target)))continue;
    working=true;
    try{await getReviewPage(target.id,target.page,true)}catch{/* retry on demand */}
    finally{working=false;schedule(throttled?420:85)}
    break;
  }
}
function rebuild(){
  const list=[...plans.values()].sort((a,b)=>Number(b.reference)-Number(a.reference));

  const unique=new Map<string,Target>();
  for(const {targets} of list)for(const t of targets)unique.set(keyOf(t),t);
  todo=[...unique.values()].slice(0,throttled?6:12);
  priorities=todo.map(keyOf);
  schedule(throttled?380:180);
}
export function useReviewWarmup(targets:Target[],reference=false){
  const signature=JSON.stringify(targets);
  useEffect(()=>{
    if(!targets.length)return;
    const token=Symbol();
    plans.set(token,{targets,reference});
    rebuild();
    document.addEventListener('visibilitychange',rebuild);
    return ()=>{
      plans.delete(token);
      if(!plans.size)document.removeEventListener('visibilitychange',rebuild);
      rebuild();
    };
  },[signature,reference]);
}
