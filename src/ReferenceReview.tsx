import {useState} from 'react';
import {checkLabel,optionalKey} from '../shared/optional';
import {explain} from './messages';
import type {Config,StoredFile} from '../shared/domain';
import {questionKey,skippedOptional} from '../shared/domain';
import {reconcileQuestions,childrenOf,childContentKey,parentContentKey,questionContentChanged,questionImportSummary} from '../shared/questions';
import {Modal} from './components';
import {contentUrl} from './api';

export type ImportResult={config:Config;optionalKeys?:Set<string>;optionalPending?:string[];warnings:string[];materialCounts?:{fileId:string;name:string;questions:number}[];uploadedIds?:string[]};
export function ReferenceReview({previous,result,files,selected,onSelected,onKeep,onApply}:{previous:Config;result:ImportResult;files:StoredFile[];selected:Set<string>;onSelected:(s:Set<string>)=>void;onKeep:()=>void;onApply:()=>void}){
  const [checked,setChecked]=useState(false);
  const pending=result.optionalPending??[];
  const suggestions=result.config.questions.filter(q=>result.optionalKeys?.has(optionalKey(q)));
  const summary=questionImportSummary(previous,result.config),canAdd=summary.added.length+summary.newChildren.length>0;
  // Preview the exact merged rules, including any existing teacher-supplied text.
  const merged=reconcileQuestions(previous,result.config,selected);
  const skipped=new Set(merged.questions.filter(skippedOptional).map(questionKey));
  const added=summary.added.filter(q=>!skipped.has(questionKey(q)));
  const skippedHere=result.config.questions.filter(q=>skipped.has(questionKey(q)));
  const changed=summary.existing.filter(q=>{const prior=previous.questions.find(p=>questionKey(p)===questionKey(q))!;return questionContentChanged(prior,q)||childrenOf(q).some(c=>{const old=childrenOf(prior).find(p=>p.label===c.label);return old&&(old.prompt!==c.prompt||old.answer!==c.answer);});});
  const pages=(q:Config['questions'][number])=>q.referenceSources?.map(s=>(files.find(f=>f.id===s.fileId)?.name??'参考文件已删除')+' · 第 '+s.page+' 页'+(s.graphic?'（含图形）':'')).join('；')||'无';
  const uploads=result.materialCounts??[];
  function choose(key:string,checked:boolean){const next=new Set(selected);checked?next.add(key):next.delete(key);onSelected(next);}
  function close(){if(selected.size&&!window.confirm('勾选的修改还没加入题目清单。关闭窗口并暂不采用吗？'))return;onKeep();}
  const action=suggestions.length?(canAdd?'加入清单并采用所选规则':'采用所选规则'):selected.size?(canAdd?'添加新题并采用勾选的修改':'采用勾选的修改'):'添加新发现的题目（推荐）';
  return <Modal title="检查整理出的题目" onClose={close}>
    <div className="import-summary"><p>当前已有 <strong>{summary.current}</strong> 道题。本次共整理出 <strong>{summary.found}</strong> 道，其中 <strong>{summary.added.length}</strong> 道是新题，<strong>{summary.existing.length}</strong> 道已在清单中。</p>
      {uploads.length>0&&<p>本次各文件识别结果：{uploads.map(f=>`${f.name}（识别出 ${f.questions} 道题）`).join('；')}。</p>}
      {summary.newChildren.length>0&&<p>另外发现已有大题下的 {summary.newChildren.length} 个新小问。</p>}
    </div>
    <p>添加后只更新当前页面的题目清单，<strong>还要点击“保存设置”才会保存到本机</strong>。{suggestions.length?'勾选的题目将改为选做，其他已有规则保留。':'已有扣分规则和人工修改默认保留。'}</p>
    {suggestions.length>0&&<section className="optional-preview">
      <h3>选做题 · {suggestions.filter(q=>selected.has(optionalKey(q))).length} 题</h3>
      <p>有题目内容时只纠错，不扣分。仅列题号的选做题会跳过。</p>
      <div>{suggestions.map(q=><label className="checkbox" key={optionalKey(q)}><input type="checkbox" checked={selected.has(optionalKey(q))} onChange={e=>choose(optionalKey(q),e.target.checked)}/>{questionKey(q)}{skipped.has(questionKey(q))?'（跳过）':''}</label>)}</div>
    </section>}
    {!!pending.length&&<section className="optional-preview" role="alert"><h3>选做范围待核对</h3>
      {pending.map(line=><p key={line}>{line}</p>)}
      <label className="checkbox"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>我会手动调整未匹配的题目，勾选此项不会改变其规则</label>
    </section>}
    {result.warnings.length>0&&<details className="quiet-details"><summary>采用前请核对</summary>{result.warnings.map((warning,i)=><p key={i}>{warning}</p>)}</details>}
    <div className="candidate-list">
      {added.length>0&&<section><h3>将添加的新题（{added.length}）</h3><p>{added.map(questionKey).join('、')}</p></section>}
      {skippedHere.length>0&&<section><h3>仅有题号，跳过批改（{skippedHere.length}）</h3><p>{skippedHere.map(questionKey).join('、')}</p><p>采用后可在“已跳过”中补录题干。</p></section>}
      {summary.newChildren.length>0&&<section><h3>将添加的新小问</h3><p>{summary.newChildren.map(c=>c.parent+' / '+c.label).join('、')}</p></section>}
      {changed.length>0&&<details className="quiet-details"><summary>已有题目与新内容的比较（{changed.length}）</summary><p className="subtle">只替换你勾选的文字或参考页。原有扣分规则、备注和成绩不会改变。</p>
        {changed.map(q=>{const prior=previous.questions.find(p=>questionKey(p)===questionKey(q))!;const key=parentContentKey(q);return <section key={key} className="import-existing"><h4>{questionKey(q)}</h4>
          {questionContentChanged(prior,q)&&<details className="quiet-details"><summary>比较题干、参考解和参考页面</summary><p>现有题干：{prior.prompt||'（空）'}</p><p>这次整理的题干：{q.prompt||'（空）'}</p><p>现有参考解：{prior.answer||'（空）'}</p><p>这次整理的参考解：{q.answer||'（空）'}</p><p>现有参考页：{pages(prior)}</p><p>这次整理的参考页：{pages(q)}</p><label className="checkbox"><input type="checkbox" aria-label={'更新大题内容 '+questionKey(q)} checked={selected.has(key)} onChange={e=>choose(key,e.target.checked)}/>用这些内容替换本题现有题干、参考解和参考页面</label></details>}
          {childrenOf(q).map(child=>{const old=childrenOf(prior).find(c=>c.label===child.label);if(!old||old.prompt===child.prompt&&old.answer===child.answer)return null;const childKey=childContentKey(q,child.label);return <details className="quiet-details" key={childKey}><summary>{questionKey(q)} / {child.label} 内容差异</summary><p>现有题干：{old.prompt||'（空）'}</p><p>现有参考解：{old.answer||'（空）'}</p><p>这次整理的题干：{child.prompt||'（待补录）'}</p><p>这次整理的参考解：{child.answer||'（待补录）'}</p>{child.parseWarning&&<p>{child.parseWarning}</p>}<label className="checkbox"><input type="checkbox" aria-label={'更新小问内容 '+questionKey(q)+' / '+child.label} checked={selected.has(childKey)} onChange={e=>choose(childKey,e.target.checked)}/>用这些内容替换本小问现有文字（扣分不变）</label></details>;})}
        </section>;})}
      </details>}
    </div>
    <details className="quiet-details reference-result-details"><summary>逐题核对检查方式、题目内容和来源</summary>{result.config.questions.map(q=><section key={questionKey(q)}><h4>{questionKey(q)} · {skipped.has(questionKey(q))?'仅有题号，跳过':selected.has(optionalKey(q))?'选做（只纠错）':checkLabel(q)}</h4>{q.classificationEvidence&&<p>{q.classificationEvidence}</p>}{q.sourceExcerpt&&<p>识别依据：{q.sourceExcerpt}</p>}<p>{q.prompt||'材料仅列题号，未提供题干'}</p><p>{q.answer||(q.children?.some(c=>c.answer)?'参考解见小问':'无参考解')}</p>{q.children?.map(c=><details key={c.id}><summary>小问 {c.label}</summary><p>{c.prompt||'题干待核对'}</p><p>{c.answer||'参考解待核对'}</p>{c.referenceSources?.map((r,i)=><a key={i} href={contentUrl(r.fileId)+'#page='+r.page} target="_blank" rel="noreferrer">第{r.page}页 </a>)}</details>)}<p>{q.children?.length?'小问：'+q.children.map(c=>c.label).join('、'):'整题'}</p>{q.referenceSources?.map((r,i)=><a key={i} href={contentUrl(r.fileId)+'#page='+r.page} target="_blank" rel="noreferrer">{files.find(f=>f.id===r.fileId)?.name} · 第{r.page}页{r.graphic?'（图形）':''} </a>)}</section>)}</details><p className="subtle">可先加入清单，再逐题调整。点击“保存设置”后才会生效。</p>
    <div className="modal-actions"><button onClick={close}>暂不添加，保持现有题目</button><button className="primary" disabled={(!canAdd&&!selected.size)||(pending.length>0&&!checked)} onClick={onApply}>{action}</button></div><p className="subtle">暂不添加时，已上传的 PDF 文件仍然保留。</p>
  </Modal>;
}
