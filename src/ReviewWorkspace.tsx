import {ReasonField} from './ReasonField';
import {reviewTargets,useReviewWarmup} from './reviewCache';
import {collectQuestions,latestPapers} from '../shared/by-question';
import {hasGradingQuestions} from '../shared/domain';
import {SideReview} from './SideReview';
import {useStudentFeedback} from './StudentFeedback';
import {canRead,important,reviewedDraft} from './reviewActions';
import {PanelLeft} from 'lucide-react';
import {failureReason,gradingRecords} from './gradingFailure';
import type {AiBatch,AiCall} from '../shared/ai';
import {StudentProgress,useQuestionProgress} from './QuestionProgress';
import {explain} from './messages';
import { useMemo, useEffect, useRef, useState } from 'react';
import { FileText, Search, ChevronDown, Pencil, Check, Play, ExternalLink, Plus, Download } from 'lucide-react';
import { type Assignment, type Submission, type StoredFile, type Judgment, type History, summarize, reportFor, questionKey, validateRows, rowsForConfirmation, deductionRows } from '../shared/domain';
import { suggestedDeduction } from '../shared/course';
import { api, contentUrl } from './api';
import { Modal, Notice, ActionMenu, useBeforeUnload, formatDate, statusNames } from './components';
import { UploadBox } from './FilesPanel';
import {DeductionExplanation} from './DeductionExplanation';
import {AiControls} from './AiControls';
import {aiSelectionReason,isUngraded,reconcileSelection,type RemovedSelection} from '../shared/submission-state';
import {splitUnits} from '../shared/questions';
import {localGradingConfig} from '../shared/units';

