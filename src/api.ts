import {explain} from './messages';
// Only local timing, no query strings, identifiers or payloads.
let slow=0;
function slowSave(change:number){
  slow+=change;
  window.dispatchEvent(new CustomEvent('desk-saving',{detail:slow}));
}
export async function api<T>(path:string,method='GET',body?:unknown):Promise<T>{
  const start=performance.now();
  const save=/^\/submissions\/[^/]+\/(identity|review|reopen|manual)$/.test(path)&&method!=='GET';
  let notified=false;
  const timer=save?setTimeout(()=>{notified=true;slowSave(1)},5000):undefined;
  try{return await request<T>(path,method,body)}
  finally{
    clearTimeout(timer);if(notified)slowSave(-1);
    const ms=Math.round(performance.now()-start);
    if(ms>1500&&(save||path.startsWith('/desk?')))console.info('[作业批改]',save?'保存':'状态同步',ms,'ms');
  }
}
async function request<T>(path:string,method='GET',body?:unknown):Promise<T> {
  const form=body instanceof FormData;
  let response:Response;
  try {response=await fetch(`/api${path}`,{method,signal:path.startsWith("/desk?")?AbortSignal.timeout(15000):undefined,headers:body&&!form?{'Content-Type':'application/json'}:undefined,body:body?(form?body:JSON.stringify(body)):undefined});}
  catch(e){if(e instanceof DOMException&&e.name==="TimeoutError")throw new Error("同步超时，已保留当前页面，请稍后重试。");if(method!=="GET"&&path.startsWith("/submissions/"))throw new Error("未收到保存结果，请先核对最新记录，避免重复提交。");throw new Error('连不上本机的批改服务。请确认平台已启动，再重试。');}
  let data:unknown;
  try {data=await response.json();}catch {throw new Error('平台没能读取服务器返回的内容。请先保留未保存的修改，再刷新页面。');}
  if(!response.ok)throw new Error(typeof data==='object'&&data!==null&&'error'in data?explain(String(data.error)):'请求失败');
  return data as T;
}
export const contentUrl=(id:string)=>`/api/files/${encodeURIComponent(id)}/content`;
