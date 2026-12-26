import {adjacent} from './reviewPlan';
import {useReviewWarmup} from './reviewCache';
import {useId,useRef,useState} from 'react';
import {BookOpen,ChevronDown,ChevronLeft,ChevronRight,ExternalLink,Maximize2,Minimize2,Minus,Plus} from 'lucide-react';
import {questionKey,type Question,type StoredFile} from '../shared/domain';
import {contentUrl} from './api';
import ReviewPdf from './ReviewPdf';
import {referencePages,referenceTop} from './referencePages';

type Sources=ReturnType<typeof referencePages>;
type Position={fileId:string;page:number};

export function ReviewReference({question:q,files}:{question:Question;files:StoredFile[]}){
  const sources=referencePages(q,files);
  const id=useId();
  const [open,setOpen]=useState(false);
  const [preferImage,setPreferImage]=useState(()=>localStorage.getItem('reviewReferenceMode')==='image');
  const [manualKey,setManualKey]=useState('');
  const [zoom,setZoom]=useState(100);
  const [large,setLarge]=useState(false);
  const identity=JSON.stringify([questionKey(q),sources.linked.map(s=>[s.file.id,s.page])]);
  const image=preferImage&&!!sources.pdfs.length&&(!!sources.linked.length||manualKey===identity);
  function choose(value:boolean){
    setPreferImage(value);setManualKey(value?identity:'');
    localStorage.setItem('reviewReferenceMode',value?'image':'text');
    if(!value)setLarge(false);
  }
  return <section className="sr-reference">
    <div className="sr-ref-head">
      <button className="sr-ref-toggle" aria-expanded={open} aria-controls={id}
        onClick={()=>{setOpen(!open);setLarge(false)}}>
        <BookOpen size={16}/>题干与参考答案<ChevronDown size={16}/>
      </button>
      {open&&sources.pdfs.length>0&&<div className="sr-ref-modes" role="group" aria-label="参考答案显示方式">
        <button aria-pressed={!image} onClick={()=>choose(false)}>文字</button>
        <button aria-pressed={image} onClick={()=>choose(true)}>原图</button>
      </div>}
    </div>
    <div id={id} hidden={!open}>
      {open&&(image?<ReferenceView key={identity} {...sources} number={q.number} zoom={zoom} setZoom={setZoom}
        large={large} setLarge={setLarge}/>:<>
        <p>{q.prompt||'未录入题干'}</p><p>{q.answer||q.referenceExcerpt||'未录入文字参考解'}</p>
      </>)}
      {open&&q.notes&&<p>{q.notes}</p>}
    </div>
  </section>
}

function ReferenceView({pdfs,linked,number,zoom,setZoom,large,setLarge}:Sources&{
  number:string;zoom:number;setZoom:(z:number)=>void;large:boolean;setLarge:(v:boolean)=>void
}){
  const [target,setTarget]=useState<Position|undefined>(()=>linked[0]?{fileId:linked[0].file.id,page:linked[0].page}:undefined);
  const file=pdfs.find(f=>f.id===target?.fileId);
  const page=target?.page??1;
  const count=file?.pages??0;
  useReviewWarmup(file?adjacent(file.id,page,count,[1,-1]):[],true);
  const current=linked.findIndex(s=>s.file.id===file?.id&&s.page===page);
  const compact=linked.length===1&&pdfs.length===1;
  const external=file&&<a href={contentUrl(file.id)+'#page='+page} target="_blank" rel="noreferrer"
    aria-label="新窗口打开参考原图" title={'打开 '+file.name+' · 第 '+page+' 页'}><ExternalLink size={16}/></a>;
  const scroll=useRef<HTMLDivElement>(null);
  const drag=useRef<{x:number;y:number}|undefined>(undefined);
  function turn(next:number){
    if(file&&next>=1&&next<=count)setTarget({fileId:file.id,page:next});
  }
  function scale(next:number){
    const el=scroll.current;
    if(!el)return;
    const left=(el.scrollLeft+el.clientWidth/2)*next/zoom-el.clientWidth/2;
    const top=el.scrollTop*next/zoom;
    setZoom(next);
    requestAnimationFrame(()=>el.scrollTo(left,top));
  }
  return <div className={'sr-ref-view'+(large?' sr-ref-large':'')} onKeyDown={e=>{
    if(e.target instanceof HTMLSelectElement||e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();turn(page+(e.key==='ArrowLeft'?-1:1))}
    if(e.key==='Escape'&&large){e.preventDefault();setLarge(false)}
  }}>
    {compact&&current<0&&<button className="sr-back-source" onClick={()=>turn(linked[0].page)}>回到本题第 {linked[0].page} 页</button>}
    {!compact&&<div className="sr-ref-source">
      {!linked.length&&<span>手动查页</span>}
      <select aria-label="参考文件与本题来源页" title={file?.name}
        value={current>=0?'source:'+current:file?.id??''} onChange={e=>{
          const value=e.target.value;
          const source=linked.find((_,i)=>value==='source:'+i);
          setTarget(source?{fileId:source.file.id,page:source.page}:{fileId:value,page:1});
        }}>
        {!file&&<option value="" disabled>选择参考文件</option>}
        {linked.length>0&&<optgroup label="本题参考页">
          {linked.map(({file:f,page:p},i)=><option key={i} value={'source:'+i}>第 {p} 页 · {f.name}</option>)}
        </optgroup>}
        <optgroup label="手动查页">{pdfs.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>
      </select>
      {external}
    </div>}
    {file&&<>
      <div className="sr-ref-controls">
        <button aria-label="参考上一页" disabled={page<=1} onClick={()=>turn(page-1)}><ChevronLeft size={17}/></button>
        <select aria-label="参考页码" value={page} onChange={e=>turn(Number(e.target.value))}>
          {Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1} / {count}</option>)}
        </select>
        <button aria-label="参考下一页" disabled={page>=count} onClick={()=>turn(page+1)}><ChevronRight size={17}/></button>
        <i/>
        <button aria-label="缩小参考原图" disabled={zoom<=75} onClick={()=>scale(zoom-25)}><Minus size={16}/></button>
        <button aria-label="参考原图适合宽度" title="恢复适合宽度" onClick={()=>scale(100)}>{zoom}%</button>
        <button aria-label="放大参考原图" disabled={zoom>=300} onClick={()=>scale(zoom+25)}><Plus size={16}/></button>
        <button aria-label={large?'恢复原图高度':'加高原图'} title={large?'恢复原图高度':'加高原图'} onClick={()=>setLarge(!large)}>
          {large?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
        </button>
        {compact&&external}
      </div>
      <div ref={scroll} tabIndex={0} role="region" aria-label="参考答案原图" className="sr-ref-scroll"
        onPointerDown={e=>{
          if(e.pointerType!=='mouse'||e.button!==0||!(e.target instanceof HTMLCanvasElement))return;
          const el=e.currentTarget;el.focus({preventScroll:true});el.setPointerCapture(e.pointerId);
          drag.current={x:e.clientX+el.scrollLeft,y:e.clientY+el.scrollTop};
        }}
        onPointerMove={e=>{if(drag.current&&e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.scrollTo(drag.current.x-e.clientX,drag.current.y-e.clientY)}}
        onLostPointerCapture={()=>{drag.current=undefined}}>
        <ReviewPdf key={file.id} id={file.id} page={page} zoom={zoom} initialTop={current>=0?referenceTop(file,page,number):0}/>
      </div>
    </>}
  </div>
}
