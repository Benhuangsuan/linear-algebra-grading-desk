import {testDirectory} from './fixtures.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server/app.js';
import {blankConfig} from '../shared/domain.js';

test('工作台隔离作业、增量同步、回滚、删除和重启',async()=>{
  const dir=testDirectory('desk-');
  let cursor='';
  for(const restart of [false,true]){
    const h=createApp(dir,{env:{}}),db=h.store;
    const server=h.app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/';
    const get=async(path:string)=>{const r=await fetch(base+path);assert.equal(r.status,200);return r.json()};
    const read=(id='a')=>get('desk?assignment='+id+'&cursor='+encodeURIComponent(cursor));
    try{
      if(restart){
        const result=await read();
        assert.equal(result.snapshot.submissions.length,1);
        assert.notEqual(result.cursor,cursor);
        continue;
      }
      db.put('courses',{id:'c',name:'Demo',createdAt:''});
      for(const id of ['a','b']){
        db.put('assignments',{id,courseId:'c',title:id,scope:'',description:'',version:1,config:blankConfig(),createdAt:'',archived:false});
        db.put('files',{id,assignmentId:id,kind:'student',name:id+'.pdf'});
        db.put('submissions',{id,assignmentId:id,fileId:id,studentName:id,studentId:'',status:'review',revision:1});
      }
      assert.equal((await get('state')).submissions.length,2);
      const home=await read('');
      assert.equal(home.snapshot.submissions.length,0);
      assert.equal(home.counts.length,2);
      const first=await read();
      assert.equal(first.snapshot.files.length,1);
      assert.equal(first.snapshot.submissions.length,1);
      cursor=first.cursor;
      const change=(status:string)=>db.put('submissions',{...first.snapshot.submissions[0],status,revision:2});
      assert.throws(()=>db.transaction(()=>{change('processing');throw Error('rollback')}));
      assert.deepEqual(await read(),{cursor,active:false});
      change('processing');
      const delta=await read();
      assert.equal(delta.active,true);
      assert.equal(delta.submissions[0].status,'processing');
      cursor=delta.cursor;
      assert.equal((await read('b')).snapshot.submissions[0].id,'b');
      change('confirmed');
      assert.equal((await read()).counts.find((c:{id:string})=>c.id==='a').confirmed,1);
      db.delete('files','b');
      const reset=await read();
      assert.equal(reset.snapshot.submissions.length,1);
      assert.equal(reset.counts.length,1);
      cursor=reset.cursor;
    }finally{server.close();h.close()}
  }
});
