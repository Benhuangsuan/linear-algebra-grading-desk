import {randomUUID} from 'node:crypto';
import type {Express} from 'express';
import type {Store} from './store.js';
import type {Submission} from '../shared/domain.js';

// TEMP objects are connection-local. Trigger changes commit/roll back with the
// grade, including batch edits. A fresh process always has a new cursor prefix.
export function registerDesk(app:Express,store:Store,mockEnabled:boolean){
  const db=store.db,epoch=randomUUID();
  db.exec(`
    CREATE TEMP TABLE desk_clock(seq INTEGER, reset INTEGER);
    INSERT INTO desk_clock VALUES(0,0);
    CREATE TEMP TABLE desk_items(id TEXT PRIMARY KEY, aid TEXT, status TEXT, seq INTEGER);
    CREATE INDEX temp.desk_changes ON desk_items(seq);
    INSERT INTO desk_items SELECT id,assignment_id,json_extract(payload,'$.status'),0 FROM submissions;
    ${['INSERT','UPDATE'].map(op=>`
      CREATE TEMP TRIGGER desk_item_${op} AFTER ${op} ON main.submissions BEGIN
        UPDATE desk_clock SET seq=seq+1;
        INSERT INTO desk_items VALUES(NEW.id,NEW.assignment_id,json_extract(NEW.payload,'$.status'),(SELECT seq FROM desk_clock))
        ON CONFLICT(id) DO UPDATE SET status=excluded.status,seq=excluded.seq,aid=excluded.aid;
      END;`).join('')}
    CREATE TEMP TRIGGER desk_remove AFTER DELETE ON main.submissions BEGIN
      DELETE FROM desk_items WHERE id=OLD.id;
      UPDATE desk_clock SET seq=seq+1,reset=seq+1;
    END;
    ${['courses','assignments','files'].flatMap(table=>['INSERT','UPDATE','DELETE'].map(op=>`
      CREATE TEMP TRIGGER desk_${table}_${op} AFTER ${op} ON main.${table} BEGIN
        UPDATE desk_clock SET seq=seq+1,reset=seq+1;
      END;`)).join('')}
  `);
  const clock=db.prepare('SELECT seq,reset FROM desk_clock');
  const summary=db.prepare("SELECT aid AS id,count(*) AS total,sum(status='confirmed') AS confirmed FROM desk_items GROUP BY aid");
  const running=db.prepare("SELECT 1 FROM desk_items WHERE status IN ('queued','processing') LIMIT 1");
  const changes=db.prepare('SELECT s.payload FROM desk_items d JOIN submissions s ON s.id=d.id WHERE d.seq>? AND d.aid=? ORDER BY s.rowid');
  const files=db.prepare('SELECT payload FROM files WHERE assignment_id=? ORDER BY rowid');
  app.get('/api/desk',(req,res)=>{
    const scope=String(req.query.assignment??'');
    const {seq,reset}=clock.get() as {seq:number;reset:number};
    const prefix=epoch+'/'+scope+'/';
    const since=String(req.query.cursor??'');
    const prev=since.startsWith(prefix)?Number(since.slice(prefix.length)):-1;
    const full=!Number.isSafeInteger(prev)||prev<reset||prev>seq;
    const meta={cursor:prefix+seq,active:!!running.get()};
    if(!full&&prev===seq)return res.json(meta);
    const submissions=scope?changes.all(full?-1:prev,scope).map(r=>JSON.parse(String(r.payload)) as Submission):[];
    const counts=summary.all();
    if(!full)return res.json({...meta,counts,submissions});
    res.json({...meta,counts,snapshot:{courses:store.all('courses'),assignments:store.all('assignments'),
      files:scope?files.all(scope).map(r=>JSON.parse(String(r.payload))):[],submissions,provider:'mock',mockEnabled}});
  });
}
