import {explain} from './messages';
import {Fragment,useEffect,useMemo,useState} from 'react';
import {ZodError} from 'zod';
import {ChevronDown,Plus,Pencil,Trash2,Save} from 'lucide-react';
import {hasGradingMaterial,skippedOptional,blankQuestion,configSchema,questionKey,type Assignment,type Config,type Question,type StoredFile} from '../shared/domain';
import {courseQuestion} from '../shared/course';
import {childrenOf,withChildren,reconcileQuestions,splitUnits} from '../shared/questions';
import {GRADING_GUIDANCE_LIMIT} from '../shared/domain';
import {api} from './api';
import {FilesPanel} from './FilesPanel';
import {Modal,Notice,useBeforeUnload} from './components';
import {ReferenceAssistant,ReferenceSources} from './ReferenceTools';
import {checkLabel,optionalKey,optionalPlan,optionalQuestion} from '../shared/optional';
import {ReferenceReview,type ImportResult} from './ReferenceReview';

export function ConfigEditor({assignment,files,onSaved,onDirty}:{assignment:Assignment;files:StoredFile[];onSaved:()=>Promise<void>;onDirty:(v:boolean)=>void}){
  const [draft,setDraft]=useState(structuredClone(assignment)),[dirty,setDirty]=useState(false);
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [warnings,setWarnings]=useState<string[]>([]),[editing,setEditing]=useState<{index:number;q:Question}|null>(null);
  const [review,setReview]=useState<ImportResult|null>(null),[replaceContent,setReplaceContent]=useState<Set<string>>(new Set());
  const [method,setMethod]=useState<'auto'|'text'|'ai'>('ai'),[helperBusy,setHelperBusy]=useState(false),[modalDirty,setModalDirty]=useState(false);
  const [expanded,setExpanded]=useState<Set<string>>(new Set()),[prepared,setPrepared]=useState({scope:assignment.scope,text:assignment.config.sourceText??''});
  useBeforeUnload(dirty||modalDirty||helperBusy||!!review);
  useEffect(()=>onDirty(dirty||modalDirty||helperBusy||!!review),[dirty,modalDirty,helperBusy,review,onDirty]);
  function change(next:Assignment){setDraft(next);setDirty(true);onDirty(true);setMessage('');}
  const proposed=useMemo(()=>{
    const {chosen}=optionalPlan(draft.config.questions,draft.aiGradingInstructions);
    return draft.config.questions.filter(q=>!q.optionalFeedback&&chosen.has(optionalKey(q)));
  },[draft.config.questions,draft.aiGradingInstructions]);
  const [dismissed,setDismissed]=useState('');
  const proposedActive=proposed.filter(hasGradingMaterial);
  const proposedSkipped=proposed.filter(q=>!hasGradingMaterial(q));
  const proposalId=JSON.stringify([draft.aiGradingInstructions,proposedActive.map(questionKey),proposedSkipped.map(questionKey)]);
  const skipped=draft.config.questions.filter(skippedOptional);
  const activeCount=draft.config.questions.length-skipped.length;
  const optionalCount=draft.config.questions.filter(q=>q.optionalFeedback).length-skipped.length;
  function applyExisting(){
    const selected=new Set(proposed);
    const questions=draft.config.questions.map(q=>selected.has(q)?optionalQuestion(q):q);
    change({...draft,config:{...draft.config,confirmed:false,questions}});
    setMessage('已将 '+selected.size+' 道题设为选做。请点击“保存设置”。');
  }
  function closeEditing(){setEditing(null);setModalDirty(false);}
  function reviewCandidate(result:ImportResult){
    const {chosen,pending}=optionalPlan(result.config.questions,draft.aiGradingInstructions);
    setWarnings(result.warnings);
    setReplaceContent(chosen);
    setReview({...result,optionalKeys:chosen,optionalPending:pending});
  }
  async function generate(uploaded?:StoredFile[]){
    setBusy(true);setError('');
    try{const result=await api<ImportResult>(`/assignments/${assignment.id}/prepare`,'POST',{scope:draft.scope,sourceText:draft.config.sourceText??'',strategy:method==='ai'?'auto':method});setWarnings(result.warnings);
      if(!result.config.questions.length){setMessage('没找到题目。请查看下方提醒，补充小节和题号后再整理，也可以手动添加题目。已上传的文件不用再传。');return;}
      reviewCandidate({...result,uploadedIds:uploaded?.map(f=>f.id)});
    }catch(e){setError(e instanceof Error?e.message:'整理失败，请重试。');}finally{setBusy(false);}
  }
  function keep(){setReview(null);setPrepared({scope:draft.scope,text:draft.config.sourceText??''});setMessage('题目清单没有改变，已上传的 PDF 也已保留。');}
  async function save(){
    if(!draft.title.trim()){setError('请填写作业名称。');return;}setBusy(true);setError('');
    try{if(prepared.text!==(draft.config.sourceText??'')){await generate();return;}
      const config={...draft.config,confirmed:activeCount>0};configSchema.parse(config);
      await api(`/assignments/${assignment.id}`,'PUT',{title:draft.title,description:draft.description,aiGradingInstructions:draft.aiGradingInstructions??'',scope:draft.scope,config,version:assignment.version,regradeUnconfirmed:false});setDirty(false);onDirty(false);await onSaved();setMessage('已保存到本机。');
    }catch(e){setError(e instanceof ZodError?[...new Set(e.issues.map(i=>/[\u4e00-\u9fff]/.test(i.message)?i.message:'保存失败。请检查题目和分值设置。'))].join('；'):e instanceof Error?e.message:'保存失败');}finally{setBusy(false);}
  }
  return <div className="setup-page">
    {error&&<Notice tone="danger">{error}</Notice>}
    <div className="settings-section"><div className="section-heading"><h2>作业信息</h2><button type="button" className="jump" onClick={()=>{const target=document.querySelector<HTMLDetailsElement>('.reference-workflow');if(target){target.open=true;target.scrollIntoView({block:'start'})}}}>整理参考答案 ↓</button><button className="primary" aria-describedby={dirty||busy||helperBusy?'settings-save-help':undefined} disabled={busy||helperBusy} onClick={()=>void save()}><Save size={15}/>{busy?'处理中…':'保存设置'}{dirty?' *':''}</button></div>
      {(dirty||busy||helperBusy)&&<p id="settings-save-help" className={'settings-save-state'+(dirty?' unsaved':'')} role="status">{busy||helperBusy?'正在处理。请等当前操作完成后再保存。':dirty?'修改还没保存。请点击“保存设置”。':'当前题目和规则已保存到本机。'}</p>}
      <div className="form-grid"><label>作业名称<input disabled={busy||helperBusy} value={draft.title} maxLength={200} onChange={e=>change({...draft,title:e.target.value})}/></label><label>作业范围<input disabled={busy||helperBusy} maxLength={2000} placeholder="例如 1.1-1.3 或补充章第 1 至 4 节" value={draft.scope} onChange={e=>change({...draft,scope:e.target.value,config:{...draft.config,confirmed:false}})}/></label></div>
      <label style={{marginTop:16}}><span>本次作业补充说明<span className="subtle">（AI 整理参考答案和批改前都会阅读）</span></span><textarea placeholder="例如，6.3 小节全部选做，6.4 小节第 12、18、24 题选做。" rows={3} maxLength={GRADING_GUIDANCE_LIMIT} disabled={busy||helperBusy} value={draft.aiGradingInstructions??''} onChange={e=>{setDismissed('');change({...draft,aiGradingInstructions:e.target.value})}}/></label>
      {proposed.length>0&&(dismissed===proposalId?
        <button type="button" className="text-button" onClick={()=>setDismissed('')}>重新查看选做建议</button>:
        <div className="optional-preview" aria-label="已有清单选做建议">
          <p>清单中有 {proposed.length} 道题符合选做说明</p>
          {!!proposedActive.length&&<div><strong>只纠错</strong>{proposedActive.map(q=><span key={optionalKey(q)}>{questionKey(q)}</span>)}</div>}
          {!!proposedSkipped.length&&<div><strong>仅有题号，跳过</strong>{proposedSkipped.map(q=><span key={optionalKey(q)}>{questionKey(q)}</span>)}</div>}
          <div className="optional-actions">
            <button type="button" className="text-button" disabled={busy||helperBusy||assignment.archived}
              onClick={applyExisting}>将这 {proposed.length} 题设为选做</button>
            <button type="button" onClick={()=>setDismissed(proposalId)}>取消</button>
          </div>
        </div>)}
    </div>
    <FilesPanel assignmentId={assignment.id} files={files} onRefresh={onSaved} onUploaded={async()=>{await onSaved();setMessage('文件已上传。请在“整理参考答案”里选择文件和整理方式。上传后不会自动开始整理。');}} disabled={assignment.archived||busy||helperBusy}/>
    <section className="settings-section"><div className="section-heading"><h2>评分规则</h2></div><div className="rule-summary"><div><strong>10</strong><span>满分</span></div><div><strong>−0.2</strong><span>每漏做一项</span></div><div><strong>−0.1</strong><span>每做错一项</span></div></div><details className="quiet-details"><summary>判分原则</summary><p>判断题逐条计分。解答题默认按整题计分，只有设为独立计分的小问才分开扣分。解答题只要解法正确就给分。同一项不重复扣分。选做题未做跳过，做错只添加备注。必做题没找到作答时先按漏做处理，请对照原稿核实。已有成绩仍按原规则计算。</p></details></section>
    <section className="settings-section"><div className="section-heading"><h2>题目清单 <span className="count">{activeCount}</span></h2></div>
      {message&&<p className="save-message">{message}</p>}
      <details className="reference-step reference-workflow" open><summary>整理参考答案</summary><label>整理方式<select disabled={busy||helperBusy} value={method} onChange={e=>setMethod(e.target.value as typeof method)}><option value="ai">AI 识别（可能收费）</option><option value="auto">免费自动整理</option><option value="text">按文字整理（免费）</option></select></label>
        {method!=='ai'&&<><p className="subtle">{method==='auto'?'如果题干是黑色、答案是红色，平台会按颜色区分。无法区分时，只按文字整理。':'只读取题号和文字，不用颜色区分题干和答案。'}文件只在本机处理，不会发给 AI。整理后请核对结果。</p><button title="重新读取已上传参考材料，不需要重复上传；检查后采用并保存" disabled={busy||helperBusy} onClick={()=>void generate()}>整理题目清单</button></>}
        <div hidden={method!=='ai'}><ReferenceAssistant active={method==='ai'} assignment={assignment} files={files} scope={draft.scope} instructions={draft.aiGradingInstructions??''} draftConfig={draft.config} onBusyChange={setHelperBusy} onCandidate={(config,w)=>{reviewCandidate({config,warnings:w,materialCounts:files.filter(f=>f.kind!=='student').map(f=>({fileId:f.id,name:f.name,questions:config.questions.filter(q=>q.referenceSources?.some(s=>s.fileId===f.id)).length}))});}}/></div>
      </details>
      <details className="reference-step"><summary>查看需要核对的题目{warnings.length>0?`（${warnings.length} 条提醒）`:''}</summary>{warnings.length?warnings.map((w,i)=><p key={i}>{explain(w)}</p>):<p className="subtle">暂时没发现问题。请再对照原稿检查题号、题干、参考答案和图片。</p>}</details>
      {skipped.length>0&&<details className="reference-step optional-skipped">
        <summary>已跳过 {skipped.length} 道选做题（仅有题号）</summary>
        <p>这些题不参与批改。补录题干并保存后，即可按选做题纠错。</p>
        <div>{skipped.map(q=><button key={optionalKey(q)} className="text-button" type="button"
          onClick={()=>setEditing({index:draft.config.questions.indexOf(q),q:structuredClone(q)})}>{questionKey(q)} · 补录或调整</button>)}</div>
      </details>}
      <details className="question-disclosure reference-step"><summary>题目清单与扣分规则{optionalCount>0&&<span className="count">选做 {optionalCount} 题</span>}</summary>
        {activeCount>0&&<div className="question-table-scroll"><table className="question-table"><thead><tr><th>题目</th><th>检查方式</th><th>漏做<span className="wide-label">扣分</span></th><th>错误<span className="wide-label">扣分</span></th><th/></tr></thead><tbody>{draft.config.questions.map((q,i)=>{if(skippedOptional(q))return null;const key=questionKey(q);const children=childrenOf(q);return <Fragment key={key}><tr><td>{key}{children.length>0&&<button className="text-button child-disclosure" aria-label={`展开小问 ${key}`} aria-expanded={expanded.has(key)} onClick={()=>setExpanded(old=>{const next=new Set(old);next.has(key)?next.delete(key):next.add(key);return next;})}>{children.length}<span className="wide-label"> 小</span>问 · {splitUnits(q)?children.length:1} 单元 <ChevronDown size={13}/></button>}</td><td>{q.optionalFeedback?<strong className="optional-label">{checkLabel(q)}</strong>:checkLabel(q)}</td><td>{q.missingPenalty??'未设'}</td><td>{q.type==='completion_only'?'—':q.errorPenalty??'未设'}</td><td><div className="toolbar"><button className="icon-button" title={`调整 ${key}`} onClick={()=>setEditing({index:i,q:structuredClone(q)})}><Pencil size={14}/></button><button className="icon-button danger-text" title={`删除题目 ${key}`} onClick={()=>{if(window.confirm('删除这道大题和全部小问吗？点击“保存设置”后才会生效，已有成绩不变。'))change({...draft,config:{...draft.config,confirmed:false,questions:draft.config.questions.filter((_,j)=>j!==i)}});}}><Trash2 size={14}/></button></div></td></tr>{expanded.has(key)&&children.map(child=><tr className="child-question-row" key={child.id}><td>↳ {child.label}</td><td colSpan={3}>{child.confirmed===false?'待核对':splitUnits(q)?'单独计分':'随整题批改'}{!q.optionalFeedback&&splitUnits(q)&&child.missingPenalty!==undefined?' · 漏做 '+child.missingPenalty:''}{!q.optionalFeedback&&splitUnits(q)&&child.errorPenalty!==undefined?' · 错误 '+child.errorPenalty:''}</td><td><button className="text-button" onClick={()=>setEditing({index:i,q:structuredClone(q)})}>管理小问</button></td></tr>)}</Fragment>;})}</tbody></table></div>}
        <button className="text-button add-question" onClick={()=>setEditing({index:-1,q:courseQuestion({...blankQuestion(),number:'1'})})}><Plus size={14}/>添加题目</button>
        <label>补充题目或参考文字<textarea disabled={busy||helperBusy} rows={4} placeholder={'例如：\n1.1: 7,11,19,34,36'} value={draft.config.sourceText??''} onChange={e=>change({...draft,config:{...draft.config,sourceText:e.target.value,confirmed:false}})}/></label>
      </details>
    </section>
    {editing&&<QuestionModal q={editing.q} files={files} onDirty={setModalDirty} onClose={closeEditing} onSave={q=>{const questions=[...draft.config.questions];if(editing.index<0)questions.push(q);else questions[editing.index]=q;change({...draft,config:{...draft.config,questions,confirmed:false}});closeEditing();setMessage('题目已更新。请点击“保存设置”，把修改保存到本机。');}}/>}
    {review&&<ReferenceReview files={files} previous={draft.config} result={review} selected={replaceContent} onSelected={setReplaceContent} onKeep={keep} onApply={()=>{change({...draft,config:reconcileQuestions(draft.config,review.config,replaceContent)});setPrepared({scope:draft.scope,text:draft.config.sourceText??''});setReview(null);setMessage('已把整理结果加入清单。请核对后点击“保存设置”。');}}/>}
  </div>;
}

