import {useEffect,useState} from 'react'
import type {Progress} from '../shared/progress'
import {api} from './api'
export function Meter({value:p}:{value:Progress}){
 const count=p.phase==='count',reading=p.phase==='read'
 if(count||!p.total)return <div className="question-meter" role="status">{count?'正在清点题号':reading?'正在读取学生作业':'正在核对题号'} · {p.label}</div>
 const complete=p.total>0&&p.done>=p.total
 const caption=reading?'正在读取学生作业':p.phase==='zoom'?'正在放大核对原稿':complete||p.phase==='check'?'正在核对结果':p.kind==='student'?'正在批改':'正在整理'
 const note=[p.missing?'疑似漏做 '+p.missing+' 题':'',p.unclear?'作答不清 '+p.unclear+' 题':'',p.unmatched?'有题号与清点结果不一致，整理完成后请核对题目清单。':''].filter(Boolean).join('　')
 return <section className="question-meter" aria-label={p.kind==='student'?'批改进度':'整理进度'}>
   <div><span>{caption} · {p.label}</span><b aria-live="polite">{p.done+' / '+p.total+' 题'}</b></div>
   <progress aria-label={caption} value={p.done||undefined} max={p.total}/>
   {note&&<p>{note}</p>}
 </section>
}
export function StudentProgress({value:p}:{value:Progress}){
 const status=p.phase==='zoom'?'放大核对':p.phase==='check'||p.total>0&&p.done===p.total?'核对结果':p.phase==='read'?'读取中':!p.done?'分析中':'批改中'
 const label=[status,p.total?p.done+' / '+p.total+' 题':'',p.missing?'疑似漏做 '+p.missing+' 题':'',p.unclear?'作答不清 '+p.unclear+' 题':''].filter(Boolean).join('，')
 return <span className="student-progress" title={label}>
   <progress aria-label={label} max={p.total||1} value={p.done||undefined}/>
   <span>{p.done&&p.done<p.total?p.done+'/'+p.total:status}</span>
 </span>
}

export function useQuestionProgress(assignmentId:string,active:boolean){
 const [p,set]=useState<Progress|null>(null)
 useEffect(()=>{
  set(null)
  if(!active)return
  let stopped=false,timer=0,source:EventSource|undefined
  const path='/assignments/'+assignmentId+'/question-progress'
  async function poll(){
   try{const next=await api<Progress|null>(path);if(!stopped)set(next)}
   catch{if(!stopped)set(null)}
   finally{if(!stopped)timer=window.setTimeout(poll,300)}
  }
  if(typeof EventSource==='undefined')void poll()
  else{
   source=new EventSource('/api'+path+'/events')
   source.onmessage=e=>{if(!stopped)set(JSON.parse(e.data))}
   source.onerror=()=>{source?.close();if(!stopped)void poll()}
  }
  return()=>{stopped=true;source?.close();window.clearTimeout(timer)}
 },[assignmentId,active])
 return active&&p?.assignmentId===assignmentId?p:null
}

export function QuestionProgress({assignmentId,active}:{assignmentId:string;active:boolean}){
 const p=useQuestionProgress(assignmentId,active)
 return p?.kind==='reference'?<Meter value={p}/>:null
}
