import {deductionRows,summarize,type Submission} from './domain.js';

/** Use the same saved judgments and whole-question grouping as the student list. */
export function studentFeedback({grade,review}:Pick<Submission,'grade'|'review'>):string|null {
  if(!grade)return null;
  const rows=review??grade.rows;
  const {score}=summarize(grade.config,rows);
  if(score===null||!rows.length)return null;
  const blocks:string[]=[];
  let hasDeductions=false;
  for(const row of deductionRows(grade.config,rows)){
    const charged=Number(row.deduction)>0;
    const reason=charged?row.reason.trim():'';
    const note=row.teacherNote?.trim()??'';
    if(charged&&!reason)return null;
    if(!charged&&!note)continue;
    if(charged)hasDeductions=true;
    const label=charged?'−'+row.deduction:'不扣分';
    const body=[reason,note!==reason?note:''].filter(Boolean).join('\n');
    blocks.push(row.key+'（'+label+'）\n'+body);
  }
  if(!blocks.length)return score+'分，祝好！';
  const heading=score+'分，'+(hasDeductions?'扣分点如下：':'但需要注意：');
  return [heading,...blocks,'祝好！'].join('\n\n');
}
