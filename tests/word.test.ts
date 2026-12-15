import test from 'node:test'
import assert from 'node:assert/strict'
import AdmZip from 'adm-zip'
import {checkWord} from '../server/word.js'
import {inspectFile} from '../server/files.js'

test('只接受具有对应文件结构的 Word 参考文档',()=>{
 const bytes=Buffer.from('not a Word file')
 for(const ext of ['.doc','.docx'] as const)assert.throws(()=>checkWord(bytes,ext),/DOC/)
 const zip=new AdmZip()
 zip.addFile('other.xml',bytes)
 assert.throws(()=>checkWord(zip.toBuffer(),'.docx'),/缺少/)
})
test('参考文档允许普通超链接，拒绝外链图片和含宏的 DOCX',()=>{
 const zip=new AdmZip()
 zip.addFile('word/document.xml',Buffer.from('<document/>'))
 const rel=(type:string)=>zip.addFile('word/_rels/document.xml.rels',Buffer.from('<Relationships><Relationship Type="example/'+type+'" TargetMode="External" Target="https://example.invalid/"/></Relationships>'))
 rel('hyperlink')
 checkWord(zip.toBuffer(),'.docx')
 rel('image')
 assert.throws(()=>checkWord(zip.toBuffer(),'.docx'),/外部文件/)
 zip.addFile('word/vbaProject.bin',Buffer.from('test'))
 assert.throws(()=>checkWord(zip.toBuffer(),'.docx'),/宏/)
})
test('学生作业仍只接受 PDF',async()=>{
 for(const ext of ['doc','docx'])await assert.rejects(inspectFile(Buffer.from('test'),'student.'+ext,true),/PDF/)
})
