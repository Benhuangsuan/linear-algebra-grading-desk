import {useCallback,useEffect,useRef,useState} from 'react';
import type {State,Submission} from '../shared/domain';
import {api} from './api';

type Count={id:string;total:number;confirmed:number};
type Desk=State&{scope:string;counts:Count[]};
type Reply={cursor:string;active:boolean;snapshot?:State;counts?:Count[];submissions?:Submission[]};

function merge(rows:Submission[],updates:Submission[]){
  const pending=new Map(updates.map(s=>[s.id,s]));
  const merged=rows.map(s=>{
    const next=pending.get(s.id);
    pending.delete(s.id);
    return next&&next.revision>s.revision?next:s;
  });
  return merged.concat([...pending.values()]);
}

export function useDesk(scope:string){
  const [data,setData]=useState<Desk|null>(null);
  const [error,setError]=useState('');
  const [active,setActive]=useState(false);
  const cursor=useRef('');
  const current=useRef(scope);
  const running=useRef<Promise<void>|null>(null);
  const again=useRef(false);
  const handleError=useCallback((e:unknown)=>setError(e instanceof Error?e.message:'操作失败'),[]);
  const sync=useCallback((force:boolean)=>{
    if(running.current){
      if(force)again.current=true;
      return running.current;
    }
    async function drain(){
      do{
        again.current=false;
        const assignment=current.current;
        const params=new URLSearchParams({assignment,cursor:cursor.current});
        let result:Reply;
        try{result=await api<Reply>('/desk?'+params)}
        catch(e){if(again.current)continue;throw e}
        if(current.current!==assignment)continue;
        const prior=cursor.current;
        cursor.current=result.cursor;
        setActive(result.active);setError('');
        setData(old=>{
          if(result.snapshot){
            const next=result.snapshot;
            // Keep a save that finished while this request was in flight.
            const local=old?.scope===assignment&&prior.split('/')[0]===result.cursor.split('/')[0]
              ?new Map(old.submissions.map(s=>[s.id,s])):null;
            return {...next,scope:assignment,counts:result.counts!,submissions:next.submissions.map(s=>{
              const newer=local?.get(s.id);return newer&&newer.revision>s.revision?newer:s;
            })};
          }
          if(!old||old.scope!==assignment||!result.counts)return old;
          return {...old,counts:result.counts,submissions:merge(old.submissions,result.submissions??[])};
        });
      }while(again.current);
    }
    running.current=drain().finally(()=>{running.current=null});
    return running.current;
  },[]);
  const refresh=useCallback(async(saved?:Submission)=>{
    if(saved?.id&&saved.assignmentId===current.current){
      setData(old=>old?.scope===saved.assignmentId?{...old,submissions:merge(old.submissions,[saved])}:old);
      return;
    }
    await sync(true);
  },[sync]);
  useEffect(()=>{
    current.current=scope;cursor.current='';
    void sync(true).catch(handleError);
  },[scope,sync,handleError]);
  useEffect(()=>{
    let timer:number;
    const wake=()=>{
      window.clearTimeout(timer);
      if(!document.hidden)timer=window.setTimeout(()=>void sync(true).catch(handleError),100);
    };
    window.addEventListener('focus',wake);
    document.addEventListener('visibilitychange',wake);
    return ()=>{clearTimeout(timer);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake)};
  },[sync,handleError]);
  useEffect(()=>{
    if(!active)return;
    let stopped=false,timer:number;
    async function tick(){
      if(!document.hidden)await sync(false).catch(handleError);
      if(!stopped)timer=window.setTimeout(tick,1000);
    }
    timer=window.setTimeout(tick,1000);
    return ()=>{stopped=true;clearTimeout(timer)};
  },[active,sync,handleError]);
  return {active,state:data?.scope===scope?data:null,refresh,error,setError,handleError};
}
