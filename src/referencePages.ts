import type {Question,StoredFile} from '../shared/domain';
import {questionHeading} from '../shared/reference';

export function referencePages(question:Question,files:StoredFile[]){
  const pdfs=files.filter(f=>f.kind!=='student'&&f.mime==='application/pdf'&&Number(f.pages)>0);
  const sources=[...(question.referenceSources??[]),...(question.children??[]).flatMap(c=>c.referenceSources??[])];
  const linked=sources.flatMap(({fileId,page},i)=>{
    const file=pdfs.find(f=>f.id===fileId);
    if(!file||!Number.isInteger(page)||page<1||page>file.pages!)return [];
    if(sources.some((s,j)=>j<i&&s.fileId===fileId&&s.page===page))return [];
    return [{file,page}];
  });
  return {pdfs,linked};
}

// Layout coordinates are relative to the top of the original page. Only scroll
// when there is a unique left-aligned heading. Never crop the surrounding work.
export function referenceTop(file:StoredFile,page:number,number:string){
  const spans=file.referenceLayout?.pages.find(p=>p.page===page)?.spans??[];
  const headings=spans.filter(s=>s.x<0.28&&s.color!=='red'&&s.y>0&&s.y<1&&
    questionHeading(s.text.trim())?.number===number);
  return headings.length===1?Math.max(0,headings[0].y-0.045):0;
}
