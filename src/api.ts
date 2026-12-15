import {explain} from './messages';
export async function api<T>(path:string,method='GET',body?:unknown):Promise<T> {
  const form=body instanceof FormData;
  let response:Response;
  try {response=await fetch(`/api${path}`,{method,headers:body&&!form?{'Content-Type':'application/json'}:undefined,body:body?(form?body:JSON.stringify(body)):undefined});}
  catch {throw new Error('连不上本机的批改服务。请确认平台已启动，再重试。');}
  let data:unknown;
  try {data=await response.json();}catch {throw new Error('平台没能读取服务器返回的内容。请先保留未保存的修改，再刷新页面。');}
  if(!response.ok)throw new Error(typeof data==='object'&&data!==null&&'error'in data?explain(String(data.error)):'请求失败');
  return data as T;
}
export const contentUrl=(id:string)=>`/api/files/${encodeURIComponent(id)}/content`;
