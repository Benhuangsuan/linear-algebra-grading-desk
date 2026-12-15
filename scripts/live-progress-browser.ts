import {createCanvas,loadImage} from '@napi-rs/canvas'
import {chromium,expect} from '@playwright/test'
import express from 'express'
import {uxHarness} from '../tests/grading-ux-fixtures.js'
import {resolve} from 'node:path'
const gate=Promise.withResolvers<void>()
let send:(s:string)=>void,finish:()=>void
let rows:unknown[]=[]
const h=await uxHarness({fetcher:async(_,init)=>{
 const body=JSON.parse(String(init?.body))
 const units=JSON.parse(body.messages[1].content[0].text.split('JSON：')[1]).units
 rows=units.map((q:any,i:number)=>({key:q.key,type:q.type,recognition:i===1?'not_found':'found',verdict:i===1?'missing':'correct',reason:'',pages:i===1?[]:[1],reviewReason:''}))
 return new Response(new ReadableStream({start(controller){
  function write(data:unknown){controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'))}
  send=s=>write({choices:[{delta:{content:s}}]})
  finish=()=>{write({choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:500,completion_tokens:120}});controller.close()}
 }}),{headers:{'content-type':'text/event-stream'}})
}})
const ai=h.runtime.ai as any,prepare=ai.prepare.bind(ai)
let waiting=false,first=true
ai.prepare=async(...args:any[])=>{
 if(first){first=false;waiting=true;await gate.promise;waiting=false}
 return prepare(...args)
}
h.runtime.app.use(express.static(resolve('dist')))
const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}})
 page.setDefaultTimeout(8000)
 const errors:string[]=[]
 page.on('pageerror',e=>errors.push(e.message))
 const checkResponse=Promise.withResolvers<void>()
 await page.route('**/ai/check',async route=>{
  const response=await route.fetch()
  await checkResponse.promise
  await route.fulfill({response})
 })
 await page.goto(h.base+'/?course='+h.assignment.courseId+'&assignment='+h.assignment.id)
 const row=page.getByTestId('submission-row')
 await expect(row).toBeVisible()
 await expect(row.getByRole('button',{name:'人工评分'})).toHaveCount(0)
 await row.getByRole('button',{name:/更多操作/}).click()
 await expect(row.getByRole('button',{name:'人工评分'})).toBeVisible()
 await page.keyboard.press('Escape')
 await row.getByRole('checkbox').check()
 await page.getByRole('button',{name:'AI 批改（1）'}).click()
 const modal=page.getByRole('dialog')
 for(const label of [/已核对本次计分题目/,/我已从学生作业/,/我同意将所选作业/])await modal.getByLabel(label).check()
 await modal.getByRole('button',{name:'快速检查',exact:true}).click()
 await expect.poll(()=>waiting).toBe(true)
 await modal.getByLabel(/我选择跳过快速检查/).check()
 await modal.getByRole('button',{name:'开始 AI 批改'}).click()
 await expect.poll(()=>rows.length).toBe(3)
 expect(waiting).toBe(true)
 checkResponse.resolve();gate.resolve()
 await modal.getByRole('button',{name:'关闭',exact:true}).last().click()
 const meter=row.locator('.student-progress')
 await expect(meter).toBeVisible()
 send!('{"rows":['+JSON.stringify(rows[0])+',')
 await expect(meter).toContainText('1/3')
 send!(JSON.stringify(rows[1])+',')
 await expect(meter).toContainText('2/3')
 async function checkRatio(){
  const bar=meter.locator('progress')
  const image=await loadImage(await bar.screenshot())
  const ctx=createCanvas(image.width,image.height).getContext('2d')
  ctx.drawImage(image,0,0)
  const pixels=ctx.getImageData(0,Math.floor(image.height/2),image.width,1).data
  let filled=0,track=0
  for(let i=0;i<pixels.length;i+=4){if(pixels[i+1]<240)track++;if(pixels[i+1]<155)filled++}
  console.log('filled pixels',filled,track)
  expect(track).toBeGreaterThan(30);expect(Math.abs(filled-track*2/3)).toBeLessThanOrEqual(1.5)
  expect(await bar.evaluate(el=>el.getAnimations({subtree:true}).length)).toBe(0)
 }
 await checkRatio()
 for(const width of [1440,1280,1024,768,390]){
  await page.setViewportSize({width,height:900})
  await expect(meter).toBeVisible();await checkRatio()
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(width)
  if(width===1440||width===390)await row.screenshot({path:resolve(h.dir,'student-'+width+'.png')})
 }
 send!(JSON.stringify(rows[2])+'],"zoomRequests":[]}')
 await expect(meter).toContainText('核对结果')
 finish!()
 await h.wait()
 await expect(meter).toHaveCount(0)
 expect(h.seen.length).toBe(1)
 expect(errors).toEqual([])
 console.log('PASS blocked check, live 1/3, 2/3, final, hidden',h.dir)
}finally{gate.resolve();await browser.close();await h.close()}
