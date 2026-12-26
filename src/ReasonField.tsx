import {useId,useMemo,useState} from 'react';
import {Copy} from 'lucide-react';
import {groupId} from '../shared/by-question';
import {questionKey,type Submission,type Judgment,type Question} from '../shared/domain';

export function sameReasons(student:Submission,q:Question,submissions:Submission[]){
  const key=questionKey(q),group=groupId(student.grade!.version,q);
  const choices=new Map<string,{text:string;name:string;count:number;checked:boolean}>();
  const seen=new Set<string>();
  for(let i=submissions.length-1;i>=0;i--){
    const s=submissions[i];
    if(s.assignmentId!==student.assignmentId||!s.grade||!['review','confirmed'].includes(s.status))continue;
    if(s.id===student.id||s.studentId&&s.studentId===student.studentId)continue;
    if(s.studentId&&seen.has(s.studentId))continue;
    if(s.studentId)seen.add(s.studentId);
    if(!s.grade.config.questions.some(other=>questionKey(other)===key&&groupId(s.grade!.version,other)===group))continue;
    const r=(s.review??s.grade.rows).find(r=>r.key===key);
    if(!r||!Number(r.deduction)||r.recognition==='uncertain'||r.verdict==='uncertain'||!r.reason.trim())continue;
    const text=r.reason.trim(),checked=s.status==='confirmed'||!!r.reviewed&&!r.needsReview;
    const existing=choices.get(text);
    if(existing){
      existing.count++;
      if(checked&&!existing.checked){existing.name=s.studentName;existing.checked=true}
    }else choices.set(text,{text,name:s.studentName,count:1,checked});
  }
  return [...choices.values()].sort((a,b)=>Number(b.checked)-Number(a.checked)||b.count-a.count);
}

export function ReasonField({student,q,row,submissions,onChange,disabled=false,compact=false}:{
  student:Submission;q:Question;row:Judgment;submissions:Submission[];onChange:(reason:string)=>void;disabled?:boolean;compact?:boolean
}){
  const id=useId();
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const [undo,setUndo]=useState<{before:string;after:string}>();
  const choices=useMemo(()=>open?sameReasons(student,q,submissions):[],[open,student,q,submissions]);
  const filtered=choices.filter(c=>c.text.includes(query.trim())||c.name.includes(query.trim()));
  function close(){setOpen(false);setQuery('')}
  return <div className="wide reason-field" onKeyDown={e=>{
    if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
  }}>
    <div className="reason-head">
      <label htmlFor={id}>扣分原因</label>
      {!disabled&&<button type="button" aria-expanded={open} onClick={()=>open?close():setOpen(true)}>
        <Copy size={14}/>{open?'收起理由':'沿用同题理由'}
      </button>}
    </div>
    {open&&!disabled&&<div className="reason-list">
      {choices.length>4&&<input aria-label="搜索同题理由" placeholder="搜索理由或姓名" value={query} onChange={e=>setQuery(e.target.value)}/>}
      {!filtered.length&&<small>{choices.length?'没有匹配的理由':'其他学生暂无可沿用的同题扣分理由。'}</small>}
      {filtered.map(c=><button type="button" key={c.text} disabled={row.reason.trim()===c.text}
        onClick={()=>{setUndo({before:row.reason,after:c.text});onChange(c.text);close();document.getElementById(id)?.focus()}}>
        <small>{c.name||'未命名'}{c.count>1?' 等 '+c.count+' 人':''} · {c.checked?'已复核':'待复核'} · {row.reason.trim()===c.text?'与当前相同':'沿用'}</small>
        {c.text}
      </button>)}
    </div>}
    <textarea id={id} aria-label="扣分原因" disabled={disabled} rows={compact?3:4} maxLength={10000} value={row.reason}
      onChange={e=>{setUndo(undefined);onChange(e.target.value)}}/>
    {undo&&!disabled&&row.reason===undo.after&&<button type="button" className="text-button" onClick={()=>{onChange(undo.before);setUndo(undefined)}}>撤销沿用</button>}
  </div>
}
