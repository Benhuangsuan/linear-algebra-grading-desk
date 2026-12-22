import {chromium,expect} from '@playwright/test';
import {existsSync} from 'node:fs';
import {once} from 'node:events';
import {resolve,join} from 'node:path';
import express from 'express';
import {createApp} from '../server/app.js';
import {courseConfig} from '../shared/course.js';
import {referenceSections} from '../shared/reference.js';
import type {State,Assignment,StoredFile} from '../shared/domain.js';
import {testDirectory,syntheticPdf} from '../tests/fixtures.js';
import {batchResponse} from '../tests/reference-batch-fixtures.js';

const dir=testDirectory('optional-browser-');
const note='6.3 小节全部选做，6.4 小节第 12、18、24 题选做。';
const materials=await Promise.all(['6.3','6.4'].map(async section=>({
  name:section+' 参考答案.pdf',mimeType:'application/pdf',
  buffer:Buffer.from(await syntheticPdf('习题'+section+' 参考答案\n注：奇数题仅检查完成，偶数题需批改。\n奇数题：\n习题'+section+'，题目1,3\n偶数题答案：\n'+(section==='6.3'?[2]:[12,18,20,24]).map(n=>n+'. 求矩阵的秩\n参考解：2').join('\n')))
})));
const sent:string[]=[];
const runtime=createApp(dir,{env:{AI_ALLOW_PAID:'true',DEEPSEEK_API_KEY:'fixture-only'},fetcher:async(_u,init)=>{
  const body=JSON.parse(String(init?.body)),context=JSON.parse(body.messages[1].content[0].text);
  const file=runtime.store.all<StoredFile>('files').find(f=>referenceSections(f).join()===context.sections.join())!;
  const response=batchResponse(file,context.pages);
  if(context.material){
    sent.push(context.assignmentInstructions);
    for(const q of response.questions)if(q.section==='6.3'||['12','18','24'].includes(q.number))
      Object.assign(q,{optionalEvidence:q.section==='6.3'?'6.3 小节全部选做':'6.4 小节第 12、18、24 题选做'});
  }
  return Response.json({choices:[{message:{content:JSON.stringify(response)},finish_reason:'stop'}],usage:{prompt_tokens:2000,completion_tokens:500}});
}});
runtime.app.use(express.static(resolve('dist')));
runtime.app.use(runtime.errorHandler);
const server=runtime.app.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+(server.address() as {port:number}).port;
const executablePath=process.env.BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser=await chromium.launch({executablePath,headless:true});
const page=await browser.newPage({viewport:{width:1380,height:940}});
page.setDefaultTimeout(30000);
const errors:string[]=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('dialog',d=>void d.accept());
async function req<T>(path:string,body?:unknown):Promise<T>{
  const r=await page.request.fetch(url+'/api'+path,{method:body?'POST':'GET',data:body});
  expect(r.ok(),await r.text()).toBe(true);return await r.json() as T;
}
try{
  const c=await req<{id:string}>('/courses',{name:'线性代数与几何'});
  const a=await req<Assignment>('/assignments',{courseId:c.id,title:'第 8 次作业',scope:'6.3、6.4',description:'',config:courseConfig()});
  await page.goto(url+'/?course='+c.id+'&assignment='+a.id+'&tab=settings');
  await page.getByLabel('添加文件',{exact:true}).setInputFiles(materials);
  await expect(page.locator('.material-row')).toHaveCount(2);
  const helper=page.getByRole('region',{name:'AI 辅助整理'});
  const instructions=page.getByLabel(/本次作业补充说明/);
  await instructions.fill('6.3 选做');
  await helper.getByRole('button',{name:'预估费用',exact:true}).click();
  const start=helper.getByRole('button',{name:'开始 AI 整理',exact:true});
  await expect(start).toBeEnabled();
  await instructions.fill(note);
  await expect(start).toBeDisabled();
  await helper.getByRole('button',{name:'预估费用',exact:true}).click();
  await start.click();
  await helper.getByRole('button',{name:'核对整理结果',exact:true}).click();
  expect(sent).toEqual([note,note]);
  const task=await req<{config:Assignment['config']}>('/assignments/'+a.id+'/reference-ai/tasks/latest');
  expect(task.config.questions.filter(q=>q.optionalFeedback)).toHaveLength(6);
  const dialog=page.getByRole('dialog',{name:'检查整理出的题目'});
  await expect(dialog).toContainText('选做题 · 6 题');
  expect(await dialog.locator('.optional-preview input:checked').count()).toBe(6);
  await dialog.screenshot({path:join(dir,'preview.png')});
  await page.setViewportSize({width:390,height:930});
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({width:1380,height:940});
  await dialog.getByLabel('6.4 / 18').uncheck();
  await dialog.getByRole('button',{name:'加入清单并采用所选规则'}).click();
  const disclosure=page.locator('.question-disclosure');
  await disclosure.locator('summary').click();
  await expect(disclosure.locator('.optional-label')).toHaveCount(3);
  await disclosure.getByRole('button',{name:'调整 6.4 / 18',exact:true}).click();
  await page.getByLabel('检查方式',{exact:true}).selectOption('optional');
  await expect(page.getByLabel('漏做扣分',{exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'应用调整',exact:true}).click();
  await expect(disclosure.locator('.optional-label')).toHaveCount(4);
  await disclosure.locator('.question-table-scroll').evaluate(e=>e.scrollTop=e.scrollHeight);
  await disclosure.locator('.question-table-scroll').screenshot({path:join(dir,'list.png')});
  const done=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().includes('/api/assignments/'));
  await page.getByRole('button',{name:/^保存设置/}).click();
  expect((await done).status()).toBe(200);
  await page.reload();
  const saved=(await req<State>('/state')).assignments[0];
  expect(saved.aiGradingInstructions).toBe(note);
  expect(saved.config.questions.filter(q=>q.optionalFeedback&&q.errorPenalty===0&&q.missingPenalty===0&&!q.required)).toHaveLength(6);
  expect(saved.config.questions.find(q=>q.number==='20')?.errorPenalty).toBe(.1);
  await page.getByLabel(/本次作业补充说明/).fill('6.4 小节部分题目选做');
  await helper.getByRole('button',{name:'核对整理结果',exact:true}).click();
  await expect(dialog).toContainText('选做范围待核对');
  expect(sent.length).toBe(2);
  await dialog.getByRole('button',{name:'暂不添加，保持现有题目'}).click();
  const original='6.6小节的作业都是选做的（不论奇偶题）';
  const b=await req<Assignment>('/assignments',{courseId:c.id,title:'第 9 次作业',scope:'6.6',description:'',config:courseConfig()});
  await page.goto(url+'/?course='+c.id+'&assignment='+b.id+'&tab=settings');
  await page.getByLabel('添加文件',{exact:true}).setInputFiles({
    name:'6.6 参考答案.pdf',mimeType:'application/pdf',
    buffer:Buffer.from(await syntheticPdf('习题6.6 参考答案\n注：奇数题仅检查完成，偶数题需批改。\n奇数题：\n习题6.6，题目3,11\n偶数题答案：\n14. 求矩阵的秩\n参考解：2\n20. 求单位矩阵的逆\n参考解：单位矩阵本身。'))
  });
  await expect(page.locator('.material-row')).toHaveCount(1);
  await instructions.fill(original);
  await helper.getByRole('button',{name:'预估费用',exact:true}).click();
  await start.click();
  await helper.getByRole('button',{name:'核对整理结果',exact:true}).click();
  await expect(dialog).toContainText('选做题 · 4 题');
  await expect(dialog).not.toContainText('选做范围待核对');
  const load66=async()=>(await req<State>('/state')).assignments.find(item=>item.id===b.id)!;
  const save66=async()=>{
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/assignments/'+b.id));
    await page.getByRole('button',{name:/^保存设置/}).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByRole('button',{name:'保存设置',exact:true})).toBeEnabled();
    await page.reload();
  };
  const numbers=['3','11','14','20'];
  const checkbox=(n:string)=>dialog.getByRole('checkbox',{name:'6.6 / '+n+(['3','11'].includes(n)?'（跳过）':''),exact:true});
  for(const n of numbers)await expect(checkbox(n)).toBeChecked();
  await expect(dialog).toContainText('仅有题号，跳过批改（2）');
  await expect(dialog).toContainText('将添加的新题（2）');
  await dialog.screenshot({path:join(dir,'section66.png')});
  // Reproduce a previously saved list with the old odd/even rules.
  for(const n of numbers)await checkbox(n).uncheck();
  await dialog.getByRole('button',{name:'加入清单并采用所选规则'}).click();
  await save66();
  const before=await load66();
  expect(before.config.questions.filter(q=>q.optionalFeedback)).toHaveLength(0);
  const repair=page.getByRole('button',{name:'将这 4 题设为选做'});
  await expect(repair).toBeVisible();
  await page.locator('.settings-section').first().screenshot({path:join(dir,'existing66.png')});
  await page.locator('.settings-section .optional-preview').getByRole('button',{name:'取消',exact:true}).click();
  await expect(repair).toHaveCount(0);
  await expect(instructions).toHaveValue(original);
  expect(await load66()).toEqual(before);
  await expect(page.getByRole('button',{name:'保存设置',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'重新查看选做建议'}).click();
  await expect(repair).toBeVisible();
  await page.locator('.settings-section .optional-preview').getByRole('button',{name:'取消',exact:true}).click();
  await instructions.fill('6.6 第14题选做');
  await expect(page.getByRole('button',{name:'将这 1 题设为选做'})).toBeVisible();
  await instructions.fill(original);
  await repair.click();
  await expect(repair).toHaveCount(0);
  expect((await load66()).version).toBe(before.version);
  await save66();
  await disclosure.locator('summary').click();
  await expect(disclosure.locator('.optional-label')).toHaveCount(2);
  await expect(disclosure.locator('tbody tr td:first-child')).toHaveText(['6.6 / 14','6.6 / 20']);
  const skipped=page.locator('.optional-skipped');
  await expect(skipped).toContainText('已跳过 2 道选做题');
  await skipped.locator('summary').click();
  await expect(skipped).toContainText('6.6 / 3');
  await expect(skipped).toContainText('6.6 / 11');
  await disclosure.locator('.question-table-scroll').screenshot({path:join(dir,'saved66.png')});
  const after=await load66();
  expect(after.config.questions.filter(q=>q.optionalFeedback&&!q.required&&q.missingPenalty===0&&q.errorPenalty===0)).toHaveLength(4);
  expect(after.config.questions.map(q=>[q.number,q.answer,q.referenceSources])).toEqual(before.config.questions.map(q=>[q.number,q.answer,q.referenceSources]));
  await helper.getByRole('button',{name:'核对整理结果',exact:true}).click();
  await expect(dialog).toContainText('选做题 · 4 题');
  await dialog.getByRole('button',{name:'暂不添加，保持现有题目'}).click();
  await skipped.getByRole('button',{name:'6.6 / 3 · 补录或调整'}).click();
  await page.getByLabel('题干',{exact:true}).fill('求矩阵的秩。');
  await page.getByRole('button',{name:'应用调整',exact:true}).click();
  await save66();
  await expect(skipped).toContainText('已跳过 1 道选做题');
  await disclosure.locator('summary').click();
  await expect(disclosure.locator('.optional-label')).toHaveCount(3);
  await expect(disclosure.locator('tbody tr td:first-child')).toHaveText(['6.6 / 3','6.6 / 14','6.6 / 20']);
  expect(sent).toEqual([note,note,original]);
  expect(errors).toEqual([]);
  console.log('PASS',dir);
}catch(e){
  console.error(dir,(await page.locator('body').innerText()).slice(-490));
  await page.screenshot({path:join(dir,'failed.png')});throw e;
}finally{
  await browser.close();await new Promise<void>(r=>server.close(()=>r()));runtime.close();
}
