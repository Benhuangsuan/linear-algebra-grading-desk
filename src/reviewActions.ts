import type {Config,Judgment,Question,Submission} from '../shared/domain';
import {suggestedDeduction} from '../shared/course';

export function important(row:Judgment){
  return row.deduction!==0 || row.needsReview || row.recognition==='uncertain' || !!row.teacherNote?.trim();
}
export function canRead(s:Submission){
  return !!s.grade?.rows.length && s.status!=='queued' && s.status!=='processing';
}

export function choice(row:Judgment){
  if(row.recognition!=='found')return row.recognition;
  return row.verdict==='correct'||row.verdict==='completed'?'correct':'error';
}
export function changeVerdict(config:Config,q:Question,row:Judgment,value:string):Judgment{
  const recognition:Judgment['recognition']=value==='correct'||value==='error'?'found':value as Judgment['recognition'];
  const verdict:Judgment['verdict']=value==='correct'?(q.type==='completion_only'?'completed':'correct'):value==='error'?'partial':value==='uncertain'?'uncertain':'missing';
  const pending=value==='uncertain';
  return {...row,recognition,verdict,reviewReason:pending?'需人工核对。':'',errorCount:value==='error'?1:undefined,
    pages:verdict==='missing'?[]:row.pages,reviewed:!pending,needsReview:pending,
    deduction:suggestedDeduction(config,q,recognition,verdict),
    ...(q.optionalFeedback&&verdict==='missing'?{teacherNote:undefined}:{}),
    reason:q.optionalFeedback&&verdict==='missing'?'':value==='missing'?'未做。':value==='not_found'?'未检索到作答，暂按漏做处理。':pending?'需人工核对。':value==='error'&&choice(row)==='error'?row.reason:''};
}

export function editedDeduction(row:Judgment,base:Judgment){
  return row.key===base.key && Number(row.deduction)>0 &&
    row.recognition!=='uncertain' && row.verdict!=='uncertain' &&
    row.reason.trim()!=='' && row.reason.trim()!==base.reason.trim();
}

// Compare with the last saved draft so undoing an edit restores the pending state.
export function reviewedDraft(rows:Judgment[],saved:Judgment[]){
  const original=new Map(saved.map(r=>[r.key,r]));
  return rows.map(row=>{
    const base=original.get(row.key);
    return base&&editedDeduction(row,base)
      ?{...row,reviewed:true,needsReview:false,reviewReason:''}:row;
  });
}
