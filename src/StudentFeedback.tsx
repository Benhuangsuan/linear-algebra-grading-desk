import {useEffect,useRef,useState} from 'react';
import {Check,Copy} from 'lucide-react';
import type {Submission} from '../shared/domain';
import {studentFeedback} from '../shared/student-feedback';
import {Modal} from './components';
import './StudentFeedback.css';

type Result={name:string;draft:boolean;manual?:string};

export function useStudentFeedback(){
  const [result,setResult]=useState<Result>();
  const manual=useRef<HTMLTextAreaElement>(null);
  const [writing,setWriting]=useState(false);
  useEffect(()=>{
    if(result?.manual){manual.current?.focus();manual.current?.select();return}
    if(!result)return;
    const timer=setTimeout(()=>setResult(undefined),2200);
    return ()=>clearTimeout(timer);
  },[result]);
  async function copy(s:Submission){
    const text=studentFeedback(s);
    if(!text||writing)return;
    const info={name:s.studentName||s.studentId||'该学生',draft:s.status!=='confirmed'};
    setWriting(true);setResult(undefined);
    try{
      await navigator.clipboard.writeText(text);
      setResult(info);
    }catch{
      setResult({...info,manual:text});
    }finally{setWriting(false)}
  }
  function button(s:Submission,locked:boolean,ready:boolean,menu=false){
    if(!s.grade||!['review','confirmed'].includes(s.status))return null;
    const draft=s.status!=='confirmed';
    const title=!ready?'请先核对分数并补全扣分理由':draft?'成绩尚未确认，按当前保存的评分复制':'复制学生反馈';
    return <button type="button" className={menu?undefined:'text-button feedback-copy'}
      title={title} disabled={locked||writing||!ready} onClick={()=>void copy(s)}>
      <Copy size={15}/>{draft?'复制反馈草稿':'复制反馈'}
    </button>
  }
  const feedback=result&&(result.manual?
    <Modal title={'手动复制 · '+result.name+(result.draft?'（草稿）':'')} onClose={()=>setResult(undefined)}>
      <p>浏览器未能写入剪贴板。请按 Ctrl+C 或长按复制下方文字。</p>
      <textarea ref={manual} className="feedback-manual" aria-label="学生反馈内容" readOnly rows={10} value={result.manual}
        onFocus={e=>e.currentTarget.select()}/>
      <div className="modal-actions">
        <button className="primary" onClick={()=>setResult(undefined)}>关闭窗口</button>
      </div>
    </Modal>:
    <div className="feedback-toast" role="status"><Check size={17}/>已复制{result.name}的反馈{result.draft?'草稿':''}</div>);
  return {button,feedback};
}