function QuestionModal({q:original,files,onSave,onClose,onDirty}:{q:Question;files:StoredFile[];onDirty:(v:boolean)=>void;onSave:(q:Question)=>void;onClose:()=>void}) {
  const [q,setQ]=useState(original);const [error,setError]=useState('');
  const [pendingSource,setPendingSource]=useState(false);const changed=JSON.stringify(q)!==JSON.stringify(original);
  useBeforeUnload(changed||pendingSource);useEffect(()=>onDirty(changed||pendingSource),[changed,pendingSource,onDirty]);
  useEffect(()=>{if(!pendingSource)setError('');},[pendingSource]);
  function close(){if((changed||pendingSource)&&!window.confirm('还没点击“应用调整”。放弃这次修改并关闭窗口吗？'))return;onClose();}
  const [parts,setParts]=useState(childrenOf(original).map(c=>c.label).join(', '));
  const children=childrenOf(q);const num=(v:string)=>v===''?null:Number(v);
  function updateChildren(next:ReturnType<typeof childrenOf>){setQ(withChildren(q,next));setParts(next.map(c=>c.label).join(', '));}
  function editContent(id:string,field:'prompt'|'answer',value:string){updateChildren(children.map(c=>{if(c.id!==id)return c;const next={...c,[field]:value,confirmed:false};return {...next,parseWarning:next.prompt?.trim()&&next.answer?.trim()?undefined:next.parseWarning};}));}
  function batchParts(value:string){
    setParts(value);const labels=value.split(/[,，、\s]+/).filter(Boolean);
    setQ(withChildren(q,labels.map(label=>children.find(c=>c.label===label)??{id:crypto.randomUUID(),label,confirmed:false})));
  }
  function move(index:number,offset:number){const next=[...children];[next[index],next[index+offset]]=[next[index+offset],next[index]];updateChildren(next);}
  return <Modal title="调整题目" onClose={close}><form onSubmit={e=>{
    e.preventDefault();if(pendingSource){setError('还没把选中的参考页用于本题。请先添加、更换或取消选择。');return;}if(!q.section.trim()||!q.number.trim()){setError('请填写小节和题号。题号可以是数字，也可以是“补充题1”这样的名称。');return;}
    const result=configSchema.safeParse({total:10,mode:'deduction',principles:'',questions:[q],confirmed:false});
    if(!result.success){setError(result.error.issues.map(i=>i.message).join('；'));return;}onSave(q);
  }}>
    <div className="form-grid">
      <label>小节<input required value={q.section} onChange={e=>setQ({...q,section:e.target.value})}/></label>
      <label>题组<input aria-label="题组" list="reference-groups" value={q.group??''} onChange={e=>setQ({...q,group:e.target.value.trim()||undefined})}/><datalist id="reference-groups"><option value="讲义题"/><option value="附加题"/></datalist></label><label>题号<input required value={q.number} onChange={e=>setQ({...q,number:e.target.value})}/></label>
      <label>检查方式<select aria-label="检查方式" value={q.optionalFeedback?'optional':q.type} onChange={e=>{
        if(e.target.value==='optional'){setQ(optionalQuestion(q));return;}
        const only=e.target.value==='completion_only';
        const previous=original.optionalFeedback?undefined:original;
        setQ({...q,optionalFeedback:undefined,type:only?'completion_only':'graded',typeConfirmed:true,
          required:previous?.required??true,missingPenalty:q.optionalFeedback?(previous?.missingPenalty??.2):q.missingPenalty,
          errorPenalty:only?0:previous?.type==='graded'?previous.errorPenalty:.1,
          partialCredit:only?'有实质作答即算完成。':'判断题判断正确即给分；解答题接受正确的不同解法。'});
      }}><option value="completion_only">仅检查完成</option><option value="graded">批改正确性</option><option value="optional">选做（只纠错，不扣分）</option></select></label>
      <label>题型<select value={q.kind??'solution'} onChange={e=>setQ({...q,kind:e.target.value as Question['kind']})}><option value="solution">解答题</option><option value="true_false">判断题</option></select></label>
      {q.kind!=='true_false'&&<label>解答题怎样计分<select value={q.unitMode??'whole'} onChange={e=>setQ({...q,unitMode:e.target.value as Question['unitMode']})}><option value="whole">按整题计分</option><option value="independent">每个小问单独计分</option></select></label>}
      <label>漏做扣分<input type="number" step="0.1" min={0} max={10} disabled={q.optionalFeedback} value={q.missingPenalty??''} onChange={e=>setQ({...q,missingPenalty:num(e.target.value)})}/></label>
      <label>每项做错扣几分<input type="number" step="0.1" min={0} max={10} disabled={q.optionalFeedback||q.type==='completion_only'} value={q.errorPenalty??''} onChange={e=>setQ({...q,errorPenalty:num(e.target.value)})}/></label>
    </div>
    {!q.part&&<section className="child-editor"><div className="section-heading"><h3>小问 <span className="count">{children.length}</span></h3><button type="button" onClick={()=>updateChildren([...children,{id:crypto.randomUUID(),label:String.fromCharCode(97+children.length),confirmed:false}])}>添加小问</button></div>
      <p className="subtle">{q.optionalFeedback?'未做跳过，做错只添加纠错备注。所有小问均不扣分。':splitUnits(q)?'每个小问单独计分。没有另设扣分值时，按大题的规则扣分。':'这些小问只用来说明题目结构，评分时按整题计算。'}</p>
      <details className="quiet-details"><summary>批量编辑小问编号</summary><label>命题 / 独立小问列表（可选）<input value={parts} placeholder="例如 a,b,c" onChange={e=>batchParts(e.target.value)}/></label></details>
      {children.map((child,i)=><div className="child-editor-item" key={child.id}>
        <div className="child-editor-head"><label>编号<input aria-label={'小问编号 '+(i+1)} value={child.label} onChange={e=>updateChildren(children.map(c=>c.id===child.id?{...c,label:e.target.value,confirmed:false}:c))}/></label>
          <label className="checkbox"><input type="checkbox" checked={child.confirmed!==false} onChange={e=>updateChildren(children.map(c=>c.id===child.id?{...c,confirmed:e.target.checked}:c))}/>已核对</label>
          <button type="button" aria-label={'上移小问 '+child.label} disabled={i===0} onClick={()=>move(i,-1)}>↑</button><button type="button" aria-label={'下移小问 '+child.label} disabled={i===children.length-1} onClick={()=>move(i,1)}>↓</button>
          <button type="button" className="text-button danger-text" onClick={()=>updateChildren(children.filter(c=>c.id!==child.id))}>删除小问 {child.label}</button></div>
        <details className="quiet-details"><summary>小问内容{splitUnits(q)?'和扣分设置':''}</summary>
          {child.parseWarning&&<Notice>{child.parseWarning}</Notice>}
          {child.sourceText&&<details className="quiet-details"><summary>从原稿提取的文字</summary><pre>{child.sourceText}</pre></details>}
          <label>小问题干（可选）<textarea aria-label="小问题干（可选）" rows={2} value={child.prompt??''} onChange={e=>editContent(child.id,'prompt',e.target.value)}/></label>
          <label>小问参考解（可选）<textarea aria-label="小问参考解（可选）" rows={3} value={child.answer??''} onChange={e=>editContent(child.id,'answer',e.target.value)}/></label>
          {!q.optionalFeedback&&splitUnits(q)&&<div className="form-grid">{(['missingPenalty','errorPenalty'] as const).map(field=><label key={field}>{field==='missingPenalty'?'小问漏做扣分':'小问错误扣分'}<input type="number" min="0" max="10" step=".1" placeholder={'继承 '+q[field]} value={child[field]??''} onChange={e=>updateChildren(children.map(c=>c.id===child.id?{...c,[field]:e.target.value===''?undefined:Number(e.target.value),confirmed:false}:c))}/></label>)}</div>}
        </details>
      </div>)}
      {children.length>0&&<label className="checkbox"><input type="checkbox" checked={children.every(c=>c.confirmed!==false)} onChange={e=>updateChildren(children.map(c=>({...c,confirmed:e.target.checked})))}/>已核对全部小问</label>}
    </section>}
    {q.part&&<p className="subtle">保留原有小问记录：{q.part}。新增小问请在所属大题下管理。</p>}
    {q.typeConfirmed===false&&<label className="checkbox"><input type="checkbox" checked={false} onChange={()=>setQ({...q,typeConfirmed:true})}/>我已对照原稿，确认本题的检查方式</label>}
    {q.classificationEvidence&&<p>检查方式依据：{q.classificationEvidence}</p>}{q.sourceExcerpt&&<details><summary>判断检查方式时依据的原文</summary><p>{q.sourceExcerpt}</p></details>}
    {q.parseWarning&&<Notice>{q.parseWarning}</Notice>}
    {q.referenceExcerpt&&<details className="quiet-details"><summary>尚未分到题干或答案的文字</summary><pre>{q.referenceExcerpt}</pre></details>}
    <ReferenceSources value={q.referenceSources} files={files} section={q.section} onPendingChange={setPendingSource} onChange={referenceSources=>setQ({...q,referenceSources})}/>
    <label>特殊说明<textarea aria-label="特殊说明" rows={2} value={q.notes} onChange={e=>setQ({...q,notes:e.target.value})}/></label><details className="quiet-details" open={skippedOptional(original)||undefined}><summary>题干与参考解</summary><label>题干<textarea aria-label="题干" rows={3} value={q.prompt} onChange={e=>setQ({...q,prompt:e.target.value})}/></label><label>参考解<textarea aria-label="参考解" rows={4} value={q.answer} onChange={e=>setQ({...q,answer:e.target.value})}/></label></details>
    {skippedOptional(q)&&<Notice>这道选做题仅有题号，保存后会跳过批改。可在上方补录题干。</Notice>}
    <p className="subtle">点击“应用调整”后，请回到作业设置页，再点击“保存设置”。</p>{error&&<Notice tone="danger">{error}</Notice>}<div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="primary">应用调整</button></div>
  </form></Modal>;
}
