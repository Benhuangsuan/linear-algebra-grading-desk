import {targetsFor} from './reviewPlan';
import {reviewPair,useReviewWarmup} from './reviewCache';
import {useEffect,useState} from 'react';
import {ChevronDown,PanelLeft,RotateCcw,BookOpen,CircleHelp} from 'lucide-react';
import {skippedOptional,type Assignment,type StoredFile,type Submission} from '../shared/domain';
import {collectQuestions,eligible,latestPapers,passes,planEdit,type Edit,type ViewMode,type Group,type Person,type UndoInfo} from '../shared/by-question';
import {api} from './api';
import {SideReview} from './SideReview';
import {Modal,Notice,useBeforeUnload} from './components';
import './QuestionDesk.css';

type Props={assignment:Assignment;files:StoredFile[];submissions:Submission[];onRefresh:(saved?:Submission)=>Promise<void>};
type Batch={group:Group;people:Person[]};
type Reader={start:Submission;item:string;group:string;queue:string[]};
const msg=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请重试。';
const pct=(g:Group)=>Number((g.count/g.total*100).toFixed(1))+'%';
const amount=(value:number|null)=>value===null?'待核对':value?'−'+value:'不扣分';
const state=(p:Person)=>p.waived?'已撤销':p.pending?'待复核':p.s.status==='confirmed'?'已确认':'已复核';
const editable=(p:Person)=>p.s.status==='review'&&p.row.deduction!==null&&p.row.recognition!=='uncertain'&&p.row.verdict!=='uncertain';

