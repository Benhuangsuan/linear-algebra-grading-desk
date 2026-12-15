import {existsSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,unlink,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import AdmZip from 'adm-zip'
import {inspectFile} from './files.js'
import type {StoredFile} from '../shared/domain.js'

const run=promisify(execFile)
let tail:Promise<void>=Promise.resolve()
export function checkWord(bytes:Buffer,ext:'.doc'|'.docx'){
 if(ext==='.doc'){
   if(!bytes.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex'))||!bytes.includes(Buffer.from('WordDocument','utf16le')))throw Error('无法读取这份 DOC。请用 Word 打开原件，另存为 DOCX 后再上传。')
   return
 }
 let zip:AdmZip
 try{zip=new AdmZip(bytes)}catch{throw Error('文件不是有效的 DOCX，请检查原件。')}
 const entries=zip.getEntries()
 if(!zip.getEntry('word/document.xml'))throw Error('文件缺少 Word 文档结构')
 if(entries.length>3000||entries.reduce((n,e)=>n+e.header.size,0)>100*1024*1024)throw Error('DOCX 解压内容过大')
 if(entries.some(e=>/vbaProject\.bin$/i.test(e.entryName)))throw Error('文档含有宏。请另存为不含宏的 DOCX 或 PDF 后上传。')
 for(const entry of entries.filter(e=>e.entryName.endsWith('.rels'))){
   const links=entry.getData().toString('utf8').match(/<Relationship\s[^>]*>/g)??[]
   if(links.some(x=>/TargetMode=["']External["']/i.test(x)&&!/\/hyperlink["']/i.test(x)))throw Error('文档引用了外部文件。请把图片等内容嵌入 Word，或导出为 PDF 后上传。')
 }
}
async function exportPdf(source:string,dest:string){
 if(process.platform!=='win32')throw Error('本机需要 Windows 桌面版 Word 才能转换。也可上传导出的 PDF。')
 const args=['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('scripts/render-word.ps1'),source,dest]
 try{
   await run('powershell.exe',args,{windowsHide:true,timeout:120000})
 }catch(e){
   throw Error((e as {killed?:boolean}).killed?'Word 转换超时。请检查文档是否有密码或需要手动确认。':'Word 未能生成完整的参考页。请确认本机 Word 可正常打开这份文件，解除密码保护后重试，或上传导出的 PDF。')
 }finally{
   if(existsSync(dest+'.owner')){
     await run('powershell.exe',[...args,'-Cleanup'],{windowsHide:true,timeout:15000}).catch(()=>console.warn('请检查后台 Word 是否已退出。'))
     await unlink(dest+'.owner').catch(()=>{})
   }
 }
}
export async function wordPages(uploads:string,id:string,ext:'.doc'|'.docx',name:string){
 if(!/^[a-f0-9-]+$/.test(id))throw Error('文件路径无效')
 const source=resolve(uploads,id+ext)
 const temp=resolve(uploads,randomUUID()+'.pdf')
 const task=tail.then(()=>exportPdf(source,temp))
 tail=task.catch(()=>{})
 try{
   await task
   const bytes=await readFile(temp)
   const info=await inspectFile(bytes,name+'.pdf',false)
   const diskName=id+'.pdf'
   await writeFile(join(uploads,diskName),bytes,{flag:'wx'})
   return {diskName,mime:info.mime,size:bytes.length,pages:info.pages,text:info.text,warning:info.warning,referenceLayout:info.referenceLayout,wordOriginal:id+ext} satisfies Partial<StoredFile>
 }finally{await unlink(temp).catch(()=>{})}
}
