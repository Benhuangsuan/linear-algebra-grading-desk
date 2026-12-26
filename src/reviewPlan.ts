import type {StoredFile,Submission,Judgment} from '../shared/domain';
import {readingLocation} from './reviewLocation';
import {important} from './reviewActions';

export type Target={id:string;page:number};
export function adjacent(id:string,page:number,count:number,deltas:number[]){
  return deltas.map(d=>page+d).filter(n=>n>=1&&n<=count).map(page=>({id,page}));
}
export function targetsFor(s:Submission|undefined,files:StoredFile[],key?:string):Target[]{
  if(!s?.grade)return [];
  const rows=s.review??s.grade.rows;
  const row=key?rows.find(r=>r.key===key):rows.find(important)??rows[0];
  const file=files.find(f=>f.id===s.fileId);
  if(!row||!file)return [];
  const count=file.pages??1;
  const start=readingLocation(s.grade.config.questions,rows,row,count);
  return [...new Set([start.page,...row.pages])].filter(p=>Number.isInteger(p)&&p>0&&p<=count).map(page=>({id:file.id,page}));
}
export type LookAhead={byQuestion:boolean;following:Target[][];previous?:Target;nextQuestion?:Target};
export function readerPlan(plan:LookAhead,file:StoredFile,page:number,direction:number,row:Judgment,refs:Target[]){
  const count=file.pages??1;
  const around=(...offsets:number[])=>adjacent(file.id,page,count,offsets.map(d=>direction*d));
  const own=row.pages.filter(n=>n>=1&&n<=count&&n!==page).map(page=>({id:file.id,page}));
  const [next=[],second=[],third=[]]=plan.following;
  const current={id:file.id,page};
  const priorities=plan.byQuestion
    ?[current,...own,...refs,...next,second[0],third[0],plan.previous,...around(1,-1),...second.slice(1),...third.slice(1)]
    :[current,...around(1),...own,plan.nextQuestion,...refs,...around(2,-1,3,-2,4),next[0]];
  return priorities.filter((t):t is Target=>!!t);
}