export function QuestionDesk({assignment,files,submissions,onRefresh}:Props){
  const [help,setHelp]=useState(false);
  const [prompt,setPrompt]=useState<Group>();
  const hasOptional=assignment.config.questions.some(q=>q.optionalFeedback&&!skippedOptional(q))||submissions.some(s=>s.grade?.config.questions.some(q=>q.optionalFeedback));
  const [mode,setMode]=useState<ViewMode>(()=>{
    if(!hasOptional)return 'ai';
    const papers=latestPapers(submissions,'ai');
    return !collectQuestions(papers,'ai').length&&collectQuestions(papers,'optional').length?'optional':'ai';
  });
  const [threshold,setThreshold]=useState(-1);
  const [open,setOpen]=useState('');
  const [filter,setFilter]=useState(0);
  const [selected,setSelected]=useState<Map<string,number>>(new Map());
  const [batch,setBatch]=useState<Batch>();
  const [reader,setReader]=useState<Reader>();
  const [undo,setUndo]=useState<UndoInfo|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [feedback,setFeedback]=useState('');
  const path='/assignments/'+assignment.id+'/question-batch';
  const ai=mode!=='final',optional=mode==='optional';
  const papers=latestPapers(submissions,mode);
  const groups=collectQuestions(papers,mode);
  const shown=groups.filter(g=>passes(g,threshold));
  const duplicates=submissions.filter(s=>eligible(s,mode)).length-papers.length;
  const target=shown.find(g=>g.id===open)??shown[0];
  const upcoming=target?.people.filter(p=>{
    if(open!==target.id||!filter)return ai||!p.noteOnly||!target.count;
    if(optional)return filter===1?p.pending:filter===2?!p.pending:!p.noteOnly;
    if(!ai)return filter===1?p.noteOnly:true;
    return filter===1?p.noteOnly:filter===2?p.pending:p.waived;
  });
  useReviewWarmup(reader?[]:[
    ...reviewPair(upcoming?.[0]?.s,upcoming?.[1]?.s,files,target?.key),
    ...targetsFor(upcoming?.[0]?.s,files,target?.key).slice(1),
    ...(upcoming??[]).slice(2,4).flatMap(p=>targetsFor(p.s,files,target?.key).slice(0,1))
  ]);
  const versions=new Set(groups.map(g=>g.version)).size;
  useEffect(()=>{
    let active=true;
    if(ai)void api<UndoInfo|null>(path).then(x=>{if(active)setUndo(x)}).catch(e=>{if(active)setError(msg(e))});
    return ()=>{active=false};
  },[path,ai,submissions]);
  function reset(id=''){
    setFeedback('');setOpen(id);setFilter(0);setSelected(new Map());setError('');
  }
  function showReader(g:Group,people:Person[],first:Person){
    setReader({start:first.s,item:g.key,group:g.id,queue:people.map(p=>p.s.id)});
  }
  async function finished(u:UndoInfo|null,notice:string){
    setBatch(undefined);setUndo(u);setSelected(new Map());setFeedback(notice);setError('');
    try{await onRefresh()}catch{setError('修改已保存，刷新列表失败，请重新加载。')}
  }
  async function revert(){
    if(!undo?.valid||busy||!window.confirm('撤销 '+undo.key+' 最近一次批量修改？将恢复 '+undo.count+' 人的本题评分和备注。'))return;
    setBusy(true);
    try{await api(path+'/undo','POST',{id:undo.id});await finished(null,'已恢复 '+undo.count+' 人的评分和备注。')}
    catch(e){setError(msg(e));await onRefresh().catch(()=>{})}
    finally{setBusy(false)}
  }
  return <section className="qd" aria-label="按题复核">
    {duplicates>0&&<Notice>同学号重复提交已合并 {duplicates} 份，按上传顺序取最后一份。</Notice>}
    {error&&<Notice tone="danger">{error}</Notice>}
    {(feedback||ai&&undo&&!assignment.archived)&&<div className="qd-history" role="status">
      <span>{ai&&undo?undo.key+'　':''}{ai&&undo&&!undo.valid?'记录已更新，无法撤销最近一批修改。':feedback||('已批量修改 '+undo?.count+' 人')}</span>
      {ai&&undo?.valid&&!assignment.archived&&<button className="text-button" disabled={busy} onClick={()=>void revert()}><RotateCcw size={16}/>撤销最近一批</button>}
    </div>}
    <div className={'submission-list qd-table '+(optional?'qd-optional':ai?'':'qd-final')}>
      <div className="refine qd-bar">
        <div className="quick" role="group" aria-label="统计依据">
          <button aria-pressed={mode==='ai'} onClick={()=>{if(mode!=='ai'){setMode('ai');if(optional)setThreshold(-1);reset()}}}>AI 建议扣分</button>
          {(hasOptional||optional)&&<button aria-pressed={optional} onClick={()=>{if(!optional){setMode('optional');setThreshold(-1);reset()}}}>选做题纠错</button>}
          <button aria-pressed={!ai} onClick={()=>{if(ai){setMode('final');if(optional)setThreshold(-1);reset()}}}>确认后扣分</button>
        </div>
        <div className="qd-controls">
          <label>{optional?'纠错占比':'扣分占比'}<select className="inline-select" aria-label={optional?'纠错人数占比':'扣分人数占比'} value={threshold} onChange={e=>{setThreshold(Number(e.target.value));reset()}}>
            <option value="-1">不限比例</option>
            <option value="0">至少 1 人{optional?'需纠错':'扣分'}</option>
            {[5,10,15,20,25,30,40,50,60,70,80,90,100].map(n=><option key={n} value={n}>至少 {n}%</option>)}
          </select></label>
          <button className="icon-button" aria-label="统计说明" title="统计说明" onClick={()=>setHelp(true)}><CircleHelp size={19}/></button>
        </div>
      </div>
      <div className="qd-grid qd-heading"><span>题目</span><span>{optional?'纠错 / 作答人数':'扣分人数'}</span><span>{optional?'纠错占比':'扣分占比'}</span>
        <span>{optional?'已复核':ai?'已撤销扣分':'不扣分有备注'}</span>{ai&&<span>待复核</span>}<span/></div>
      {shown.map(g=>{
        const expanded=g.id===open;
        const notes=g.people.filter(p=>p.noteOnly);
        const pending=g.people.filter(p=>p.pending);
        const waived=g.people.filter(p=>p.waived);
        const reviewed=g.people.filter(p=>!p.pending);
        const options=optional?[['全部纠错',g.people],['待复核',pending],['已复核',reviewed],['已移除备注',g.people.filter(p=>!p.noteOnly)]] as const:ai?[['全部建议扣分',g.people],['已撤销且有备注',notes],['待复核',pending],['全部已撤销',waived]] as const:
          [['扣分学生',g.people.filter(p=>!p.noteOnly)],['不扣分有备注',notes],['扣分或有备注',g.people]] as const;
        const active=expanded?filter:0;
        const people=options[active][1];
        const allow=ai&&!assignment.archived;
        const selectable=(p:Person)=>editable(p)&&(!optional||p.row.recognition==='found'&&!p.row.needsReview&&p.row.deduction===0);
        const available=allow?people.filter(selectable):[];
        const chosen=available.filter(p=>selected.get(p.s.id)===p.s.revision);
        const all=!!available.length&&chosen.length===available.length;
        return <article className={'qd-group'+(expanded?' expanded':'')} key={g.id}>
          <button className="qd-grid qd-title" aria-expanded={expanded} onClick={()=>{reset(expanded?'':g.id);if(!expanded&&!ai&&!g.count)setFilter(1)}}>
            <span className="qd-number">{g.key}{versions>1&&<span>规则 v{g.version}</span>}</span>
            <span className="qd-fraction" title={'本题共 '+g.total+(optional?' 人作答':' 人评分')}>{g.count} / {g.total} 人</span>
            <span className="qd-rate"><i aria-hidden="true"><i style={{width:pct(g)}}/></i>{pct(g)}</span>
            <span className="qd-count"><span>{optional?'已复核':ai?'已撤销':'有备注'} </span>{optional?reviewed.length:ai?waived.length:notes.length} 人</span>
            {ai&&<span className={'qd-count'+(pending.length?' qd-accent':'')}><span>待复核 </span>{pending.length} 人</span>}
            <ChevronDown size={18}/>
          </button>
          {expanded&&<div className="deduction-details qd-expand">
            <div className="qd-tools">
              <select className="inline-select" aria-label="显示学生" value={active} onChange={e=>{setFilter(Number(e.target.value));setSelected(new Map())}}>
                {options.map(([label,list],i)=><option value={i} key={label}>{label}（{list.length} 人）</option>)}
              </select>
              <button className="text-button" onClick={()=>setPrompt(g)}><BookOpen size={16}/>题干与答案</button>
              {people.length>0&&<button className="qd-play" onClick={()=>showReader(g,people,people[0])}><PanelLeft size={16}/>连续查看</button>}
            </div>
            {people.length>0&&<div className="qd-roster qd-labels">
              <label>{available.length>0&&<input type="checkbox" checked={all} aria-label={'全选可修改的 '+available.length+' 人'} title={'全选可修改的 '+available.length+' 人'}
                ref={el=>{if(el)el.indeterminate=!!chosen.length&&!all}}
                onChange={e=>setSelected(e.target.checked?new Map(available.map(p=>[p.s.id,p.s.revision])):new Map())}/>}<span className="qd-student-title">学生</span></label>
              <span>{optional?'AI 判断':ai?'AI 建议':'扣分'}</span>{ai&&<span>当前状态</span>}
              <span>{optional?'纠错备注（不扣分）':'扣分理由与备注'}</span>
              {chosen.length>0&&<button className="primary" disabled={busy} onClick={()=>setBatch({group:g,people:chosen})}>批量修改 {chosen.length} 人</button>}
            </div>}
            {people.map(p=>{
              const sameName=people.some(other=>other.s.id!==p.s.id&&other.s.studentName===p.s.studentName);
              const changed=ai&&Number(p.row.deduction)>0&&p.original.reason!==p.row.reason;
              return <div className="qd-roster qd-person" key={p.s.id}>
                <div className="qd-name" title={p.s.studentId}>
                  {available.length>0&&(selectable(p)?<input type="checkbox" aria-label={'选择 '+p.s.studentName}
                    checked={chosen.includes(p)} onChange={e=>{const next=new Map(selected);if(e.target.checked)next.set(p.s.id,p.s.revision);else next.delete(p.s.id);setSelected(next)}}/>:<i/>)}
                  <span>{p.s.studentName||'未命名'}{sameName&&<span>{p.s.studentId||files.find(f=>f.id===p.s.fileId)?.name}</span>}</span>
                </div>
                <span className="qd-amount">{optional?(p.original.optionalIssue==='partial'?'不完整':p.original.optionalIssue==='incorrect'?'做错':'需纠错'):amount(ai?p.original.deduction:p.row.deduction)}</span>
                {ai&&<span className={p.pending?'qd-accent':p.waived?'qd-waived':''}>{state(p)}
                  {!p.waived&&p.row.deduction!==p.original.deduction&&<> {amount(p.row.deduction)}</>}
                </span>}
                <div className="qd-reason">
                  {optional&&<div title={p.original.teacherNote!==p.row.teacherNote?'AI 原备注 · '+p.original.teacherNote:undefined}>{p.row.teacherNote?.trim()||'已移除备注'}</div>}
                  {!optional&&ai&&Number(p.row.deduction)<=0&&<div>{p.original.reason||'未填写 AI 扣分原因'}</div>}
                  {Number(p.row.deduction)>0&&<div title={changed?'AI 原建议 · '+p.original.reason:undefined}>{p.row.reason||'未填写扣分理由'}</div>}
                  {!optional&&p.row.teacherNote?.trim()&&<div className="qd-note">备注 · {p.row.teacherNote}</div>}
                </div>
                <button className="text-button" onClick={()=>showReader(g,people,p)}>{allow&&p.s.status==='review'?'复核':'查看'}</button>
              </div>
            })}
            {!people.length&&<div className="qd-empty">当前条件下没有学生。</div>}
          </div>}
        </article>
      })}
      {!shown.length&&<div className="qd-empty">{!papers.length?(ai?'还没有 AI 批改结果。':'还没有已确认的成绩。'):groups.length?'没有达到该比例的题目，请降低筛选比例。':optional?'本次没有 AI 建议纠错的选做题。':ai?'本次没有 AI 建议扣分的题目。':'已确认作业中没有扣分或备注。'}</div>}
    </div>
    {help&&<Modal title="统计说明" onClose={()=>setHelp(false)}><div className="qd-help">
      <p>当前显示 {shown.length} 道题，共 {papers.length} 人{ai?'已获 AI 评分':'已确认成绩'}。</p>
      <p>{optional?'只列出 AI 判为做错或不完整的选做题。保留或修改备注后保存即完成本题复核，移除备注后仍可回看。已确认成绩只读。':ai?'按 AI 原始建议统计，人工撤销后仍计入建议人数。待复核指尚未确认成绩且本题还未核对或判定未定的学生。':'只统计已确认的成绩。选择“不限比例”还可以看到无人扣分、但有助教备注的题。'}</p>
      <p>{optional?'纠错占比按 AI 原始纠错人数除以本题找到作答的人数计算，未做不计入。':'扣分占比按本题实际评分人数计算。'}“至少 10%”包含恰好 10%，筛选前不四舍五入。</p>
      <p>不同规则版本分开统计。相同学号取当前范围内最后上传的一份，缺学号的按提交分别计数。模拟评分不计入。</p>
    </div></Modal>}
    {prompt&&<Modal title={prompt.key+' · 题干与答案'} onClose={()=>setPrompt(undefined)}><div className="qd-help">
      <strong>题干</strong><p>{prompt.q.prompt||'未录入文字题干'}</p>
      <strong>参考答案</strong><p>{prompt.q.answer||prompt.q.referenceExcerpt||'未录入文字参考解'}</p>
    </div></Modal>}
    {reader&&<SideReview {...reader} pinned={{group:reader.group,final:!ai}} assignment={assignment} files={files} submissions={submissions} onRefresh={onRefresh} onClose={()=>setReader(undefined)}/>}
    {batch&&<BatchDialog batch={batch} path={path} close={()=>setBatch(undefined)} done={(u,notice)=>finished(u,notice)}/>}
  </section>
}

