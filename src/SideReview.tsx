import {ReasonField} from './ReasonField';
import {targetsFor} from './reviewPlan';
import {groupId} from '../shared/by-question';
import {readingLocation} from './reviewLocation';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowLeft,ChevronLeft,ChevronRight,Check,GripVertical,RotateCcw,Keyboard,PanelLeft} from 'lucide-react';
import {type Assignment,type Submission,type StoredFile,type Judgment,questionKey,summarize,validateRows,rowsForConfirmation} from '../shared/domain';
import {suggestedDeduction} from '../shared/course';
import {api} from './api';
import {canRead,important,choice,changeVerdict,editedDeduction,reviewedDraft} from './reviewActions';
import {ReviewReader} from './ReviewReader';
import {ReviewReference} from './ReviewReference';
import {StudentPicker} from './StudentPicker';
import {useBeforeUnload} from './components';
import './SideReview.css';

type Props={pinned?:{group:string;final:boolean};assignment:Assignment;files:StoredFile[];submissions:Submission[];queue:string[];start:Submission;item?:string;
  onRefresh:(saved?:Submission)=>Promise<void>;onClose:()=>void};
const rowsOf=(s:Submission)=>s.review??s.grade!.rows;
const focusKeys=(s:Submission)=>rowsOf(s).filter(important).map(r=>r.key);
const bound=(x:number)=>Math.max(40,Math.min(73,x));
export function SideReview({pinned,assignment,files,submissions,queue,start,item,onRefresh,onClose}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [width,setWidth]=useState(()=>bound(Number(localStorage.getItem('readerWidth'))||61));
  const [zoom,setZoom]=useState(100);
  const [student,setStudent]=useState(start);
  const [rows,setRows]=useState(()=>rowsOf(start));
  const [key,setKey]=useState(()=>rows.find(r=>r.key===item)?.key??focusKeys(start)[0]??rows[0].key);
  // Freeze the route during a review so correcting an item never skips the next one.
  const [focus,setFocus]=useState(()=>focusKeys(start));
  const [only,setOnly]=useState(()=>focus.includes(key));
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [slow,setSlow]=useState(false);
  useEffect(()=>{
    if(!busy){setSlow(false);return}
    const timer=setTimeout(()=>setSlow(true),5000);
    return ()=>clearTimeout(timer);
  },[busy]);
  const [justConfirmed,setJustConfirmed]=useState(false);
  const [help,setHelp]=useState(false);
  const grade=student.grade!,config=grade.config;
  const file=files.find(f=>f.id===student.fileId);
  const latest=submissions.find(s=>s.id===student.id);
  const stale=!latest||latest.revision>student.revision||!canRead(latest);
  const readonly=!!pinned?.final||assignment.archived||student.status==='confirmed'||stale;
  const dirty=rows!==rowsOf(student);
  const row=rows.find(r=>r.key===key)!;
  const q=config.questions.find(q=>questionKey(q)===key)!;
  const base=rowsOf(student).find(r=>r.key===key)!;
  const selected=choice(row);
  const reasonEdited=editedDeduction(row,base);
  const route=pinned?[row]:only?rows.filter(r=>focus.includes(r.key)):rows;
  const index=route.indexOf(row);
  const byId=new Map(submissions.map(s=>[s.id,s]));
  if(latest&&student.revision>latest.revision)byId.set(student.id,student);
  const roster=queue.map(id=>byId.get(id)).filter((s):s is Submission=>!!s&&canRead(s)&&(!pinned||!!s.grade?.config.questions.some(q=>groupId(s.grade!.version,q)===pinned.group)&&(!pinned.final||s.status==='confirmed')));
  const waiting=roster.filter(s=>s.status!=='confirmed');
  const confirmed=roster.filter(s=>s.status==='confirmed');
  const order=pinned?roster:student.status==='confirmed'?confirmed:waiting;
  const position=order.findIndex(s=>s.id===student.id);
  const following=position<0?[]:order.slice(position+1,position+(pinned?4:2));
  const nextRow=!pinned&&route[index+1];
  const ahead=stale?undefined:{
    byQuestion:!!pinned,
    following:following.map(s=>targetsFor(s,files,pinned?item:undefined)),
    previous:pinned&&position>0?targetsFor(order[position-1],files,item)[0]:undefined,
    nextQuestion:nextRow?targetsFor(student,files,nextRow.key)[0]:undefined
  };
  const total=summarize(config,rows);
  const pending=rows.filter(r=>r.needsReview||r.recognition==='uncertain'||r.deduction===null).length;
  const body=useRef<HTMLDivElement>(null);
  useBeforeUnload(dirty||busy);
  useLayoutEffect(()=>{
    const el=dialog.current!,overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';el.showModal();
    return ()=>{el.close();document.body.style.overflow=overflow};
  },[]);
  useLayoutEffect(()=>{body.current?.scrollTo(0,0)},[student.id,key]);
  useEffect(()=>{localStorage.setItem('readerWidth',String(width))},[width]);
  useEffect(()=>{if(!message)return;const t=setTimeout(()=>setMessage(''),2500);return()=>clearTimeout(t)},[message]);
  function discard(){return !busy&&(!dirty||window.confirm('放弃 '+student.studentName+' 尚未保存的评分修改？'))}
  function move(s:Submission){if(s&&discard())loadStudent(s)}
  function loadStudent(s:Submission){
    const keys=focusKeys(s);setStudent(s);setRows(rowsOf(s));setFocus(keys);setOnly(keys.length>0);
    setKey(pinned?item!:keys[0]??rowsOf(s)[0].key);setError('');setMessage('');
  }
  // Use the refreshed roster so another reviewer's confirmations are skipped too.
  useLayoutEffect(()=>{
    if(!justConfirmed)return;
    setJustConfirmed(false);
    if(stale)return;
    const current=roster.findIndex(s=>s.id===student.id);
    const next=roster.slice(current+1).find(s=>s.status!=='confirmed')??waiting[0];
    if(next){
      loadStudent(next);
      setMessage(student.studentName+' 的成绩已确认');
    }else setMessage('当前名单的成绩已全部确认');
  },[justConfirmed]);
  function jump(to:number){if(pinned){move(order[position+to]);return}if(!busy&&route[to]){setKey(route[to].key);setError('')}}
  function patch(changes:Partial<Judgment>){
    if(readonly||busy)return;
    setError('');setMessage('');
    const next=rows.map(r=>r===row?(changes===base?base:{...r,...changes}):r);
    setRows(JSON.stringify(next)===JSON.stringify(rowsOf(student))?rowsOf(student):next);
  }
  async function persist(action:'save'|'next'|'confirm'|'reopen'){
    if(busy||stale||assignment.archived||!file)return;
    const reopen=action==='reopen',confirm=action==='confirm';
    if(!reopen&&readonly)return;
    if(reopen&&!window.confirm('重新审核 '+student.studentName+' 的成绩？成绩将变为待确认。'))return;
    if(confirm&&(dirty||pending))return;
    const result=confirm?rowsForConfirmation(rows):reviewedDraft(rows,rowsOf(student));
    const errors=validateRows(config,result,file.pages??1,confirm);
    if(!reopen&&errors.length){setError(errors.join('；'));return}
    const advance=confirm&&!pinned&&waiting.length>1;
    if(confirm&&!window.confirm('确认 '+student.studentName+' 整份作业成绩为 '+total.score+' 分？'+(grade.provider==='mock'?'（模拟评分）':'')+(advance?'\n确认后将打开下一份待确认的作业。':'')))return;
    if(action==='next'&&!dirty){jump(index+1);return}
    setBusy(true);setError('');
    try{
      const saved=await api<Submission>('/submissions/'+student.id+(reopen?'/reopen':'/review'),reopen?'POST':'PUT',
        reopen?{revision:student.revision}:{revision:student.revision,rows:result,manualReport:student.manualReport,reportBase:student.reportBase,confirm});
      if(!confirm){setStudent(saved);setRows(rowsOf(saved))}
      if(action==='next'&&route[index+1])setKey(route[index+1].key);
      if(pinned&&action==='next'&&order[position+1]){
        const next=order[position+1];setStudent(next);setRows(rowsOf(next));setKey(item!);
      }
      setMessage(reopen?'已重新打开审核':confirm?'已确认成绩':'草稿已保存');
      try{
        await onRefresh(saved);
        if(confirm&&!pinned)setJustConfirmed(true);
      }catch{setError('已保存，列表刷新失败，请重新加载页面。')}
      if(confirm){setStudent(saved);setRows(rowsOf(saved))}
    }catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。')}
    finally{setBusy(false)}
  }
  useEffect(()=>{
    function keydown(e:KeyboardEvent){
      if(e.isComposing||busy||e.altKey)return;
      if(e.key==='Escape'&&help){e.preventDefault();setHelp(false);return}
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){
        e.preventDefault();if(!readonly&&!e.repeat)void persist('next');return;
      }
      if(e.ctrlKey||e.metaKey||(e.target as HTMLElement)?.closest('input,textarea,select'))return;
      if(e.key.toLowerCase()==='j')jump(index+1);
      if(e.key.toLowerCase()==='k')jump(index-1);
    }
    window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown);
  });
  function toggle(){
    if(!only&&!focus.includes(key))setKey(focus[0]);
    setOnly(!only);
  }
  const labels=[['correct',q.optionalFeedback?'选做 · 不扣分':q.type==='graded'?'正确 / 等价解':'已完成'],...(q.type==='graded'&&!q.optionalFeedback?[['error','做错 / 未完成']]:[]),['missing','未做'],['not_found','没找到作答'],['uncertain','需核对']];
  const last=pinned?position===order.length-1:index===route.length-1;
  return <dialog ref={dialog} className={pinned?"sr-dialog qd-reader":"sr-dialog"} aria-label="同屏复核" onCancel={e=>{e.preventDefault();if(discard())onClose()}}>
    <header className="sr-head">
      <button onClick={()=>{if(discard())onClose()}}><ArrowLeft size={17}/>返回列表</button>
      <strong><PanelLeft size={18}/>{pinned?'按题复核':'同屏复核'}</strong><span className="sr-assignment">{assignment.title}</span>
      <div className="sr-students">
        <button aria-label="上一位学生" disabled={busy||position<=0} onClick={()=>move(order[position-1])}><ChevronLeft size={18}/></button>
        {pinned?<select aria-label="切换学生" disabled={busy} value={student.id} onChange={e=>move(order.find(s=>s.id===e.target.value)!)}>
          {order.map(s=><option key={s.id} value={s.id}>{s.studentName}　{s.studentId||''}</option>)}
        </select>:<StudentPicker student={student} waiting={waiting} confirmed={confirmed} busy={busy} onSelect={move}/>}
        <small title={pinned?'当前题目名单':student.status==='confirmed'?'已确认组内序号':'待确认组内序号'}>{position<0?'—':position+1} / {order.length}</small>
        <button aria-label="下一位学生" disabled={busy||position<0||position>=order.length-1} onClick={()=>move(order[position+1])}><ChevronRight size={18}/></button>
      </div>
      <button className="sr-help" aria-label="快捷键" aria-expanded={help} onClick={()=>setHelp(!help)}><Keyboard size={19}/> 快捷键</button>
      {help&&<div className="sr-keys">J / K　{pinned?'下一位 / 上一位':'下一项 / 上一项'}<br/>← / →　上一页 / 下一页<br/>Ctrl + Enter　保存草稿并前进<br/>Esc　关闭提示或退出复核</div>}
    </header>
    <div className="sr-split" style={{gridTemplateColumns:'minmax(0,'+width+'fr) 10px minmax(365px,'+(100-width)+'fr)'}}>
      {file?<ReviewReader ahead={ahead} key={student.id} start={readingLocation(config.questions,rows,row,file.pages??1)} file={file} row={row} question={q} files={files} zoom={zoom} setZoom={setZoom}
        attach={!readonly&&row.verdict!=='missing'?p=>patch({pages:[...row.pages,p]}):undefined}/>:<p>原稿已移除，请返回列表。</p>}
      <div className="sr-divider" role="separator" aria-label="调整原稿宽度" aria-orientation="vertical" aria-valuenow={Math.round(width)} aria-valuemin={40} aria-valuemax={73} tabIndex={0}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setWidth(bound(100*e.clientX/window.innerWidth))}}
        onDoubleClick={()=>setWidth(61)}
        onKeyDown={e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();setWidth(bound(width+(e.key==='ArrowLeft'?-2:2)))}}}><GripVertical size={14}/></div>
      <div className="sr-panel">
        <div className="sr-summary">
          <div><strong>{total.score??total.provisional}</strong> / {config.total} 分 <small>{total.score===null?'暂估':student.status==='confirmed'?'已确认':pending?pending+' 项待核对':'待确认'}</small></div>
          {pinned?(readonly?<strong className="qd-readonly">只读</strong>:null):student.status==='confirmed'?<button disabled={busy||assignment.archived||stale} onClick={()=>void persist('reopen')}>重新审核</button>
          :<button disabled={busy||readonly||dirty||!!pending} title={dirty?'请先保存草稿':pending?'请逐项完成核对':'确认整份作业成绩'} onClick={()=>void persist('confirm')}><Check size={15}/>确认成绩</button>}
        </div>
        {pinned?<div/>:<div className="sr-route">
          <button disabled={!focus.length||busy} aria-pressed={only} title="进入时有扣分、待核对或备注的题目" onClick={()=>{if(!only)toggle()}}>重点项 {focus.length}</button>
          <button disabled={busy} aria-pressed={!only} onClick={()=>{if(only)toggle()}}>全部 {rows.length}</button>
          <span/>
          <button aria-label="上一项" title="上一项 K" disabled={busy||index===0} onClick={()=>jump(index-1)}><ChevronLeft size={16}/></button>
          <small>{index+1} / {route.length}</small>
          <button aria-label="下一项" title="下一项 J" disabled={busy||last} onClick={()=>jump(index+1)}><ChevronRight size={16}/></button>
        </div>}
        <div className="sr-body" ref={body}>
          <div className="sr-question">
            {pinned?<strong className="qd-key">{key}</strong>:<select aria-label="切换题目" value={key} disabled={busy} onChange={e=>setKey(e.target.value)}>
              {route.map(r=><option key={r.key} value={r.key}>{r.key}{r===row?'':r.needsReview?'　待核对':r.deduction?'　−'+r.deduction:r.teacherNote?'　备注':''}</option>)}
            </select>}
            <b>{row.deduction===null?'待核对':row.deduction?'−'+row.deduction+' 分':'不扣分'}</b>
          </div>
          <ReviewReference question={q} files={files}/>
          <fieldset disabled={busy||readonly}>
            <legend>评分判定</legend>
            <div className="sr-options">{labels.map(([v,label])=><button key={v} aria-pressed={selected===v} onClick={()=>{
              if(v!==selected)patch(v===choice(base)?base:changeVerdict(config,q,row,v));
            }}>{selected===v&&<Check size={14}/>}{label}</button>)}</div>
            {pinned&&!pinned.final&&q.optionalFeedback&&selected==='correct'&&!row.needsReview&&!row.reviewed&&!readonly&&<div className="sr-warning"><button onClick={()=>patch({reviewed:true})}>保留备注，已核对</button></div>}
            {pinned&&!pinned.final&&!reasonEdited&&!row.needsReview&&!row.reviewed&&Number(row.deduction)>0&&<div className="sr-warning"><button onClick={()=>patch({reviewed:true})}>保留扣分，已核对</button></div>}
            {row.needsReview&&<div className="sr-warning">{row.reviewReason||'请对照原稿核对判定。'}
              {!reasonEdited&&selected!=='uncertain'&&<button onClick={()=>patch({reviewed:true,needsReview:false,reviewReason:''})}>保留判定，已核对</button>}</div>}
            {selected==='error'&&config.policy==='linear-algebra-1.1'&&<label>错误处数<input type="number" min={1} max={q.part?1:Math.max(1,q.subparts?.length??1)} value={row.errorCount??1} onChange={e=>{const count=Math.max(1,Math.min(Number(e.target.max),Number(e.target.value)||1));patch({errorCount:count,deduction:suggestedDeduction(config,q,row.recognition,row.verdict,count)})}}/></label>}
            {selected==='error'&&!config.policy&&<label>扣分<input type="number" min={0} max={config.total} step={0.1} value={row.deduction??''} onChange={e=>patch({deduction:e.target.value===''?null:Number(e.target.value)})}/></label>}
            {selected==='correct'?<label>助教备注（不扣分）<textarea placeholder="可填写给学生的提醒" rows={4} maxLength={2000} value={row.teacherNote??''} onChange={e=>patch({teacherNote:e.target.value,...(q.optionalFeedback&&!row.needsReview?{reviewed:true}:{})})}/></label>
              :q.optionalFeedback?null:<ReasonField key={JSON.stringify([student.id,student.revision,key])} student={student} submissions={submissions} q={q} row={row} disabled={readonly||busy} onChange={reason=>patch({reason})}/>}
            {reasonEdited&&(!row.reviewed||row.needsReview)&&<small>保存后，本题将标记为已复核。</small>}
            <div className="sr-evidence">作答页码 {row.pages.map(p=><button key={p} aria-label={'移除作答页 '+p} onClick={()=>patch({pages:row.pages.filter(n=>n!==p)})}>{p} ×</button>)}{!row.pages.length&&(row.verdict==='missing'?'未定位':readonly?'无':'在原稿下方标记此页')}</div>
            {row!==base&&<button className="sr-reset" onClick={()=>patch(base)}><RotateCcw size={14}/>还原本题修改</button>}
          </fieldset>
        </div>
        {stale?<div className="sr-warning" role="alert">记录已变化，请保留修改内容并返回列表刷新。</div>:error&&<div className="sr-warning" role="alert">{error}</div>}
        <footer className="sr-foot">
          <small role="status">{busy?(slow?'仍在保存，请勿重复提交':'保存中…'):message||(readonly&&!pinned?'只读':dirty?'有未保存修改':'')}</small>
          {!readonly&&<button disabled={!dirty||busy} onClick={()=>void persist('save')}>保存草稿</button>}
          {pinned?<button className="primary" disabled={busy||position<0||last||stale} onClick={()=>dirty?void persist('next'):move(order[position+1])}>{last?'已到最后一位':dirty?'保存并下一位':'下一位'}<ChevronRight size={16}/></button>:last&&!dirty?<button className="primary" disabled={busy||position<0||position>=order.length-1} onClick={()=>move(order[position+1])}>{position===order.length-1?'已到最后一项':'下一位学生'}</button>
          :<button className="primary" disabled={busy||stale} onClick={()=>readonly?jump(index+1):void persist('next')}>{dirty?(last?'保存本份草稿':'保存并下一项'):'下一项'}<ChevronRight size={16}/></button>}
        </footer>
      </div>
    </div>
  </dialog>
}