type Props={assignment:Assignment;courseGuidance:string;submissions:Submission[];files:StoredFile[];onRefresh:(saved?:Submission)=>Promise<void>;onDirty:(v:boolean)=>void;onSetup:()=>void;mockEnabled:boolean};
function pendingReviewMessage(rows:Judgment[]){
  const reasons=new Set(rows.map(row=>{
    if(row.recognition==='missing'||row.recognition==='not_found')return '部分题目没找到作答';
    if(/放大未完成|放大次数上限/.test(row.reviewReason??''))return '部分作答看不清';
    return '部分评分需要对照原稿检查';
  }));
  return `${[...reasons].join('，')}。还有 ${rows.length} 个评分项待核对。\n\n`;
}
export function ReviewWorkspace({assignment,courseGuidance,submissions,files,onRefresh,onDirty,onSetup,mockEnabled}:Props) {
  const feedback=useStudentFeedback();
  const [search,setSearch]=useState('');const [filter,setFilter]=useState('all');const [expanded,setExpanded]=useState<Set<string>>(new Set());
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [removed,setRemoved]=useState<RemovedSelection[]>([]);const [regradeId,setRegradeId]=useState<string|null>(null);
  const selectionNames=useRef(new Map<string,string>());
  for(const s of submissions)if(selected.has(s.id))selectionNames.current.set(s.id,s.studentName||files.find(f=>f.id===s.fileId)?.name||'未命名提交');
  const selection=reconcileSelection(selected,submissions);selection.removed=selection.removed.map(r=>({...r,name:selectionNames.current.get(r.id)??r.name}));const validSelected=new Set(selection.valid);
  const selectionKey=JSON.stringify(selection);
  useEffect(()=>{if(selection.removed.length){setSelected(current=>new Set(reconcileSelection(current,submissions).valid));setRemoved(selection.removed.filter(r=>!['queued','processing'].includes(submissions.find(s=>s.id===r.id)?.status??'')));}},[selectionKey]);
  const canSelect=(s:Submission)=>!aiSelectionReason(s);
  const removedInfo=removed.map(r=>({...r,reason:aiSelectionReason(submissions.find(s=>s.id===r.id))||'已恢复可批改，可重新选择'}));
  function select(id:string,checked:boolean){setSelected(old=>{const next=new Set(old);checked?next.add(id):next.delete(id);return next;});}
  const [error,setError]=useState('');const [busy,setBusy]=useState('');const [batch,setBatch]=useState<Submission[]|null>(null);
  const [editing,setEditing]=useState<{s:Submission;key?:string}|null>(null);const [identity,setIdentity]=useState<Submission|null>(null);
  const [explanation,setExplanation]=useState<{s:Submission;key:string}|null>(null);
  const [record,setRecord]=useState<{student:Submission;items:ReturnType<typeof gradingRecords>}|null>(null)
  async function showRecord(student:Submission){
    try{
      const {batches,calls}=await api<{batches:AiBatch[];calls:AiCall[]}>('/assignments/'+assignment.id+'/ai')
      setRecord({student,items:gradingRecords(batches,calls,student.id)})
    }catch{setError('暂时无法读取批改记录，请检查平台是否在运行。')}
  }
  const [report,setReport]=useState<Submission|null>(null);const [history,setHistory]=useState<History[]|null>(null);
  const fileFor=(s:Submission)=>files.find(f=>f.id===s.fileId);
  const progress=useQuestionProgress(assignment.id,submissions.some(s=>s.status==='queued'||s.status==='processing'))
  const visible=submissions.filter(s=>(filter==='all'||filter==='uploaded'&&['queued','processing'].includes(s.status)||filter==='ungraded'&&isUngraded(s)||s.status===filter||filter==='missing'&&!!s.grade&&(s.review??s.grade.rows).some(r=>r.deduction===.2)||filter==='needs'&&!!s.grade&&(s.review??s.grade.rows).some(r=>r.needsReview||r.recognition==='uncertain'))&&`${s.studentName} ${s.studentId} ${fileFor(s)?.name}`.toLowerCase().includes(search.toLowerCase()));
  const [split,setSplit]=useState<{start:Submission;queue:string[];item?:string}|null>(null);
  const readable=visible.filter(canRead);
  const first=readable.find(s=>s.status!=='confirmed')??readable[0];
  const byQuestion=useMemo(()=>!split&&first&&!submissions.some(s=>s.status==='queued'||s.status==='processing')
    ?collectQuestions(latestPapers(submissions,'ai'),'ai')[0]:undefined,[submissions,split,first]);
  const next=readable.find(s=>s!==first&&(s.status==='confirmed')===(first.status==='confirmed'));
  const targets=[...reviewTargets(first,files),...reviewTargets(byQuestion?.people[0]?.s,files,byQuestion?.key),
    ...reviewTargets(next,files).slice(0,1)];
  useReviewWarmup(split?[]:targets.filter((t,i)=>targets.findIndex(x=>x.id===t.id&&x.page===t.page)===i).slice(0,4));
  function openSplit(start:Submission,item?:string){setSplit({start,queue:readable.map(s=>s.id),item})}
  const ready=assignment.config.confirmed&&hasGradingQuestions(assignment.config);
  function toggle(id:string){setExpanded(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next;});}
  async function run(list:Submission[]) {
    if(!list.length)return;setBusy('batch');setError('');
    try{await api(`/assignments/${assignment.id}/queue`,'POST',{ids:list.map(s=>s.id),acknowledged:true,replaceDraft:true});setBatch(null);await onRefresh();}
    catch(e){setError(e instanceof Error?e.message:'批改失败');}finally{setBusy('');}
  }
  async function edit(s:Submission,key?:string) {
    setBusy(s.id);setError('');
    try{let current=s;if(s.status==='confirmed'){if(!window.confirm('重新审核后，这份成绩会变回“待确认”，需要再次确认。继续吗？'))return;current=await api(`/submissions/${s.id}/reopen`,'POST',{});}if(!current.grade)current=await api(`/submissions/${s.id}/manual`,'POST',{});await onRefresh(current);setEditing({s:current,key});}
    catch(e){setError(e instanceof Error?e.message:'无法编辑评分');}finally{setBusy('');}
  }
  async function confirm(s:Submission) {
    if(!s.grade)return;const grade=s.grade;
    const saved=s.review??grade.rows;
    const pending=saved.filter(r=>r.needsReview);
    const rows=rowsForConfirmation(saved);
    const errors=validateRows(grade.config,rows,fileFor(s)?.pages??1,true);
    if(errors.length){setError('还有题目未核对。请展开“扣分详情”查看，或点击分数修改评分。');setExpanded(old=>new Set([...old,s.id]));return;}
    const score=summarize(grade.config,rows).score;
    setError('');
    const warning=pending.length?pendingReviewMessage(pending):'';
    if(!window.confirm(`${warning}确认 ${s.studentName} 的成绩为 ${score} 分？${grade.provider==='mock'?'\n当前是模拟评分，请确认你已核对结果。':''}`))return;
    setBusy(s.id);
    const body=pending.length?{revision:s.revision,confirm:true,acceptPendingReview:true}:
      {revision:s.revision,rows,manualReport:s.manualReport,reportBase:s.reportBase,confirm:true};
    try{const saved=await api<Submission>(`/submissions/${s.id}/review`,'PUT',body);await onRefresh(saved);}
    catch(e){setError(e instanceof Error?e.message:'确认失败');}finally{setBusy('');}
  }
  async function remove(s:Submission){if(!window.confirm(`删除 ${s.studentName} 的这份作业吗？评分记录也会一起删除。`))return;try{await api(`/files/${s.fileId}`,'DELETE');await onRefresh();}catch(e){setError(e instanceof Error?e.message:'删除失败');}}
