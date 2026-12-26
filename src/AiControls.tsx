import {failureReason} from './gradingFailure';

import {explain} from './messages';
import {useEffect,useRef,useState} from 'react';
import type {Assignment,Submission,StoredFile} from '../shared/domain';
import {GRADING_GUIDANCE_LIMIT,questionKey} from '../shared/domain';
import type {AiBatch,AiCall,ProviderId,ProviderStatus,FileCheck,CheckResult} from '../shared/ai';
import {unitConfig} from '../shared/units';
import {api} from './api';
import {Modal,Notice} from './components';
import {aiSelectionReason,hasFormalResult,type RemovedSelection} from '../shared/submission-state';
import {aiActionBlockers,gradingBlockers} from '../shared/ai-readiness';

export function AiControls({assignment,courseGuidance,submissions,files,selectedIds,removedSelections,regradeTargetId,onCloseRegrade,onRetrySubmission,onExclude,onRefresh,onSetup}:{assignment:Assignment;courseGuidance:string;submissions:Submission[];files:StoredFile[];selectedIds:string[];removedSelections:RemovedSelection[];regradeTargetId:string|null;onCloseRegrade:()=>void;onRetrySubmission:(id:string)=>void;onExclude:(ids:string[])=>void;onRefresh:()=>Promise<void>;onSetup:()=>void}){
  const [open,setOpen]=useState(false),[providers,setProviders]=useState<ProviderStatus[]>([]),[provider,setProvider]=useState<ProviderId>('deepseek');
  const [maxOutput,setMaxOutput]=useState<number|undefined>();const current=providers.find(p=>p.id===provider),outputLimit=maxOutput??current?.defaultMaxOutputTokens??16384;
  const [consent,setConsent]=useState(false),[deidentified,setDeidentified]=useState(false),[unitsConfirmed,setUnitsConfirmed]=useState(false);
  const [per,setPer]=useState(.5),[total,setTotal]=useState(2),[regrade,setRegrade]=useState(false);
  const [regradeNote,setRegradeNote]=useState(''),[skipFor,setSkipFor]=useState<string|null>(null);
  const [checks,setChecks]=useState<Record<string,FileCheck&{context:string;revision:number}>>({}),[job,setJob]=useState<{id:string;context:string;revisions:Record<string,number>}|null>(null);
  const [overview,setOverview]=useState<{batches:AiBatch[];calls:AiCall[]}>({batches:[],calls:[]});
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const ids=regradeTargetId?[regradeTargetId]:selectedIds,selected=ids.map(id=>submissions.find(s=>s.id===id)).filter((s):s is Submission=>!!s);
  const note=regrade?regradeNote.trim():'';
  const context=JSON.stringify({assignment:assignment.id,version:assignment.version,config:assignment.config,courseGuidance,assignmentGuidance:assignment.aiGradingInstructions,references:files.filter(f=>f.kind!=='student'),provider,outputLimit,regrade,note});
  const live=useRef(context);live.current=context;
  const targets=JSON.stringify([context,selected.map(s=>[s.id,s.revision,s.status,s.fileId])]);
  const skipQuickCheck=skipFor===targets;
  useEffect(()=>{setConsent(false);setDeidentified(false);setUnitsConfirmed(false);setSkipFor(null);},[targets]);
  useEffect(()=>{if(regradeTargetId){setRegradeNote('');setSkipFor(null);setRegrade(true);setOpen(true);}},[regradeTargetId]);
  const checkFor=(s:Submission)=>{const c=checks[s.id];return c?.context===context&&c.revision===s.revision?c:undefined;};
  const results=selected.map(s=>checkFor(s)),blocked=selected.filter(s=>checkFor(s)?.state==='blocked'),passed=results.filter(c=>c?.state==='ready').length;
  const startReasons=aiActionBlockers({assignment,files,ids,submissions,provider:current,batches:overview.batches,regrade,consent,deidentified,unitsConfirmed,busy,per,total});
  if(!skipQuickCheck&&(passed!==ids.length||!ids.length))startReasons.push({code:'check',message:blocked.length?'有文件无法批改。请先把这些文件移出本次名单，再开始批改。':'请先点击“快速检查”。如果决定跳过，请先勾选风险确认框。'});
  const rules=gradingBlockers(assignment,files);let units:string[]=[];try{units=unitConfig(assignment.config).questions.map(questionKey);}catch{/* Shared blockers explain missing rules. */}
  const reload=async()=>setOverview(await api('/assignments/'+assignment.id+'/ai'));
  useEffect(()=>{
    if(!open)return;let active=true;void api<ProviderStatus[]>('/ai/providers').then(p=>{if(active)setProviders(p);}).catch(e=>{if(active)setError(e instanceof Error?e.message:String(e));});
    let timer:number;
    async function sync(){
      try{if(!document.hidden)await Promise.all([reload(),onRefresh()])}
      catch(e){if(active)setError(e instanceof Error?e.message:String(e))}
      if(active)timer=window.setTimeout(sync,2000);
    }
    void sync();return()=>{active=false;window.clearTimeout(timer)};

  },[open,assignment.id,onRefresh]);
  useEffect(()=>{
    if(!open||!job)return;let active=true;
    const poll=async()=>{try{const r=await api<CheckResult>('/assignments/'+assignment.id+'/ai/check/'+job.id);if(!active||live.current!==job.context)return;setChecks(old=>({...old,...Object.fromEntries(r.items.map(i=>[i.submissionId,{...i,context:job.context,revision:job.revisions[i.submissionId]}]))}));if(r.done)setJob(null);}catch(e){if(active){setError(e instanceof Error?e.message:String(e));setJob(null);}}};
    let t:number;async function tick(){if(!document.hidden)await poll();if(active)t=window.setTimeout(tick,400)}
    void tick();return()=>{active=false;window.clearTimeout(t);};
  },[open,job,assignment.id]);
  async function act(action:()=>Promise<void>){setBusy(true);setError('');setMessage('');try{await action();}catch(e){setError(e instanceof Error?e.message:'操作失败');await onRefresh().catch(()=>{});}finally{setBusy(false);}}
  const checkGeneration=useRef(0)
  const [startingCheck,setStartingCheck]=useState(false)
  async function check(){
    const generation=++checkGeneration.current
    setStartingCheck(true);setError('');setMessage('')
    try{const requested=context,revisions=Object.fromEntries(selected.map(s=>[s.id,s.revision]));const result=await api<CheckResult>('/assignments/'+assignment.id+'/ai/check','POST',{ids,expectedVersion:assignment.version,provider,maxOutputTokens:outputLimit,regrade,regradeNote:note||undefined});if(generation===checkGeneration.current&&live.current===requested){setChecks(old=>({...old,...Object.fromEntries(result.items.map(i=>[i.submissionId,{...i,context:requested,revision:revisions[i.submissionId]}]))}));setJob({id:result.id,context:requested,revisions});}}
    catch(e){if(generation===checkGeneration.current)setError(e instanceof Error?e.message:'快速检查没有完成。')}
    finally{if(generation===checkGeneration.current)setStartingCheck(false)}
  }
  async function control(id:string,action:'pause'|'resume'|'cancel'){if(action==='resume'&&!window.confirm('继续批改这批作业吗？后续调用仍按原预算执行，可能产生费用。'))return;await act(async()=>{await api('/ai/batches/'+id+'/control','POST',{action});await reload();await onRefresh();});}
  async function start(){
    if(skipQuickCheck){checkGeneration.current++;setStartingCheck(false);setJob(null);setChecks({})}
    setSkipFor(null);
    await act(async()=>{
      await api('/assignments/'+assignment.id+'/ai/queue','POST',{
        ids,provider,expectedVersion:assignment.version,maxOutputTokens:outputLimit,regrade,regradeNote:note||undefined,
        consent,deidentified,unitsConfirmed,perSubmissionBudget:per,totalBudget:total,requestId:crypto.randomUUID(),
        ...(skipQuickCheck?{skipQuickCheck:true}:{checkTokens:Object.fromEntries(selected.map(s=>[s.id,checkFor(s)!.token]))}),
      });
      setRegradeNote('');setMessage('已将所选作业加入批改队列。关闭窗口后可在学生姓名旁查看进度。');await reload();await onRefresh();
    });
  }
  function close(){setOpen(false);setRegradeNote('');setSkipFor(null);setConsent(false);setDeidentified(false);setUnitsConfirmed(false);onCloseRegrade();}
  return <><button disabled={assignment.archived} onClick={()=>{setRegrade(false);setRegradeNote('');setSkipFor(null);setOpen(true);}}>AI 批改{selectedIds.length?'（'+selectedIds.length+'）':''}</button>{open&&<Modal title={regradeTargetId?'重新 AI 批改':'AI 批改'} onClose={close}>
    {!regradeTargetId&&removedSelections.length>0&&<p className="subtle">已移除：{removedSelections.map(r=>r.name+'（'+r.reason+'）').join('；')}</p>}
    <details className="quiet-details" open><summary>本次已选 {ids.length} 份作业</summary><div className="selected-submissions">{selected.map(s=>{const c=checkFor(s);return <p key={s.id}><strong>{s.studentName}</strong> · {s.studentId||'未填学号'}<br/><span className="subtle">{files.find(f=>f.id===s.fileId)?.name??'文件已删除'}</span><br/><span className={c?.state==='blocked'?'danger-text':''}>{c?.state==='blocked'?'无法批改：':''}{explain(c?.message??'待检查')}</span>{!regradeTargetId&&<button className="text-button" onClick={()=>onExclude([s.id])}>从本次名单移除</button>}</p>;})}</div></details>
    {blocked.length>0&&!regradeTargetId&&<button onClick={()=>onExclude(blocked.map(s=>s.id))}>移出无法批改的作业（{blocked.length}）</button>}
    {results.some(Boolean)&&<p role="status">已检查 {results.filter(c=>c&&c.state!=='checking').length}/{ids.length} 份，可批改 {passed} 份</p>}

    <div className="form-grid"><label>服务<select aria-label="AI 服务" value={provider} onChange={e=>{setProvider(e.target.value as ProviderId);setMaxOutput(undefined);}}><option value="deepseek">DeepSeek</option><option value="qwen">Qwen</option></select></label><div><p>{current?.model??'正在读取配置…'}</p><p className="subtle">{current?.configured?'已配置密钥':'尚未配置密钥'}</p></div></div>
    <details className="quiet-details"><summary>如何启用 AI</summary><p>按《助教本地部署与使用指南》配置密钥并开启付费调用，再重启平台。</p><button disabled={busy||!current?.configured||!current.enabled} onClick={()=>{if(window.confirm('测试会向所选 AI 服务发送一张系统生成的图片，可能收费。继续吗？'))void act(async()=>{const r=await api<{message:string}>('/ai/providers/'+provider+'/test','POST',{consent:true});setMessage(explain(r.message));});}}>测试连接</button></details>
    <details className="quiet-details"><summary>核对计分题目（{units.length}）</summary><p>{units.join('；')}</p></details>
    {rules.length>0&&<Notice tone="danger">{!assignment.config.confirmed||!assignment.config.questions.length?'需先核对题目清单':rules[0].message} <button onClick={()=>{close();onSetup();}}>前往作业设置</button></Notice>}
    <div className="form-grid"><label>每份预算上限（元）<input aria-label="每份预算" type="number" min=".01" max="20" step=".01" value={per} onChange={e=>setPer(Number(e.target.value))}/></label><label>本批总预算（元）<input aria-label="批次预算" type="number" min=".01" max="200" step=".1" value={total} onChange={e=>setTotal(Number(e.target.value))}/></label></div>
    {regradeTargetId&&<p className="subtle">重新批改可能再次收费。请核对选中的作业和预算。</p>}
    <details className="quiet-details"><summary>批改选项 · 输出上限 {outputLimit}</summary><label>每次调用的输出上限（token，含模型思考）<select aria-label="输出额度" value={outputLimit} onChange={e=>setMaxOutput(Number(e.target.value))}>{[...new Set([8192,16384,32768,current?.defaultMaxOutputTokens??16384])].sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}</option>)}</select></label><label className="checkbox"><input type="checkbox" checked={regrade} disabled={!!regradeTargetId} onChange={e=>{setRegrade(e.target.checked);setRegradeNote('');}}/>不用已有结果，重新调用 AI 批改（会产生新费用）</label></details>
    {regrade&&<label>这次希望 AI 重点检查什么？（选填）<textarea rows={3} maxLength={GRADING_GUIDANCE_LIMIT} value={regradeNote} placeholder="例如，请重新核对第 3 题的另一种解法是否正确。" onChange={e=>setRegradeNote(e.target.value)}/></label>}
    <label className="checkbox"><input type="checkbox" checked={unitsConfirmed} onChange={e=>setUnitsConfirmed(e.target.checked)}/>已核对本次计分题目与扣分规则</label>
    <label className="checkbox"><input type="checkbox" checked={deidentified} onChange={e=>setDeidentified(e.target.checked)}/>我已从学生作业和参考材料的 PDF 中去除姓名、学号等身份信息</label>
    <label className="checkbox"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我同意将所选作业的页面图片、参考材料和评分规则发送给所选 AI 服务，并承担可能产生的费用</label>
    <p className="subtle">每次调用前，平台都会检查剩余预算。预计超出预算时会停止发送。实际费用以服务商账单为准。</p>
    {error&&<Notice tone="danger">{error}</Notice>}{message&&<Notice>{message}</Notice>}
    {startReasons.length>0&&!rules.length&&startReasons[0].code!=='consent'&&<p className="action-guidance" role="status" aria-label="开始批改前还需要做什么">{startReasons[0].message}</p>}
    <div className="modal-actions ai-grading-actions">
      <label className="checkbox"><input type="checkbox" checked={skipQuickCheck} onChange={e=>setSkipFor(e.target.checked?targets:null)}/>我选择跳过快速检查。我知道部分文件可能无法读取或批改，即使批改失败也可能收费。</label>
      <button onClick={close}>关闭</button><button disabled={busy||startingCheck||!!job&&job.context===context||!ids.length||rules.length>0} onClick={()=>void check()}>快速检查</button><button className="primary" disabled={startReasons.length>0} onClick={()=>void start()}>开始 AI 批改</button>
    </div>
    <details className="quiet-details"><summary>批次与费用</summary>{overview.batches.slice().reverse().map(b=><div className="history-item" key={b.id}><p>{b.provider==='deepseek'?'DeepSeek':'Qwen'} · {{running:'批改中',paused:'已暂停',cancelled:'已取消',completed:'已结束'}[b.status]} · 完成 {b.items.filter(i=>i.state==='completed').length}/{b.items.length}</p>{b.items.filter(i=>i.error).map(i=><p className="danger-text" key={i.submissionId}>{submissions.find(s=>s.id===i.submissionId)?.studentName??'该提交'}：{i.state==='failed'?failureReason(i,b.options.maxOutputTokens,overview.calls.filter(c=>c.batchId===b.id&&c.submissionId===i.submissionId&&c.status==='failed').at(-1)):explain(i.error)}{(()=>{const s=submissions.find(s=>s.id===i.submissionId);return s&&!hasFormalResult(s)&&!aiSelectionReason(s,true)?<button disabled={busy} onClick={()=>{setConsent(false);setDeidentified(false);setUnitsConfirmed(false);setRegradeNote('');setSkipFor(null);setRegrade(true);onRetrySubmission(s.id);}}>只重试这份作业…</button>:null;})()}</p>)}{['running','paused'].includes(b.status)&&<div className="toolbar"><button disabled={busy} onClick={()=>void control(b.id,b.status==='running'?'pause':'resume')}>{b.status==='running'?'暂停后续批改':'继续批次'}</button><button disabled={busy} onClick={()=>void control(b.id,'cancel')}>取消批次</button></div>}</div>)}{overview.calls.map(c=><p className="subtle" key={c.id}>{c.purpose==='explanation'?'扣分追问':c.purpose==='reference_parse'?'参考答案整理':c.purpose==='connection'?'服务连接测试':submissions.find(s=>s.id===c.submissionId)?.studentName??'已删除提交'} · {c.status==='failed'?'未完成':c.status==='success'?'已完成':'处理中'} · {c.estimatedCny===null?'用量待确认，暂留 ¥'+c.reservedCny.toFixed(4):'按用量估算 ¥'+c.estimatedCny.toFixed(4)}</p>)}</details>
  </Modal>}</>;
}
