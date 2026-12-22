import type {Express} from 'express';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {Store} from './store.js';
import {validateRows,type Judgment,type Submission,type StoredFile,type Assignment} from '../shared/domain.js';
import {latestPapers,planEdit,type UndoInfo} from '../shared/by-question.js';

const request=z.object({
  group:z.string().min(1).max(1200),
  targets:z.array(z.object({id:z.string(),revision:z.number().int()})).min(1).max(1000),
  correction:z.enum(['keep','replace','clear']).optional(),
  cancel:z.boolean(),note:z.string().trim().max(2000),reason:z.string().trim().min(1).max(10000).optional()
}).strict().refine(b=>b.correction?!b.cancel&&b.reason===undefined&&(b.correction==='replace')===!!b.note:b.reason===undefined?b.cancel||b.note.length>0:!b.cancel&&!b.note,'请选择一种批量操作');
type Undo={id:string;key:string;items:{id:string;revision:number;before:Judgment}[]};

export function registerQuestionBatch(app:Express,store:Store,
  save:(s:Submission,action:string)=>Submission,fail:(code:number,message:string)=>never){
  const path='/api/assignments/:id/question-batch';
  store.db.exec('CREATE TABLE IF NOT EXISTS question_undo(assignment_id TEXT PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,payload TEXT NOT NULL)');
  // Discard the undo snapshot when its corresponding submission is deleted.
  store.db.exec(`CREATE TRIGGER IF NOT EXISTS question_undo_cleanup AFTER DELETE ON submissions
    BEGIN DELETE FROM question_undo WHERE assignment_id=OLD.assignment_id
    AND EXISTS(SELECT 1 FROM json_each(question_undo.payload, '$.items') WHERE json_extract(value, '$.id')=OLD.id);
    END`);
  function ensureOpen(id:string){
    const a=store.get<Assignment>('assignments',id);
    if(!a||a.archived)fail(409,'作业已归档或已删除。');
  }
  function read(id:string):Undo|undefined{
    const record=store.db.prepare('SELECT payload FROM question_undo WHERE assignment_id=?').get(id);
    return record?JSON.parse(String(record.payload)):undefined;
  }
  function match(assignment:string,t:{id:string;revision:number}){
    const s=store.get<Submission>('submissions',t.id);
    return s?.assignmentId===assignment&&s.status==='review'&&s.revision===t.revision?s:undefined;
  }
  function write(s:Submission,rows:Judgment[],action:string){
    const file=store.get<StoredFile>('files',s.fileId);
    if(!file||!s.grade)return fail(409,'作业或评分已变化，请刷新。');
    const errors=validateRows(s.grade.config,rows,file.pages??1);
    if(errors.length)fail(400,errors.join('；'));
    return save({...s,review:rows},action);
  }
  function info(a:string,u:Undo):UndoInfo{
    return {id:u.id,key:u.key,count:u.items.length,valid:u.items.every(t=>!!match(a,t))};
  }
  app.get(path,(req,res)=>{
    const a=String(req.params.id),u=read(a);
    res.json(u?info(a,u):null);
  });
  app.post(path,(req,res)=>{
    const a=String(req.params.id),b=request.parse(req.body);
    const result=store.transaction(()=>{
      ensureOpen(a);
      const papers=latestPapers(store.all<Submission>('submissions').filter(s=>s.assignmentId===a),'ai');
      const allowed=new Set(papers.map(s=>s.id));
      const seen=new Set<string>();
      const undo:Undo={id:randomUUID(),key:'',items:[]};
      for(const t of b.targets){
        const s=match(a,t);
        if(!s||seen.has(t.id)||!allowed.has(t.id))return fail(409,'学生记录已变化、已确认或重复，整批未修改，请刷新。');
        seen.add(t.id);
        const plan=(()=>{try{return planEdit(s,b.group,b)}catch(e){return fail(409,(e as Error).message)}})();
        if(!plan.changed)continue;
        const action=b.correction?({keep:'保留选做题备注',replace:'覆盖选做题备注',clear:'撤销选做题备注'})[b.correction]:[b.cancel&&plan.before.deduction?'取消扣分':'',b.reason?'覆盖扣分理由':'',b.note?'追加备注':'',
          !b.cancel&&plan.before.deduction?'保留扣分并复核':''].filter(Boolean).join('、');
        const next=write(s,plan.updated,'按题批量'+action+' · '+plan.before.key);
        undo.key=plan.before.key;
        undo.items.push({id:s.id,revision:next.revision,before:plan.before});
      }
      if(!undo.items.length)return fail(400,'所选评分没有变化。');
      store.db.prepare('INSERT OR REPLACE INTO question_undo(assignment_id,payload) VALUES(?,?)').run(a,JSON.stringify(undo));
      return info(a,undo);
    });
    res.json(result);
  });
  app.post(path+'/undo',(req,res)=>{
    const a=String(req.params.id),id=z.object({id:z.string().uuid()}).parse(req.body).id;
    store.transaction(()=>{
      ensureOpen(a);
      const u=read(a);
      if(!u||u.id!==id)return fail(409,'最近一次批量修改已变化或已撤销。');
      for(const t of u.items){
        const s=match(a,t);
        if(!s?.review||!s.review.some(r=>r.key===u.key))return fail(409,'批量操作后已有记录变更，本次未撤销任何内容。');
        write(s,s.review.map(r=>r.key===u.key?t.before:r),'撤销按题批量修改 · '+u.key);
      }
      store.db.prepare('DELETE FROM question_undo WHERE assignment_id=?').run(a);
    });
    res.json({ok:true});
  });
}