const available=visible.filter(canSelect)
const allChecked=available.length>0&&available.every(s=>validSelected.has(s.id))
const n=submissions.filter(s=>s.status==='confirmed').length
return <div className="review-workspace">
    {feedback.feedback}
<div className="workspace-toolbar"><div className="total"><span>已确认 <b>{n} / {submissions.length}</b></span><progress value={n} max={submissions.length||1}/></div><div className="toolbar"><AiControls assignment={assignment} courseGuidance={courseGuidance} submissions={submissions} files={files} selectedIds={selection.valid} removedSelections={removedInfo} regradeTargetId={regradeId} onCloseRegrade={()=>setRegradeId(null)} onRetrySubmission={setRegradeId} onExclude={ids=>setSelected(old=>new Set([...old].filter(id=>!ids.includes(id))))} onRefresh={onRefresh} onSetup={onSetup}/>{readable.length>0&&<button className="sr-open" onClick={()=>openSplit(first)}><PanelLeft size={16}/>同屏复核</button>}<UploadBox assignmentId={assignment.id} kind="student" onDone={()=>onRefresh()} disabled={assignment.archived}/><a download="成绩.csv" className="button export" href={`/api/assignments/${assignment.id}/export`}><Download size={15}/>导出成绩</a></div></div>
    {error&&<Notice tone="danger">{error}</Notice>}


    {!ready&&<div className="setup-reminder">请先到“作业设置”上传并整理参考答案，核对题目清单后点击“保存设置”。<button className="text-button" onClick={onSetup}>前往作业设置</button></div>}
    <div className="submission-list">
