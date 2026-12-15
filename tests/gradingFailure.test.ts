import test from 'node:test'
import assert from 'node:assert/strict'
import {failureReason} from '../src/gradingFailure.js'
import {budgetReason} from '../server/ai/budget-reason.js'

test('费用不足区分每份、整批、同时超出和刚好足够',()=>{
  const single=budgetReason(.4,.6,.2,.5,2)
  assert.match(single,/单份预算为 ¥0.5，已占用 ¥0.4/)
  assert.doesNotMatch(single,/整批/)
  assert.equal(failureReason({error:single,failure:{code:'budget'}}),single)
  assert.match(budgetReason(.1,1.9,.2,.5,2),/超出整批预算/)
  assert.match(budgetReason(.4,1.9,.2,.5,2),/超出这两项预算/)
  assert.equal(budgetReason(.3,1.8,.2,.5,2),'')
  assert.match(failureReason({error:'下一次调用可能超出预算'}),/旧记录没有区分/)
})
test('失败记录区分输出额度、用量未知、服务商余额和服务异常',()=>{
  const describe=(code:string)=>failureReason({error:'',failure:{code}},8192)
  assert.match(describe('output_limit'),/8192 个 token/)
  assert.match(describe('timeout'),/超时/)
  assert.match(describe('network'),/连接中断/)
  assert.match(describe('balance'),/余额不足/)
  assert.match(describe('rate_limit'),/请求次数/)
  assert.match(describe('input_limit'),/输入上限/)
  assert.match(describe('invalid_key'),/密钥/)
  assert.match(failureReason({error:'第 2/5 批页面尚未完整识别',failure:{code:'provider_error',httpStatus:500}}),/第 2 批页面.*500.*不会算作漏题/)
  assert.match(failureReason({error:'学生 PDF 无法读取，请核对原件或重新上传',failure:{code:'file'}}),/PDF/)
})
