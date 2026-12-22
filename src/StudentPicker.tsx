import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {Check,ChevronDown} from 'lucide-react';
import type {Submission} from '../shared/domain';

type Props={
  student:Submission;
  waiting:Submission[];
  confirmed:Submission[];
  busy:boolean;
  onSelect:(s:Submission)=>void;
};

export function StudentPicker({student,waiting,confirmed,busy,onSelect}:Props){
  const id=useId();
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const done=student.status==='confirmed';
  // Previewing a group must not change the paper or abandon unsaved edits.
  const [group,setGroup]=useState<'waiting'|'confirmed'|null>(null);
  const [search,setSearch]=useState('');
  const open=group!==null;
  const people=group==='confirmed'?confirmed:waiting;
  const term=search.trim().toLowerCase();
  const matches=term?people.filter(s=>[s.studentName,s.studentId].some(v=>v?.toLowerCase().includes(term))):people;
  function close(){setGroup(null);trigger.current?.focus()}
  function browse(next:typeof group){setSearch('');setGroup(next)}
  useEffect(()=>{
    if(!open)return;
    function outside(e:PointerEvent){if(!root.current?.contains(e.target as Node))setGroup(null)}
    document.addEventListener('pointerdown',outside,true);
    return ()=>document.removeEventListener('pointerdown',outside,true);
  },[open]);
  useLayoutEffect(()=>{
    if(!list.current)return;
    list.current.scrollTop=0;
    list.current.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
  },[group,term]);
  return <div className="sr-picker" ref={root}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setGroup(null)}}
    onKeyDown={e=>{
      if(!open)return;
      e.stopPropagation();
      if(e.nativeEvent.isComposing)return;
      if(e.key==='Escape'){e.preventDefault();close()}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();
        const items=Array.from(list.current!.querySelectorAll('button'));
        const current=items.indexOf(document.activeElement as HTMLButtonElement);
        const index=current<0?(e.key==='ArrowDown'?0:items.length-1):current+(e.key==='ArrowDown'?1:-1);
        items[index]?.focus();
      }
    }}>
    <button ref={trigger} className="sr-picker-toggle" aria-label="切换学生" aria-expanded={open}
      aria-controls={open?id:undefined} disabled={busy} aria-describedby={id+'-person'}
      onClick={()=>browse(open?null:done?'confirmed':'waiting')}>
      <span id={id+'-person'}>
        <span className={done?'sr-group-done':'sr-group-wait'}>{done?'已确认':'待确认'}</span>
        <b>{student.studentName}</b><span className="sr-id">{student.studentId}</span>
      </span><ChevronDown size={16}/>
    </button>
    {open&&<div className="sr-picker-panel" id={id}>
      <div className="sr-groups" role="group" aria-label="成绩状态">
        <button aria-pressed={group==='waiting'} onClick={()=>browse('waiting')}>待确认 {waiting.length}</button>
        <button aria-pressed={group==='confirmed'} onClick={()=>browse('confirmed')}>已确认 {confirmed.length}</button>
      </div>
      {people.length>12&&<input type="search" placeholder="搜索姓名或学号" aria-label="搜索姓名或学号"
        value={search} onChange={e=>setSearch(e.target.value)}/>}
      <div ref={list} className="sr-people">
        {matches.map(s=><button key={s.id} aria-current={student.id===s.id||undefined}
          onClick={()=>{close();if(s.id!==student.id)onSelect(s)}}>
          <span>{s.studentName}</span><span className="sr-id">{s.studentId}</span>
          {s.id===student.id&&<Check size={17}/>}
        </button>)}
        {!matches.length&&<p>{term?'未找到匹配的学生':group==='confirmed'?'当前名单中没有已确认的成绩':'当前名单中没有待确认的成绩'}</p>}
      </div>
    </div>}
  </div>
}