<div className="refine"><div className="quick">{[['all','全部'],['uploaded','待批改'],['review','待确认'],['confirmed','已确认']].map(([key,title])=><button key={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}>{title}</button>)}</div>
<div className="find"><div className="search-field"><Search size={16}/><input aria-label="搜索学生" placeholder="搜索姓名或学号" value={search} onChange={e=>setSearch(e.target.value)}/></div><select className="inline-select" aria-label="筛选状态" value={["uploaded","review","confirmed"].includes(filter)?"all":filter} onChange={e=>setFilter(e.target.value)}><option value="all">更多筛选</option><option value="ungraded">无正式评分</option><option value="failed">失败</option><option value="missing">单项扣 0.2 分</option><option value="needs">待核对项目</option></select></div></div>
{validSelected.size>0&&<div className="picked">已选 {validSelected.size} 份{validSelected.size>visible.filter(s=>validSelected.has(s.id)).length?'（含当前筛选未显示的作业）':''}<button className="text-button" onClick={()=>setSelected(new Set())}>清空选择</button></div>}
<div className="list-heading"><label className="allPick"><input type="checkbox" className="submission-select" aria-label="全选当前列表中可用 AI 批改的作业" title="全选当前列表中可用 AI 批改的作业" disabled={!available.length||assignment.archived} checked={allChecked} ref={el=>{if(el)el.indeterminate=!allChecked&&available.some(s=>validSelected.has(s.id))}} onChange={e=>{const next=new Set(validSelected);for(const s of available)e.target.checked?next.add(s.id):next.delete(s.id);setSelected(next)}}/>学生</label><span>分数</span><span>扣分详情</span><span className="actionHead">状态与操作</span></div>
      {visible.map(s=>{
        const rows=s.grade?(s.review??s.grade.rows):[];
        const details=s.grade?deductionRows(s.grade.config,rows).filter(important):[];
        const notes=details.filter(r=>r.deduction===0&&r.teacherNote?.trim()).length;const count=details.filter(r=>(r.deduction??0)>0).length;const pendingCount=details.filter(r=>!r.deduction&&(r.needsReview||r.deduction===null||r.recognition==="uncertain")).length;
        const sum=s.grade?summarize(s.grade.config,rows):null;
        const locked=['queued','processing'].includes(s.status)||busy===s.id;
        const feedbackReady=sum?.score!=null&&rows.length>0&&details.every(r=>!r.deduction||!!r.reason.trim());
        return <article className={`submission ${s.status==='confirmed'?'confirmed':''}`} key={s.id} data-testid="submission-row" data-provider={s.grade?.provider}>
          <div className="submission-row">
            <div className="submission-name" title={`${s.studentId}\n${fileFor(s)?.name??''}`}><input className="submission-select" type="checkbox" aria-label={'选择作业 '+s.studentName+' '+(fileFor(s)?.name??s.id)} checked={validSelected.has(s.id)} title={aiSelectionReason(s)||'选择用于 AI 批改'} disabled={!canSelect(s)||assignment.archived} onChange={e=>select(s.id,e.target.checked)}/><a className="studentLink" title={'查看原稿 · '+s.studentId} target="_blank" rel="noreferrer" href={contentUrl(s.fileId)}>{s.studentName||"未命名学生"}</a><button className="number" disabled={locked} onClick={()=>setIdentity(s)} aria-label={'修改学号 '+s.studentName}>{s.studentId||'补填学号'}</button>{progress?.id===s.id&&progress.kind==='student'?<StudentProgress value={progress}/>:['queued','processing','failed'].includes(s.status)&&<span className={`row-state ${s.status}`}>{statusNames[s.status]}</span>}</div>
            <div className="submission-score">{sum?<button title={s.grade?.provider==="deepseek"?"DeepSeek 评分 · 点击修改":s.grade?.provider==="qwen"?"Qwen 评分 · 点击修改":"修改评分"} aria-label={'修改评分 '+s.studentName} disabled={locked||!ready} onClick={()=>void edit(s)}>{sum.score??'待核对'}</button>:'—'}</div>
            <div>{s.error&&!locked&&<button className="text-button failure-link" onClick={()=>void showRecord(s)}>{s.status==='failed'||s.grade?'查看失败原因':'查看批改记录'}</button>}{details.length?<button className={`deduction-toggle ${expanded.has(s.id)?'open':''}`} aria-expanded={expanded.has(s.id)} onClick={()=>toggle(s.id)}>{count?count+" 处":""}{pendingCount?(count?" · ":"")+"待核对 "+pendingCount:""}{notes?(count||pendingCount?" · ":"")+"备注 "+notes:""}<ChevronDown size={15}/></button>:s.error&&!s.grade?null:s.grade?<div className="feedback-quick"><button className="text-button noteLink" disabled={locked} onClick={()=>void edit(s)}>添加备注</button>{feedback.button(s,locked,feedbackReady)}</div>:<span className="subtle">{s.status==='processing'||s.status==='queued'?'—':'未批改'}</span>}</div>
            <div className="row-actions">{s.grade?.provider==="mock"&&<span className="row-state mock-result">模拟结果</span>}{s.status==='confirmed'&&<span className="checked"><Check size={17}/>已确认</span>}{s.status==='review'&&<button className="confirm-button" disabled={locked} onClick={()=>void confirm(s)}>确认成绩</button>}{s.status==='failed'&&<button className="text-button" disabled={locked} onClick={()=>setRegradeId(s.id)}>AI 重试</button>}{mockEnabled&&s.status==="uploaded"&&<button disabled={!ready||locked} onClick={()=>setBatch([s])}>模拟批改</button>}<ActionMenu label={`更多操作 ${s.studentName}`}>{canRead(s)&&<button onClick={()=>openSplit(s)}><PanelLeft size={15}/>同屏复核</button>}<a href={contentUrl(s.fileId)} target="_blank" rel="noreferrer"><ExternalLink size={15}/>查看原稿</a><button disabled={locked||!ready} onClick={()=>void edit(s)}><Pencil size={15}/>{s.grade?'修改评分':'人工评分'}</button>{feedback.button(s,locked,feedbackReady,true)}{(s.grade||s.status==='failed')&&s.status!=='confirmed'&&<button disabled={locked||assignment.archived} onClick={()=>setRegradeId(s.id)}>重新 AI 批改…</button>}{mockEnabled&&s.status==='failed'&&!s.grade&&<button disabled={locked||assignment.archived} onClick={()=>setBatch([s])}>模拟重试</button>}<button disabled={locked} onClick={()=>setIdentity(s)}>修改姓名与学号</button><button onClick={()=>void showRecord(s)}>批改记录</button>{(s.grade||s.status==='failed')&&<button onClick={()=>void api<History[]>(`/submissions/${s.id}/history`).then(setHistory).catch(e=>setError(e instanceof Error?e.message:String(e)))}>修订记录</button>}{s.grade&&<><button onClick={()=>setReport(s)}>报告</button>{mockEnabled&&s.status!=='confirmed'&&<button disabled={locked||assignment.archived} onClick={()=>setBatch([s])}>重新模拟批改</button>}</>}<button className="danger-text" disabled={locked} onClick={()=>void remove(s)}>删除作业</button></ActionMenu></div>
          </div>
          {expanded.has(s.id)&&<div className="deduction-details"><div className="context"><a href={contentUrl(s.fileId)} target="_blank" rel="noreferrer"><FileText size={16}/>查看原稿</a><button className="text-button" disabled={locked} onClick={()=>void edit(s)}><Pencil size={15}/>修改评分</button>{feedback.button(s,locked,feedbackReady)}</div>{s.error&&<p className="danger-text">{explain(s.error)}</p>}{details.map(r=><div className="deduction-item" key={r.key}><strong>{r.key}</strong><span className={r.deduction===0?"noteLabel":"deduction-amount"}>{r.deduction===0?'不扣分':r.deduction===null?'待核对':`−${r.deduction}`}</span><div>{r.deduction!==0&&<p>{r.reason||'请补充扣分原因。'}</p>}{r.teacherNote?.trim()&&<p>{r.teacherNote}</p>}{r.reviewReason&&<p className="subtle">待核对：{r.reviewReason}</p>}</div><div className="deduction-tools">{canRead(s)&&<button className="text-button" onClick={()=>openSplit(s,r.key)}>同屏复核</button>}{r.pages.map(p=><a key={p} className="text-button" href={`${contentUrl(s.fileId)}#page=${p}`} target="_blank" rel="noreferrer">第 {p} 页<ExternalLink size={12}/></a>)}<button className="text-button" disabled={locked} onClick={()=>void edit(s,r.key)}>修改</button>{r.deduction!==0&&<button className="text-button" onClick={()=>setExplanation({s,key:r.key})}>解释扣分</button>}</div></div>)}</div>}
        </article>;
      })}
      {!visible.length&&<div className="list-empty">{submissions.length?'没有找到匹配的作业。请检查姓名、学号或筛选条件。':'还没有学生作业。点击“上传作业”即可添加 PDF。'}</div>}
    </div>
    {batch&&<Modal title={`模拟批改 ${batch.length} 份作业`} onClose={()=>setBatch(null)}><p>将生成用于演示的评分结果。{batch.some(s=>s.grade)?'当前未确认结果会保留在修订记录中。':''}</p><div className="modal-actions"><button onClick={()=>setBatch(null)}>取消</button><button className="primary" disabled={!batch.length||busy==='batch'} onClick={()=>void run(batch)}>开始模拟</button></div></Modal>}
    {split&&<SideReview {...split} assignment={assignment} submissions={submissions} files={files} onRefresh={onRefresh} onClose={()=>setSplit(null)}/>}
    {editing&&<ScoreEditor submissions={submissions} key={editing.s.id+':'+editing.s.revision} assignment={assignment} s={editing.s} file={fileFor(editing.s)!} initialKey={editing.key} onDirty={onDirty} onClose={()=>{setEditing(null);onDirty(false);}} onRestart={async current=>{setEditing({s:current});onDirty(false);await onRefresh(current);}} onSaved={async saved=>{setEditing(null);onDirty(false);await onRefresh(saved);}}/>}
    {explanation&&<DeductionExplanation s={explanation.s} itemKey={explanation.key} onClose={()=>setExplanation(null)} onEdit={()=>{const e=explanation;setExplanation(null);void edit(e.s,e.key);}}/>}
    {identity&&<IdentityModal s={identity} onClose={()=>setIdentity(null)} onSaved={async saved=>{setIdentity(null);await onRefresh(saved);}}/>}
    {report&&<ReportModal s={report} file={fileFor(report)!} onClose={()=>setReport(null)} onSaved={async saved=>{setReport(null);await onRefresh(saved);}}/>}
    {record&&<Modal title={'批改记录 · '+record.student.studentName} onClose={()=>setRecord(null)}>
      {record.items.length?record.items.map(item=><section className="history-item" key={item.id}>
        <strong>{formatDate(item.at)} · {{failed:'批改失败',queued:'排队中',processing:'批改中',completed:'批改完成',cancelled:'已取消'}[item.state]}</strong>
        {item.reason&&<p className="danger-text">{item.reason}</p>}
      </section>):<p>{record.student.error?failureReason({error:record.student.error}):'还没有 AI 批改记录。人工评分的修改可以在“修订记录”里查看。'}</p>}
    </Modal>}
    {history&&<Modal title="修订记录" onClose={()=>setHistory(null)}>{history.length?history.map(h=><details className="history-item" key={h.id}><summary>{formatDate(h.at)} · {h.action}</summary>{h.snapshot.error&&<p className="danger-text">{failureReason({error:h.snapshot.error})}</p>}<pre>{reportFor(h.snapshot)}</pre>{h.regradeNote&&<><strong>本次重改说明</strong><pre>{h.regradeNote}</pre></>}{h.snapshot.manualReport&&<pre>{h.snapshot.manualReport}</pre>}</details>):<p>暂无修订记录。</p>}</Modal>}
  </div>;
}

