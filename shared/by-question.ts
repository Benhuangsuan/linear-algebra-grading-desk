import {questionKey,summarize,type Submission,type Judgment,type Question} from './domain.js';

export type ViewMode='ai'|'final'|'optional';
export type Person={s:Submission;original:Judgment;row:Judgment;waived:boolean;pending:boolean;noteOnly:boolean};
export type Group={id:string;key:string;version:number;q:Question;total:number;count:number;people:Person[]};
export type Edit={cancel:boolean;note:string;reason?:string;correction?:'keep'|'replace'|'clear'};
export type UndoInfo={id:string;key:string;count:number;valid:boolean};

export const aiGrade=(s:Submission)=>s.grade?.provider==='deepseek'||s.grade?.provider==='qwen';
export const groupId=(version:number,q:Question)=>JSON.stringify([version,q.section,q.group??'',q.number,q.part,q.type]);
export function eligible(s:Submission,mode:ViewMode){
  if(!s.grade||s.grade.provider==='mock')return false;
  return mode!=='final'?aiGrade(s)&&['review','confirmed'].includes(s.status):s.status==='confirmed';
}

// Stored submissions are in upload order. Never merge two unknown IDs by name.
export function latestPapers(submissions:Submission[],mode:ViewMode){
  const papers=new Map<string,Submission>();
  for(const s of submissions)if(eligible(s,mode))papers.set(s.studentId?'id:'+s.studentId:'file:'+s.id,s);
  return [...papers.values()];
}
// Original 2.16.8 results stored the correction only as a note on the AI row.
// Never infer an AI mistake from a note added during manual review.
export function optionalIssue(q:Question,original:Judgment){
  return !!q.optionalFeedback&&original.recognition==='found'&&original.deduction===0&&
    !!(original.optionalIssue||original.teacherNote?.trim());
}
export function collectQuestions(papers:Submission[],mode:ViewMode):Group[]{
  const groups=new Map<string,Group>();
  for(const s of papers){
    const grade=s.grade!;
    const current=new Map((s.review??grade.rows).map(r=>[r.key,r]));
    const original=new Map(grade.rows.map(r=>[r.key,r]));
    for(const q of grade.config.questions){
      const key=questionKey(q),id=groupId(grade.version,q);
      const row=current.get(key),raw=original.get(key);
      if(!row||!raw)continue;
      if(mode==='optional'&&(!q.optionalFeedback||raw.recognition!=='found'))continue;
      let group=groups.get(id);
      if(!group){group={id,key,q,version:grade.version,total:0,count:0,people:[]};groups.set(id,group)}
      group.total++;
      const counted=mode==='optional'?optionalIssue(q,raw):((mode==='ai'?raw:row).deduction??0)>0;
      const noteOnly=row.deduction===0&&!!row.teacherNote?.trim();
      if(!counted&&!(mode==='final'&&noteOnly))continue;
      if(counted)group.count++;
      const waived=mode==='ai'&&row.deduction===0;
      const pending=mode!=='final'&&s.status==='review'&&!waived&&(!row.reviewed||row.needsReview||row.deduction===null||row.recognition==='uncertain');
      group.people.push({s,original:raw,row,waived,pending,noteOnly});
    }
  }
  return [...groups.values()].filter(g=>g.people.length).sort((a,b)=>b.count/b.total-a.count/a.total||b.count-a.count);
}
export function passes(g:Group,threshold:number){return threshold<0||(g.count>0&&g.count*100>=threshold*g.total)}

export function planEdit(s:Submission,id:string,edit:Edit){
  const grade=s.grade;
  if(!grade||!aiGrade(s)||s.status!=='review')throw Error('只能修改待确认的 AI 作业。');
  const q=grade.config.questions.find(q=>groupId(grade.version,q)===id);
  if(!q)throw Error('题目或规则版本已变化，请刷新。');
  const key=questionKey(q);
  const original=grade.rows.find(r=>r.key===key);
  const rows=s.review??grade.rows;
  const before=rows.find(r=>r.key===key);
  if(edit.correction){
    if(!original||!before||!optionalIssue(q,original)||before.recognition!=='found'||before.deduction!==0||before.needsReview)
      throw Error('只能批量修改作答清晰的选做题纠错，请单独核对其他记录。');
    const note=edit.note.trim();
    if(edit.cancel||edit.reason!==undefined||(edit.correction==='replace')!==!!note||note.length>2000)
      throw Error('请核对选做题备注，覆盖时需填写 1 至 2000 字。');
    const next={...before,reviewed:true};
    if(edit.correction==='clear')delete next.teacherNote;
    if(edit.correction==='replace')next.teacherNote=note;
    return editResult(grade.config,rows,before,next);
  }
  if(!before||!original||q.optionalFeedback||!(Number(original.deduction)>0))throw Error('所选项目不属于 AI 建议扣分。');
  if(before.deduction===null||before.recognition==='uncertain'||before.verdict==='uncertain')throw Error('需先单独核对不清晰的作答。');
  const next={...before};
  if(edit.reason!==undefined){
    const reason=edit.reason.trim();
    if(edit.cancel||edit.note.trim()||before.deduction<=0)throw Error('只能覆盖仍在扣分的题目，请单独选择。');
    if(!reason||reason.length>10000)throw Error('请填写 1 至 10000 字的扣分理由。');
    next.reason=reason;
    // Previous versions appended the pasted reason to teacherNote. Only remove
    // complete matching blocks, never a matching phrase within a different note.
    if(before.teacherNote){
      const note=before.teacherNote.trim().replace(/\r\n/g,'\n');
      const block=reason.replace(/\r\n/g,'\n');
      const lines=note.split('\n'),size=block.split('\n').length;
      let removed=false;
      for(let i=lines.length-size;i>=0;i--){
        if(lines.slice(i,i+size).join('\n').trim()===block){lines.splice(i,size);removed=true}
      }
      if(removed){
        next.teacherNote=lines.join('\n').trim();
        if(!next.teacherNote)delete next.teacherNote;
      }
    }
  }
  if(!edit.cancel&&before.deduction>0&&(edit.reason!==undefined||edit.note.trim())){
    next.reviewed=true;
    next.needsReview=false;
    if(next.reviewReason)next.reviewReason='';
  }
  if(edit.cancel&&Number(before.deduction)>0){
    Object.assign(next,{deduction:0,verdict:q.type==='graded'?'correct':'completed',recognition:'found',
      reason:'',reviewReason:'',needsReview:false,reviewed:true,errorCount:undefined});
  }
  if(edit.note.trim()){
    next.teacherNote=[before.teacherNote?.trim(),edit.note.trim()].filter(Boolean).join('\n');
    if(next.teacherNote.length>2000)throw Error(s.studentName+' 的备注合计超过 2000 字。');
  }
  return editResult(grade.config,rows,before,next);
}

function editResult(config:Parameters<typeof summarize>[0],rows:Judgment[],before:Judgment,next:Judgment){
  const updated=rows.map(r=>r===before?next:r);
  return {before,next,updated,from:summarize(config,rows).score,to:summarize(config,updated).score,
    changed:JSON.stringify(before)!==JSON.stringify(next)};
}
