import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {renderPdf as render} from './pdf.js';
import {AiError} from './config.js';

type Args=Parameters<typeof render>;
type Result=Awaited<ReturnType<typeof render>>;
if(!isMainThread&&parentPort){
  parentPort.on('message',async(args:Args)=>{
    try{parentPort!.postMessage({images:await render(...args)})}
    catch(e){
      const err=e instanceof AiError?e:new AiError('pdf_render','PDF 渲染失败，请检查原稿。');
      parentPort!.postMessage({error:[err.code,err.message,err.retryable,err.diagnostic]});
    }
  });
}

// Serialize expensive rasterization, keeping the HTTP loop free for edits.
// In source mode the TS loader may not be available in child threads.
let worker:Worker|undefined;
let tail=Promise.resolve();
let idle:NodeJS.Timeout|undefined;
function execute(args:Args):Promise<Result>{
  clearTimeout(idle);
  const w=worker??=new Worker(new URL(import.meta.url),{env:{}});
  w.ref();
  return new Promise<Result>((resolve,reject)=>{
    const stop=()=>{
      w.off('message',finish);w.off('error',fail);w.off('exit',fail);
    };
    const fail=()=>{
      stop();worker=undefined;
      void w.terminate();
      reject(new AiError('pdf_render','本地 PDF 处理线程中断，请重试。'));
    };
    function finish(data:{images:Result;error?:ConstructorParameters<typeof AiError>}){
      stop();w.unref();
      idle=setTimeout(()=>{if(worker===w){worker=undefined;void w.terminate()}},60000).unref();
      if(data.error)reject(new AiError(...data.error));else resolve(data.images);
    }
    w.once('message',finish);w.once('error',fail);w.once('exit',fail);
    try{w.postMessage(args)}catch{fail()}
  });
}
export function renderPdf(...args:Args){
  if(!isMainThread||import.meta.url.endsWith('.ts'))return render(...args);
  const next=tail.then(()=>execute(args));
  tail=next.then(()=>{},()=>{});
  return next;
}