function ScoreEditor({submissions,s,file,assignment,initialKey,onSaved,onRestart,onClose,onDirty}:{submissions:Submission[];s:Submission;file:StoredFile;assignment:Assignment;initialKey?:string;onSaved:(s:Submission)=>Promise<void>;onRestart:(s:Submission)=>Promise<void>;onClose:()=>void;onDirty:(v:boolean)=>void}) {
  const grade=s.grade!;const config=grade.config;
  const [rows,setRows]=useState(structuredClone(s.review??grade.rows));
  const [key,setKey]=useState(initialKey&&config.questions.some(q=>questionKey(q)===initialKey)?initialKey:rows.find(r=>r.deduction===null)?.key??rows[0]?.key??'');
  const [dirty,setDirty]=useState(false);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const legacyParent=grade.config.questions.some(q=>splitUnits(q)||!q.part&&assignment.config.questions.some(p=>splitUnits(p)&&p.section===q.section&&p.number===q.number));
  let restartError='';if(legacyParent)try{localGradingConfig(assignment.config);}catch(e){restartError=e instanceof Error?e.message:'请先核对当前题目设置。';}
  async function restart(){
    if(!window.confirm('按当前题目重新评分吗？你需要重新填写这份作业的全部评分。未保存的修改会丢失，之前保存的评分和报告可在“修订记录”查看。不会调用 AI。'))return;
    setBusy(true);setError('');try{const next=await api<Submission>(`/submissions/${s.id}/manual`,'POST',{replace:true,revision:s.revision,expectedVersion:assignment.version});await onRestart(next);}catch(e){setError(e instanceof Error?e.message:'重新人工评分失败');}finally{setBusy(false);}
  }
  useBeforeUnload(dirty);
  const index=rows.findIndex(r=>r.key===key);const row=rows[index];const q=config.questions.find(q=>questionKey(q)===key)!;
  function change(next:Judgment[]){setRows(next);setDirty(true);onDirty(true);}
  function patch(p:Partial<Judgment>){change(rows.map((r,i)=>i===index?{...r,...p,reviewed:p.recognition==='uncertain'?false:true,needsReview:p.recognition==='uncertain'}:r));}
  function state(value:string){
    const recognition:Judgment['recognition']=value==='correct'||value==='error'?'found':value as Judgment['recognition'];
    const verdict:Judgment['verdict']=value==='correct'?(q.type==='completion_only'?'completed':'correct'):value==='error'?'partial':value==='uncertain'?'uncertain':'missing';
    patch({recognition,verdict,reviewReason:value==='uncertain'?'需人工核对。':'',errorCount:value==='error'?1:undefined,deduction:suggestedDeduction(config,q,recognition,verdict),...(q.optionalFeedback&&verdict==='missing'?{teacherNote:undefined}:{}),reason:value==='correct'||q.optionalFeedback&&verdict==='missing'?'':value==='missing'?'未做。':value==='not_found'?'未检索到作答，暂按漏做处理。':value==='uncertain'?'需人工核对。':row.reason});
  }
  function close(){if(!dirty||window.confirm('放弃尚未保存的评分修改？'))onClose();}
  async function save(){const result=reviewedDraft(rows,s.review??grade.rows);const errors=validateRows(config,result,file.pages??1);if(errors.length){setError(errors.join('；'));return;}setBusy(true);try{const saved=await api<Submission>(`/submissions/${s.id}/review`,'PUT',{revision:s.revision,rows:result,manualReport:s.manualReport,reportBase:s.reportBase,confirm:false});setDirty(false);await onSaved(saved);}catch(e){setError(e instanceof Error?e.message:'保存失败');}finally{setBusy(false);}}
  const selected=row.recognition==='found'?(row.verdict==='correct'||row.verdict==='completed'?'correct':'error'):row.recognition;
  const countLimit=q.part?1:Math.max(1,q.subparts?.length??0);
  return <Modal title={`修改评分 · ${s.studentName}`} onClose={close}>
    {legacyParent&&<Notice><p>这份作业之前按整题评分。要按小问给分，请选择“按当前题目重新人工评分”。原评分不会自动拆分，仍可在“修订记录”查看。</p>{restartError?<p>{restartError}请先到作业设置核对并保存。</p>:<button disabled={busy} onClick={()=>void restart()}>按当前题目重新人工评分</button>}</Notice>}
    <div className="form-grid"><label className="wide">题目<select aria-label="选择题目" value={key} onChange={e=>setKey(e.target.value)}>{rows.map(r=><option value={r.key} key={r.key}>{r.key}{r.deduction?`（扣 ${r.deduction}）`:r.deduction===null?'（待核对）':''}</option>)}</select></label>
      <label>判定<select aria-label="评分判定" value={selected} onChange={e=>state(e.target.value)}><option value="correct">{q.optionalFeedback?'选做 · 不扣分，可备注':q.type==='completion_only'?'已完成':'正确 / 等价解'}</option>{q.type==='graded'&&!q.optionalFeedback&&<option value="error">做错 / 未完成</option>}<option value="missing">未做</option><option value="not_found">{q.optionalFeedback?'没找到作答，跳过':'没找到作答，暂按漏做处理'}</option><option value="uncertain">需核对</option></select></label>
      {config.policy==='linear-algebra-1.1'&&selected==='error'?<label>错误处数<input aria-label="错误处数" type="number" min={1} max={countLimit} value={row.errorCount??1} onChange={e=>{const count=Math.max(1,Math.min(countLimit,Number(e.target.value)||1));patch({errorCount:count,deduction:suggestedDeduction(config,q,row.recognition,row.verdict,count)});}}/></label>:<label>扣分<input aria-label="扣分" type="number" min={0} max={config.total} step="0.1" disabled={!!config.policy||selected!=='error'} value={row.deduction??''} onChange={e=>patch({deduction:e.target.value===''?null:Number(e.target.value)})}/></label>}
      {selected==='correct'?<label className="wide">助教备注（不扣分）<textarea aria-label="助教备注（不扣分）" rows={2} maxLength={2000} value={row.teacherNote??''} onChange={e=>change(rows.map((r,i)=>i===index?{...r,teacherNote:e.target.value,...(q.optionalFeedback&&!r.needsReview?{reviewed:true}:{})}:r))}/></label>:q.optionalFeedback?null:<ReasonField key={key} compact student={s} submissions={submissions} q={q} row={row} disabled={busy} onChange={reason=>change(rows.map(r=>r===row?{...r,reason}:r))}/>}
      <label>作答在原稿的第几页（可选）<PagesInput key={key} value={row.pages} max={file.pages??1} onChange={pages=>patch({pages})}/></label><div className="current-deduction">本题扣分 <strong>{row.deduction??'待核对'}</strong></div>
    </div>
    <div className="editor-secondary">{config.policy==='linear-algebra-2'&&<button onClick={()=>patch({reviewed:true,needsReview:false,reviewReason:''})}>已核对这一项</button>}<a className="text-button" href={`${contentUrl(s.fileId)}#page=${row.pages[0]??1}`} target="_blank" rel="noreferrer">查看原稿<ExternalLink size={13}/></a><button className="text-button" onClick={()=>change(rows.map(r=>r.recognition==='uncertain'?{...r,recognition:'found',verdict:r.type==='completion_only'?'completed':'correct',deduction:0,reason:'',reviewed:true,needsReview:false}:r))}>把所有“需核对”项改为不扣分</button></div>
    {error&&<Notice tone="danger">{error}</Notice>}<div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={busy} onClick={()=>void save()}>保存评分</button></div>
  </Modal>;
}

