import {useLayoutEffect,useRef,useState} from 'react';
import {getReviewPage,retainReviewPage} from './reviewCache';

export default function ReviewPdf({id,page,zoom,initialTop}:{id:string;page:number;zoom:number;initialTop?:number}){
  const host=useRef<HTMLDivElement>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [attempt,setAttempt]=useState(0);
  useLayoutEffect(()=>{
    const el=host.current!;
    const release=retainReviewPage(id,page);
    let disposed=false;
    setLoading(true);setError('');
    void getReviewPage(id,page).then(source=>{
      if(disposed)return;
      // The same reference can appear in both panes at the same time.
      const canvas=document.createElement('canvas');
      canvas.width=source.width;canvas.height=source.height;
      canvas.setAttribute('aria-label','PDF 第 '+page+' 页');
      canvas.getContext('2d')!.drawImage(source,0,0);
      el.replaceChildren(canvas);setLoading(false);
      if(initialTop!==undefined)el.parentElement?.scrollTo(0,canvas.offsetHeight*initialTop);
    }).catch(()=>{if(!disposed)setError('这页暂时无法显示，请重试或在新窗口打开。')});
    return ()=>{disposed=true;release();el.replaceChildren()};
  },[id,page,initialTop,attempt]);

  return <>
    {error?<div className="sr-pdf-hint" role="alert">{error} <button onClick={()=>setAttempt(n=>n+1)}>重试</button></div>
      :loading&&<div className="sr-pdf-hint" role="status">正在打开第 {page} 页…</div>}
    <div className="sr-paper" ref={host} style={{width:zoom+'%'}}/>
  </>;
}
