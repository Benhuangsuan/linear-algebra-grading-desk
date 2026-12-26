import {adjacent,readerPlan,type LookAhead} from './reviewPlan';
import {useReviewWarmup} from './reviewCache';
import type {ReadingLocation} from './reviewLocation';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,ExternalLink,Minus,Plus,ScanLine,BookOpen,FileText} from 'lucide-react';
import type {StoredFile,Judgment,Question} from '../shared/domain';
import {contentUrl} from './api';
import ReviewPdf from './ReviewPdf';
import {referencePages} from './referencePages';

export function ReviewReader({ahead,start,file,row,question,files,zoom,setZoom,attach}:{
  ahead?:LookAhead;start:ReadingLocation;file:StoredFile;row:Judgment;question:Question;files:StoredFile[];zoom:number;
  setZoom:(n:number)=>void;attach?:(page:number)=>void
}){
  const {linked:refs}=referencePages(question,files);
  const [ref,setRef]=useState(-1);
  const [direction,setDirection]=useState(1);
  const [studentPage,setStudentPage]=useState(start.page);
  const [referencePage,setReferencePage]=useState(1);
  // Navigate on entry only, never while editing a verdict or manually turning pages.
  useLayoutEffect(()=>{setRef(-1);setDirection(1);setStudentPage(start.page)},[row.key]);
  const source=refs[ref],doc=source?.file??file;
  const page=source?referencePage:studentPage;
  const count=doc.pages??1;
  useReviewWarmup(ahead?[
    ...(source?adjacent(doc.id,page,count,[1,-1]):[]),
    ...readerPlan(ahead,file,studentPage,direction,row,refs.map(r=>({id:r.file.id,page:r.page})))
  ]:[]);
  function turn(n:number){
    if(!source&&n!==page&&n>0&&n<=count)setDirection(n>page?1:-1);
    if(n>0&&n<=count)(source?setReferencePage:setStudentPage)(n);
  }
  const scroll=useRef<HTMLDivElement>(null);
  const positions=useRef(new Map<string,[number,number]>());
  const location=doc.id+':'+page;
  useLayoutEffect(()=>{
    const el=scroll.current!;
    const restore=()=>el.scrollTo(...(positions.current.get(location)??[0,0] as [number,number]));
    const observer=new MutationObserver(()=>{if(el.querySelector('canvas'))restore()});
    observer.observe(el,{childList:true,subtree:true});
    restore();
    return ()=>{observer.disconnect()};
  },[location]);
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing||(e.target as HTMLElement)?.closest('input,textarea,select,[role=separator],.sr-ref-view'))return;
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();turn(page+(e.key==='ArrowLeft'?-1:1))}
    }
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  return <div className="sr-reader">
    <div><div className="sr-docbar">
      <button aria-pressed={!source} onClick={()=>setRef(-1)}><FileText size={16}/>学生原稿</button>
      {refs.length>0&&<button aria-pressed={!!source} onClick={()=>{setReferencePage(refs[0].page);setRef(0)}}><BookOpen size={16}/>参考答案</button>}
      <span className="sr-grow">{doc.name}</span>
      <a href={contentUrl(doc.id)+'#page='+page} target="_blank" rel="noreferrer" title="在新窗口打开当前页" aria-label="新窗口打开当前页"><ExternalLink size={17}/></a>
    </div>
    {!source&&start.kind==='nearby'&&<div className="sr-locator" aria-label="邻题定位">
      <span>{start.before&&start.after&&start.before>start.after?'页序相反，建议对照':'邻题推测'}</span>
      {start.before&&<button aria-pressed={page===start.before} onClick={()=>turn(start.before!)}>前题 {start.before} 页</button>}
      {start.before&&start.after&&start.page!==start.before&&start.page!==start.after&&
        <button aria-pressed={page===start.page} onClick={()=>turn(start.page)}>建议 {start.page} 页</button>}
      {start.after&&<button aria-pressed={page===start.after} onClick={()=>turn(start.after!)}>后题 {start.after} 页</button>}
    </div>}
    </div>
    <div className="sr-scroll" ref={scroll} onScroll={e=>{const el=e.currentTarget;if(el.querySelector('canvas'))positions.current.set(location,[el.scrollLeft,el.scrollTop])}}>
      <ReviewPdf key={doc.id} id={doc.id} page={page} zoom={zoom}/>
    </div>
    <div className="sr-pdfbar">
      <button title="上一页  ←" aria-label="上一页" disabled={page<=1} onClick={()=>turn(page-1)}><ChevronLeft size={18}/></button>
      <select aria-label="PDF 页码" value={page} onChange={e=>turn(Number(e.target.value))}>{Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1} / {count}</option>)}</select>
      <button title="下一页  →" aria-label="下一页" disabled={page>=count} onClick={()=>turn(page+1)}><ChevronRight size={18}/></button>
      <i/>
      <button aria-label="缩小" disabled={zoom<=50} onClick={()=>setZoom(zoom-25)}><Minus size={16}/></button>
      <button className="sr-scale" aria-label="适合宽度" title="恢复适合宽度" onClick={()=>setZoom(100)}>{zoom}% <ScanLine size={15}/></button>
      <button aria-label="放大" disabled={zoom>=300} onClick={()=>setZoom(zoom+25)}><Plus size={16}/></button>
      <div className="sr-links">
        {source?refs.map((r,i)=><button key={i} aria-pressed={ref===i&&page===r.page} title={r.file.name} onClick={()=>{setRef(i);setReferencePage(r.page)}}>参考 {r.page}</button>)
        :row.pages.length?row.pages.map(p=><button key={p} aria-pressed={page===p} onClick={()=>turn(p)}>作答 {p}</button>):<small>未标作答页</small>}
        {!source&&attach&&!row.pages.includes(page)&&<button onClick={()=>attach(page)}>标记此页</button>}
      </div>
    </div>
  </div>
}