function PagesInput({value,max,onChange}:{value:number[];max:number;onChange:(v:number[])=>void}) {
  const [text,setText]=useState(value.join(', '));
  return <input aria-label="作答页码" value={text} placeholder="例如 2,3" onChange={e=>setText(e.target.value)} onBlur={()=>{const pages=text.split(/[,，、\s]+/).filter(Boolean).map(Number);if(pages.some(p=>!Number.isInteger(p)||p<1||p>max)){window.alert(`请填写 1～${max} 的页码`);setText(value.join(', '));return;}const result=[...new Set(pages)];if(result.join(',')!==value.join(','))onChange(result);}}/>;
}
function IdentityModal({s,onClose,onSaved}:{s:Submission;onClose:()=>void;onSaved:(s:Submission)=>Promise<void>}) {
  const [name,setName]=useState(s.studentName);const [id,setId]=useState(s.studentId);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const dirty=name!==s.studentName||id!==s.studentId;useBeforeUnload(dirty);
  function close(){if(!dirty||window.confirm('放弃尚未保存的姓名或学号修改？'))onClose();}
  return <Modal title="修改姓名与学号" onClose={close}><form noValidate onSubmit={e=>{e.preventDefault();if(!name.trim()){setError('请填写姓名。');return;}if(id.trim()!==s.studentId&&id.trim()!==''&&!/^\d{10}$/.test(id.trim())){setError('学号可以留空。填写时请输入 10 位数字，开头的 0 会保留。');return;}setBusy(true);setError('');void api<Submission>(`/submissions/${s.id}/identity`,'PATCH',{studentName:name,studentId:id,revision:s.revision}).then(onSaved).catch(e=>setError(e instanceof Error?e.message:'学生信息保存失败，请重试。')).finally(()=>setBusy(false));}}><label>姓名<input required value={name} maxLength={200} onChange={e=>setName(e.target.value)}/></label><label>学号<input aria-describedby="identity-id-help" type="text" inputMode="numeric" maxLength={10} value={id} onChange={e=>setId(e.target.value)}/></label><p id="identity-id-help" className="subtle">填写 10 位数字或留空，开头的 0 会保留。修改仅用于本机管理，不会额外发送给 AI。{s.studentId&&!/^\d{10}$/.test(s.studentId)?'已保留原来的学号。要修改，请填写 10 位数字或清空此栏。':''}</p>{error&&<div role="alert"><Notice tone="danger">{error}</Notice></div>}<div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={busy}>{busy?'保存中…':'保存'}</button></div></form></Modal>;
}
function ReportModal({s,onClose,onSaved}:{s:Submission;file:StoredFile;onClose:()=>void;onSaved:(s:Submission)=>Promise<void>}) {
  const auto=reportFor(s);const [text,setText]=useState(s.manualReport);const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [dirty,setDirty]=useState(false);useBeforeUnload(dirty);
  function close(){if(!dirty||window.confirm('放弃未保存的报告修改？'))onClose();}
  async function save(){setBusy(true);try{const saved=await api<Submission>(`/submissions/${s.id}/review`,'PUT',{revision:s.revision,rows:s.review??s.grade!.rows,manualReport:text,reportBase:auto,confirm:false});await onSaved(saved);}catch(e){setError(e instanceof Error?e.message:'保存失败');}finally{setBusy(false);}}
  return <Modal title={`报告 · ${s.studentName}`} onClose={close}><pre className="report-text">{auto}</pre><label>补充报告<textarea aria-label="补充报告" rows={5} value={text} disabled={s.status==='confirmed'} onChange={e=>{setText(e.target.value);setDirty(true);}}/></label>{s.status==='confirmed'&&<p className="subtle">成绩已确认。要编辑补充报告，请先点击分数，确认重新审核。</p>}{s.manualReport&&s.reportBase!==auto&&<Notice>评分已改变，请检查补充报告是否也需要更新。</Notice>}{error&&<Notice tone="danger">{error}</Notice>}<div className="modal-actions"><button onClick={close}>关闭</button>{s.status!=='confirmed'&&<button className="primary" disabled={busy} onClick={()=>void save()}>保存报告</button>}</div></Modal>;
}
