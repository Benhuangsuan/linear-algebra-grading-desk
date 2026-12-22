import {QuestionDesk} from './QuestionDesk';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Layers, ArrowLeft, ChevronDown, Settings2, NotebookPen, LayoutGrid, BookOpen, Plus, ChevronRight, HelpCircle, FolderOpen } from 'lucide-react';
import { type Assignment, type Course, type State } from '../shared/domain';
import { courseConfig } from '../shared/course';
import { api } from './api';
import { Modal, Notice, ActionMenu, useBeforeUnload } from './components';
import { ConfigEditor } from './ConfigEditor';
import { GRADING_GUIDANCE_LIMIT } from '../shared/domain';
import { ReviewWorkspace } from './ReviewWorkspace';
import './styles.css';
import {APP_VERSION} from '../shared/version';

const initial=new URLSearchParams(window.location.search);
type Tab='students'|'questions'|'settings';
const warm=document.documentElement.dataset.theme==="warm";function App(){
  const [state,setState]=useState<State|null>(null);const [courseId,setCourseId]=useState(initial.get('course')??'');
  const [assignmentId,setAssignmentId]=useState(initial.get('assignment')??'');const [tab,setTab]=useState<Tab>(initial.get('tab')==='questions'?'questions':initial.get('tab')==='settings'?'settings':'students');
  const [error,setError]=useState('');const [dirty,setDirty]=useState(false);const [help,setHelp]=useState(false);
  const [courseModal,setCourseModal]=useState<Course|'new'|null>(null);const [newAssignment,setNewAssignment]=useState(false);const [showArchived,setShowArchived]=useState(false);
  useBeforeUnload(dirty);
  const refreshId=useRef(0);
  const refresh=useCallback(async()=>{const id=++refreshId.current;const next=await api<State>('/state');if(id===refreshId.current){setState(next);setError('');}},[]);
  const handleError=useCallback((e:unknown)=>setError(e instanceof Error?e.message:'操作失败'),[]);
  useEffect(()=>{const sync=()=>void refresh().catch(handleError);const visible=()=>{if(document.visibilityState==='visible')sync();};sync();window.addEventListener('focus',sync);document.addEventListener('visibilitychange',visible);return()=>{window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',visible);};},[refresh,handleError]);
  const queued=state?.submissions.some(s=>['queued','processing'].includes(s.status));
  useEffect(()=>{if(!queued)return;const timer=setInterval(()=>void refresh().catch(handleError),1000);return()=>clearInterval(timer);},[queued,refresh,handleError]);
  const course=state?.courses.find(c=>c.id===courseId)??state?.courses[0];
  const assignment=state?.assignments.find(a=>a.id===assignmentId&&a.courseId===course?.id);
  const assignments=state?.assignments.filter(a=>a.courseId===course?.id)??[];
  const files=state?.files.filter(f=>f.assignmentId===assignment?.id)??[];
  const submissions=state?.submissions.filter(s=>s.assignmentId===assignment?.id)??[];
  useEffect(()=>{if(!state)return;const query=new URLSearchParams();if(course)query.set('course',course.id);if(assignment){query.set('assignment',assignment.id);query.set('tab',tab);}window.history.replaceState(null,'',`${window.location.pathname}${query.size?'?'+query:''}`);},[state,course?.id,assignment?.id,tab]);
  function navigate(action:()=>void){if(dirty&&!window.confirm('有未保存的修改，确定放弃并离开？'))return;setDirty(false);action();}
  async function removeCourse(){if(!course||!window.confirm(`删除课程“${course.name}”吗？课程里的所有作业和成绩也会一起删除。`))return;try{await api(`/courses/${course.id}`,'DELETE');setCourseId('');setAssignmentId('');await refresh();}catch(e){handleError(e);}}
  async function removeAssignment(a:Assignment){if(!window.confirm(`删除“${a.title}”吗？这次作业的所有文件和成绩也会一起删除。`))return;try{await api(`/assignments/${a.id}`,'DELETE');setAssignmentId('');await refresh();}catch(e){handleError(e);}}
  async function archive(a:Assignment){try{await api(`/assignments/${a.id}`,'PATCH',{archived:!a.archived});setAssignmentId('');await refresh();}catch(e){handleError(e);}}
  function open(a:Assignment){navigate(()=>{setAssignmentId(a.id);setTab('students');});}
  return <div className={warm?"app warm":"app"}>

<main><header className="navline"><div className="wrap">
<button className="logo" onClick={()=>navigate(()=>setAssignmentId(''))}><i>{warm?<NotebookPen size={23}/>:<Layers size={23}/>}</i>作业批改</button>
<div className="switch"><BookOpen size={16}/><select aria-label="切换课程" value={course?.id||''} onChange={e=>{const id=e.target.value;navigate(()=>{setCourseId(id);setAssignmentId('')})}}>{state?.courses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><ChevronDown size={14}/></div>
<button className="icon-button" title="新增课程" aria-label="新增课程" onClick={()=>navigate(()=>{setAssignmentId('');setCourseModal('new')})}><Plus size={18}/></button>
{warm&&course&&<nav className="rail" aria-label="切换作业"><button className={!assignment?'current':''} onClick={()=>navigate(()=>setAssignmentId(''))}><LayoutGrid size={18}/>课程作业</button>{assignments.filter(a=>!a.archived).map(a=><button className={assignment?.id===a.id?'current':''} key={a.id} title={a.title} onClick={()=>navigate(()=>open(a))}>{a.title}</button>)}</nav>}<button className="guide" onClick={()=>setHelp(true)}><HelpCircle size={17}/><span>使用说明</span></button>
</div></header>
      {error&&<div className="connection-error"><Notice tone="danger">{error}<button className="text-button" onClick={()=>void refresh().catch(handleError)}>重试连接</button></Notice></div>}
      {!state?<div className="loading-state">{error?'本地服务未连接':'正在打开…'}</div>:!course?<div className="content"><div className="empty-state"><FolderOpen size={32}/><h1>创建第一门课程</h1><button className="primary" onClick={()=>setCourseModal('new')}><Plus size={16}/>创建课程</button></div></div>:!assignment?<div className="content course-page">
        <div className="page-heading"><div className="heroText"><h1>{course.name}</h1></div><div className="toolbar"><button className="primary" onClick={()=>setNewAssignment(true)}><Plus size={16}/>新建作业</button><ActionMenu label="课程操作"><button onClick={()=>setCourseModal(course)}>课程设置</button><button className="danger-text" onClick={()=>void removeCourse()}>删除课程</button></ActionMenu></div></div>
        <div className="section-heading course-list-title"><h2>课程作业</h2><label className="checkbox"><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/>显示归档</label></div>
        <div className="assignment-list"><div className="assignment-list-heading"><span>名称</span><span>范围</span><span>确认进度</span><span/></div>
          {assignments.filter(a=>showArchived||!a.archived).map((a,i)=>{const ss=state.submissions.filter(s=>s.assignmentId===a.id);const n=ss.filter(s=>s.status==='confirmed').length;const done=n===ss.length&&n>0;return <div className={'assignment-row '+(done?'done':'')} key={a.id}><button className="assignment-open" onClick={()=>open(a)}><strong>{a.title}</strong>{a.archived&&<span className="row-state">已归档</span>}</button><span className="range">{a.scope?'习题 '+a.scope:'未设定范围'}</span>
<div className="meter">{ss.length?<><progress aria-label="确认进度" value={n} max={ss.length}/><span>{n} / {ss.length}</span></>:<span>待上传</span>}</div><ActionMenu label={`作业操作 ${a.title}`}><button onClick={()=>{open(a);setTab('settings');}}>编辑设置</button><button onClick={()=>void archive(a)}>{a.archived?'取消归档':'归档作业'}</button><button className="danger-text" onClick={()=>void removeAssignment(a)}>删除作业</button></ActionMenu></div>;})}
          {!assignments.filter(a=>showArchived||!a.archived).length&&<div className="list-empty">还没有作业，点击「新建作业」开始。</div>}
        </div>
      </div>:<><div className="assignment-header"><div className="page-heading"><button className="back" title="返回课程作业" aria-label="返回课程作业" onClick={()=>navigate(()=>setAssignmentId(''))}><ArrowLeft size={21}/></button><div><h1>{assignment.title}</h1></div>{tab!=='settings'&&<button className="settingsLink qd-link" onClick={()=>navigate(()=>setTab(tab==='questions'?'students':'questions'))}><Layers size={17}/>{tab==='questions'?'返回学生作业':'按题复核'}</button>}<button className="settingsLink" onClick={()=>navigate(()=>setTab(tab==='settings'?'students':'settings'))}>{tab!=='settings'?<><Settings2 size={17}/>作业设置</>:'返回学生作业'}</button><ActionMenu label="当前作业操作"><button onClick={()=>navigate(()=>void archive(assignment))}>{assignment.archived?'取消归档':'归档作业'}</button><button className="danger-text" onClick={()=>navigate(()=>void removeAssignment(assignment))}>删除作业</button></ActionMenu></div></div>
        <div className="content assignment-content">{assignment.archived&&<Notice>作业已归档。需要继续批改时，请先取消归档。</Notice>}{tab==='questions'?<QuestionDesk key={assignment.id} assignment={assignment} submissions={submissions} files={files} onRefresh={refresh}/>:tab==='students'?<ReviewWorkspace key={assignment.id} assignment={assignment} courseGuidance={course.aiGradingInstructions??''} submissions={submissions} files={files} onRefresh={refresh} onDirty={setDirty} mockEnabled={!!state?.mockEnabled} onSetup={()=>navigate(()=>setTab('settings'))}/>:<ConfigEditor key={`${assignment.id}:${assignment.version}`} assignment={assignment} files={files} onSaved={refresh} onDirty={setDirty}/>}</div>
      </>}
    </main>
    {courseModal&&<CourseModal course={courseModal} onClose={()=>setCourseModal(null)} onSaved={async id=>{setCourseModal(null);setCourseId(id);setAssignmentId('');await refresh();}}/>}
    {newAssignment&&course&&<AssignmentModal course={course} assignments={assignments} onClose={()=>setNewAssignment(false)} onSaved={async a=>{setNewAssignment(false);setAssignmentId(a.id);setTab('settings');await refresh();}}/>}
    {help&&<Modal title={"使用说明 · "+APP_VERSION} onClose={()=>setHelp(false)}><p>在“作业设置”上传参考答案，点击“整理参考答案”。默认使用 AI 识别，也可以选择免费整理。核对题目清单后，点击“保存设置”，再上传学生作业。</p><p>可以直接人工评分。使用 AI 时，请先去掉文件里的姓名、学号等信息，再勾选作业，点击“AI 批改”，核对规则、预算和发送范围。</p><p>点击姓名查看原稿，点击学号修改身份信息，点击分数修改评分。展开扣分详情可查看备注或向 AI 追问。</p></Modal>}
  </div>;
}

function CourseModal({course,onClose,onSaved}:{course:Course|'new';onClose:()=>void;onSaved:(id:string)=>Promise<void>}) {
  const [name,setName]=useState(course==='new'?'':course.name);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [aiGradingInstructions,setAiGradingInstructions]=useState(course==='new'?'':course.aiGradingInstructions??'');
  return <Modal title={course==='new'?'新建课程':'课程设置'} onClose={onClose}><form onSubmit={e=>{e.preventDefault();setBusy(true);void api<Course>(course==='new'?'/courses':`/courses/${course.id}`,course==='new'?'POST':'PATCH',{name,aiGradingInstructions}).then(c=>onSaved(course==='new'?c.id:course.id)).catch(e=>setError(e instanceof Error?e.message:'保存失败')).finally(()=>setBusy(false));}}><label>课程名称<input required autoFocus maxLength={200} value={name} placeholder="线性代数与几何" onChange={e=>setName(e.target.value)}/></label><label>AI 批改说明（本课程通用）<textarea rows={4} maxLength={GRADING_GUIDANCE_LIMIT} value={aiGradingInstructions} onChange={e=>setAiGradingInstructions(e.target.value)}/></label>{error&&<Notice tone="danger">{error}</Notice>}<div className="modal-actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy}>保存课程</button></div></form></Modal>;
}
function AssignmentModal({course,assignments,onClose,onSaved}:{course:Course;assignments:Assignment[];onClose:()=>void;onSaved:(a:Assignment)=>Promise<void>}) {
  const [title,setTitle]=useState('');const [scope,setScope]=useState('');const [copyFrom,setCopyFrom]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  return <Modal title="新建作业" onClose={onClose}><form onSubmit={e=>{e.preventDefault();setBusy(true);void api<Assignment>('/assignments','POST',{courseId:course.id,title,scope,description:'',config:courseConfig(),copyFrom:copyFrom||undefined}).then(onSaved).catch(e=>setError(e instanceof Error?e.message:'创建失败')).finally(()=>setBusy(false));}}><label>作业名称<input required autoFocus maxLength={200} value={title} placeholder="第 1 次作业" onChange={e=>setTitle(e.target.value)}/></label><label>作业范围<input value={scope} maxLength={2000} placeholder="例如 1.1-1.3 或补充章第 1 至 4 节" onChange={e=>setScope(e.target.value)}/></label>{assignments.length>0&&<details className="quiet-details"><summary>复制已有作业的设置</summary><select aria-label="复制配置" value={copyFrom} onChange={e=>setCopyFrom(e.target.value)}><option value="">不复制</option>{assignments.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></details>}{error&&<Notice tone="danger">{error}</Notice>}<div className="modal-actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy}>创建作业</button></div></form></Modal>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