function BatchDialog({batch,path,close,done}:{batch:Batch;path:string;close:()=>void;done:(u:UndoInfo,notice:string)=>Promise<void>}){
  const {group,people}=batch;
  const charged=people.filter(p=>Number(p.row.deduction)>0).length;
  const optional=!!group.q.optionalFeedback;
  const canReplace=optional||charged===people.length;
  const [mode,setMode]=useState<'replace'|'cancel'|'note'>(canReplace?'replace':'note');
  const [reason,setReason]=useState('');
  const [source,setSource]=useState('');
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const replace=mode==='replace',cancel=mode==='cancel';
  const textOf=(p:Person)=>optional?p.row.teacherNote??'':p.row.reason;
  const candidates=group.people.filter(p=>(optional||Number(p.row.deduction)>0)&&textOf(p).trim())
    .sort((a,b)=>Number(a.pending)-Number(b.pending));
  const edit:Edit=optional?{cancel:false,correction:replace?'replace':cancel?'clear':'keep',note:replace?reason.trim():''}:
    {cancel,note:replace?'':note,reason:replace?reason.trim():undefined};
  const ready=replace?!!reason.trim():optional||cancel||!!note.trim();
  const plans=people.map(({s})=>{
    if(!ready)return {s,plan:null,error:''};
    try{return {s,plan:planEdit(s,group.id,edit),error:''}}
    catch(e){return {s,plan:null,error:msg(e)}}
  });
  const count=plans.filter(p=>p.plan?.changed).length;
  const deduped=!optional&&replace?plans.filter(({plan})=>plan&&plan.before.teacherNote!==plan.next.teacherNote).length:0;
  const problem=plans.find(p=>p.error)?.error;
  useBeforeUnload(busy||!!reason||!!note||cancel);
  async function submit(){
    if(!count||busy||problem)return;
    setBusy(true);
    try{
      const u=await api<UndoInfo>(path,'POST',{group:group.id,...edit,targets:people.map(({s})=>({id:s.id,revision:s.revision}))});
      await done(u,optional?'已复核 '+u.count+' 人的选做题，分数不变。':replace?'已覆盖 '+u.count+' 人的扣分理由，本题已复核。':'已保存 '+u.count+' 人的本题修改。');
    }catch(e){setError(msg(e));setBusy(false)}
  }
  return <Modal title={'批量修改 · '+group.key} onClose={()=>{if(!busy)close()}}>
    <div className="qd-dialog">
      <div className="qd-actions" role="group" aria-label="批量操作">
        {(optional?[['replace','覆盖备注'],['cancel','移除备注'],['note','保留备注']] as const:
          [['replace','覆盖扣分理由'],['cancel','取消扣分'],['note','追加备注']] as const).map(([value,label])=>
          <button key={value} disabled={busy||(value==='replace'&&!canReplace)||(value==='cancel'&&!optional&&!charged)}
            aria-pressed={mode===value} onClick={()=>{setMode(value);setError('')}}>{label}</button>)}
      </div>
      {!canReplace&&<p>所选学生中有 {people.length-charged} 人已撤销扣分。只勾选仍扣分的学生即可覆盖理由。</p>}
      {replace?<>
        <div className="qd-source">
          <strong>{optional?'新纠错备注':'新扣分理由'}</strong>
          <select aria-label={optional?'沿用同题纠错备注':'沿用同题扣分理由'} disabled={busy} value={source} onChange={e=>{
            const chosen=candidates.find(p=>p.s.id===e.target.value);
            if(chosen){setSource(chosen.s.id);setReason(textOf(chosen));setError('')}
          }}>
            <option value="" disabled>沿用同题学生的{optional?'备注':'理由'}</option>
            {candidates.map(p=><option key={p.s.id} value={p.s.id}>{p.s.studentName||'未命名'}{candidates.some(x=>x!==p&&x.s.studentName===p.s.studentName)?' '+p.s.studentId:''} · {state(p)}</option>)}
          </select>
        </div>
        <textarea aria-label={optional?'新纠错备注':'新扣分理由'} disabled={busy} maxLength={optional?2000:10000} rows={4} placeholder={optional?'输入统一的纠错备注，或沿用同题学生的备注':'输入统一理由，或从上方选择同题学生的理由后修改'} value={reason}
          onChange={e=>{setReason(e.target.value);setSource('');setError('')}}/>
      </>:optional?<p>{cancel?'移除所选学生本题的备注，复制反馈时不再列出这道题。':'保留每位学生的当前备注并标记为已复核。'}</p>:<>
        {cancel&&<p>本题将改为“{group.q.type==='graded'?'正确':'已完成'}”。{people.some(p=>p.row.verdict==='missing')&&'请先核对漏做项，不会自动补填作答页。'}</p>}
        <label>追加相同备注<textarea aria-label="追加相同备注" disabled={busy} maxLength={2000} rows={3} placeholder={cancel?'选填，已有备注会保留':'保留原理由和已有备注'} value={note} onChange={e=>{setNote(e.target.value);setError('')}}/></label>
      </>}
      <strong>修改预览 · {people.length} 人</strong>
      <div className="qd-previews">
      {plans.map(({s,plan},i)=>{
        const row=people[i].row;
        return <div className="qd-preview" key={s.id}><div>{s.studentName}{people.some(p=>p.s.id!==s.id&&p.s.studentName===s.studentName)&&' '+s.studentId}</div>
          <div>{plan&&!plan.changed?'无变化':cancel&&plan&&plan.from!==plan.to?(plan.from??'待定')+' → '+(plan.to??'待定')+' 分':cancel||!row.deduction?'不扣分':'仍扣 '+row.deduction+' 分'}</div>
          {!optional&&plan?.next.teacherNote&&replace&&<small>保留备注 · {plan.next.teacherNote}</small>}
          {(optional||!replace)&&row.teacherNote&&<small>原备注 · {row.teacherNote}</small>}
        </div>
      })}
      </div>
      {deduped>0&&<div className="qd-note">将移除 {deduped} 人备注中与新理由重复的内容。</div>}
      <p>{optional?'本题将标为已复核，不扣分，整份成绩仍待确认。':charged?'本题将标为已复核，整份成绩仍待确认。':'已撤销的扣分不会恢复。'}可撤销最近一批。</p>
      {ready&&!count&&!problem&&<p>所选学生的本题记录没有变化。</p>}
      {(problem||error)&&<Notice tone="danger">{problem||error}</Notice>}
      <div className="modal-actions"><button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||!count||!!problem} onClick={()=>void submit()}>{replace?'确认覆盖':'确认修改'} {ready?count:people.length} 人</button></div>
    </div>
  </Modal>
}
