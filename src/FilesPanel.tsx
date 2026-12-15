import {explain} from './messages';
import { useRef, useState, useId } from 'react';
import { Upload, FileText, Trash2, ExternalLink } from 'lucide-react';
import type { StoredFile } from '../shared/domain';
import { api, contentUrl } from './api';
import { Modal, Notice } from './components';

export function UploadBox({assignmentId,kind,onDone,label,disabled=false}:{assignmentId:string;kind:StoredFile['kind'];onDone:(files?:StoredFile[])=>Promise<void>;label?:string;disabled?:boolean}) {
  const input=useRef<HTMLInputElement>(null);
  const helpId=useId();
  const [busy,setBusy]=useState(false);const [progress,setProgress]=useState('');const [error,setError]=useState('');
  async function upload(files:FileList) {
    if(busy||disabled)return;
    const selected=Array.from(files);
    if(selected.length>50){setError('每次最多上传 50 份文件。');return;}
    setBusy(true);setError('');const created:StoredFile[]=[];const errors:string[]=[];
    try {
      for(let i=0;i<selected.length;i++){
        const f=selected[i];setProgress((/\.docx?$/i.test(f.name)&&kind!=='student'?'正在生成参考页 ':'')+`${i+1}/${selected.length}`);
        const form=new FormData();form.append('file',f);form.append('kind',kind);
        try {
          let result:StoredFile;
          try {result=await api(`/assignments/${assignmentId}/files`,'POST',form);}
          catch(e){if(e instanceof Error&&e.message.startsWith('同名文件')&&window.confirm(`已有同名文件“${f.name}”。要同时保留两份吗？`)){form.append('duplicate','keep');result=await api(`/assignments/${assignmentId}/files`,'POST',form);}else throw e;}
          created.push(result);
          if(result.mime!=='application/pdf'&&kind!=='student')errors.push(f.name+'：已保留原件，但还不能用于 AI 整理。'+result.warning)
        }catch(e){errors.push(`${f.name}：${e instanceof Error?e.message:'上传失败'}`);}
      }
      if(created.length)await onDone(created);
      if(errors.length)setError(errors.join('\n'));
    }catch(e){setError(e instanceof Error?e.message:'没能读取上传结果。请先查看文件列表，只重新上传缺少的文件。');}
    finally{setBusy(false);setProgress('');if(input.current)input.current.value='';}
  }
  const caption=label??(kind==='student'?'上传作业':'添加文件');
  return <div className="upload-control" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void upload(e.dataTransfer.files);}}>
    <button className={kind==='student'?'primary':''} disabled={busy||disabled} aria-describedby={busy||disabled?helpId:undefined} title={kind==='student'?'仅支持 PDF，每份不超过 30 MB':'支持 PDF、DOC 和 DOCX，每份不超过 30 MB。Word 文档会在本机转为 PDF。'} onClick={()=>input.current?.click()}><Upload size={16}/>{busy?`上传中 ${progress}`:caption}</button>
    {(busy||disabled)&&<span id={helpId} className="control-hint">{busy?'正在上传，请等待完成。':'暂时无法上传。如果作业已归档，请先取消归档。如果平台正在整理或保存，请等它完成。'}</span>}
    <input ref={input} hidden aria-label={caption} type="file" accept={kind==='student'?'.pdf':'.pdf,.doc,.docx'} multiple onChange={e=>{if(e.target.files)void upload(e.target.files);}}/>
    {error&&<div className="upload-error" role="alert">{error}<button className="text-button" onClick={()=>setError('')}>关闭</button></div>}
  </div>;
}

export function FilesPanel({assignmentId,files,onRefresh,onUploaded,disabled}:{assignmentId:string;files:StoredFile[];onRefresh:()=>Promise<void>;onUploaded:(files?:StoredFile[])=>Promise<void>;disabled?:boolean}) {
  const [kind,setKind]=useState<'reference'|'prompt'>('reference');const [preview,setPreview]=useState<StoredFile|null>(null);const [error,setError]=useState('');
  const [converting,setConverting]=useState(false)
  async function convert(f:StoredFile){
    setConverting(true);setError('')
    try{const result=await api<StoredFile>('/files/'+f.id+'/word-pages','POST',{});await onUploaded([result])}
    catch(e){setError(e instanceof Error?e.message:'Word 转换失败，请稍后重试。')}
    finally{setConverting(false)}
  }
  const materials=files.filter(f=>f.kind!=='student');
  async function remove(f:StoredFile){if(!window.confirm(`删除参考材料“${f.name}”？`))return;try{await api(`/files/${f.id}`,'DELETE');await onRefresh();}catch(e){setError(e instanceof Error?e.message:'删除失败');}}
  return <section className="settings-section">
    <div className="section-heading"><h2>参考材料</h2><div className="toolbar"><select className="inline-select" aria-label="材料类型" value={kind} onChange={e=>setKind(e.target.value as 'reference'|'prompt')}><option value="reference">参考答案</option><option value="prompt">作业原题</option></select><UploadBox assignmentId={assignmentId} kind={kind} onDone={onUploaded} disabled={disabled}/></div></div>
    {error&&<Notice tone="danger">{error}</Notice>}
    {materials.length?<div className="material-list">{materials.map(f=><div className="material-row" key={f.id}><FileText size={18}/><span className="material-name">{f.name}</span><span className="subtle material-kind">{f.kind==='reference'?'答案':'原题'}</span><div className="toolbar">{f.wordOriginal&&<a className="text-button" href={'/api/files/'+f.id+'/original'} download>下载原件</a>}{f.mime!=='application/pdf'&&<button className="text-button" title={f.warning} disabled={converting||disabled} onClick={()=>void convert(f)}>{converting?'转换中…':'生成 AI 参考页'}</button>}{f.mime==='application/pdf'?<a className="text-button" href={contentUrl(f.id)} target="_blank" rel="noreferrer">查看<ExternalLink size={13}/></a>:<button className="text-button" onClick={()=>setPreview(f)}>查看</button>}<button className="icon-button danger-text" title={`删除 ${f.name}`} disabled={disabled} onClick={()=>void remove(f)}><Trash2 size={14}/></button></div></div>)}</div>:<p className="empty-line">可上传 PDF、DOC 或 DOCX。Word 文件会在本机转成 PDF，请在 AI 整理前核对公式和插图。</p>}
    {preview&&<Modal title={preview.name} onClose={()=>setPreview(null)}><Notice>这里只显示文字，公式和图片可能不完整。请点击“生成 AI 参考页”，再核对排版。</Notice><pre className="docx-text">{preview.text||'没有可提取的文字。'}</pre><a className="button" href={contentUrl(preview.id)}>下载原文件</a></Modal>}
  </section>;
}
