import {useEffect,useRef,useState} from 'react';
import type {PDFDocumentProxy,RenderTask} from 'pdfjs-dist';
import {contentUrl} from './api';

// Keep pdf.js and its worker out of the list view. Render only the displayed page.
export default function ReviewPdf({id,page,zoom,initialTop}:{id:string;page:number;zoom:number;initialTop?:number}){
  const host=useRef<HTMLDivElement>(null);
  const [doc,setDoc]=useState<PDFDocumentProxy>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let disposed=false,dispose=()=>{};
    setError('');setLoading(true);setDoc(undefined);
    async function open(){
      const [pdf,worker]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
      if(disposed)return;
      pdf.GlobalWorkerOptions.workerSrc=worker.default;
      const task=pdf.getDocument({url:contentUrl(id),cMapUrl:'/pdf-resources/cmaps/',cMapPacked:true,
        standardFontDataUrl:'/pdf-resources/standard_fonts/',wasmUrl:'/pdf-resources/wasm/'});
      dispose=()=>{void task.destroy().catch(()=>{});};
      const loaded=await task.promise;
      if(!disposed)setDoc(loaded);
    }
    void open().catch(()=>{if(!disposed)setError('原稿加载失败，请重试或在新窗口打开。')});
    return ()=>{disposed=true;dispose()};
  },[id,attempt]);

  useEffect(()=>{
    if(!doc)return;
    let disposed=false,job:RenderTask|undefined;
    const el=host.current!;
    el.replaceChildren();setLoading(true);setError('');
    async function draw(pdf:PDFDocumentProxy){
      const sheet=await pdf.getPage(page);
      if(disposed)return;
      const {width,height}=sheet.getViewport({scale:1});
      const scale=Math.min(2400/width,12000/height,Math.sqrt(8500000/(width*height)));
      const viewport=sheet.getViewport({scale});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      canvas.setAttribute('aria-label','PDF 第 '+page+' 页');
      job=sheet.render({canvas,viewport});
      await job.promise;
      if(!disposed){
        el.replaceChildren(canvas);setLoading(false);
        if(initialTop!==undefined)el.parentElement?.scrollTo(0,canvas.offsetHeight*initialTop);
      }
    }
    void draw(doc).catch(()=>{if(!disposed)setError('这页暂时无法显示，请重试或在新窗口打开。')});
    return ()=>{disposed=true;job?.cancel();el.replaceChildren()};
  },[doc,page,initialTop]);

  return <>
    {error?<div className="sr-pdf-hint" role="alert">{error} <button onClick={()=>setAttempt(n=>n+1)}>重试</button></div>
      :loading&&<div className="sr-pdf-hint" role="status">正在打开第 {page} 页…</div>}
    <div className="sr-paper" ref={host} style={{width:zoom+'%'}}/>
  </>;
}
