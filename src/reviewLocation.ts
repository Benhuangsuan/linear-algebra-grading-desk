import {questionKey, type Question, type Judgment} from '../shared/domain';

type Anchor = Pick<Judgment,'key'|'recognition'|'pages'>;
export type ReadingLocation = {
  page:number;
  kind:'evidence'|'default'|'nearby';
  before?:number;
  after?:number;
};

// Use the grading snapshot's order, including correct questions hidden in the focused view.
// Hints are reader state only. No changes are made to evidence or grading records.
export function readingLocation(questions:Question[],rows:Anchor[],row:Anchor,count:number):ReadingLocation {
  const valid=(n:number)=>Number.isInteger(n)&&n>=1&&n<=count;
  const own=row.pages.find(valid);
  if(own!==undefined)return {kind:'evidence',page:own};
  const fallback:ReadingLocation={kind:'default',page:1};
  if(row.recognition!=='missing'&&row.recognition!=='not_found')return fallback;
  const index=questions.findIndex(q=>questionKey(q)===row.key);
  if(index<0)return fallback;
  const current=questions[index];
  const byKey=new Map(rows.map(r=>[r.key,r]));
  function nearest(step:1|-1){
    for(let i=index+step;i>=0&&i<questions.length;i+=step){
      const q=questions[i];
      if(q.section!==current.section||q.type!==current.type)continue;
      const candidate=byKey.get(questionKey(q));
      if(candidate?.recognition!=='found')continue;
      const pages=candidate.pages.filter(valid);
      if(pages.length)return step<0?Math.max(...pages):Math.min(...pages);
    }
  }
  const before=nearest(-1),after=nearest(1);
  if(!before&&!after)return fallback;
  // Start at the midpoint for a forward gap. A reversed pair suggests out-of-order work.
  const page=before&&after&&after>before?Math.floor((before+after)/2):before??after!;
  return {kind:'nearby',page,before,after};
}
