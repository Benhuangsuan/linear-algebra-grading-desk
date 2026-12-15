import type {AiBatch,AiCall} from '../shared/ai'
import {explain} from './messages'

type Item=AiBatch['items'][number]
export function failureReason(item:Pick<Item,'error'|'failure'>,limit?:number,call?:AiCall){
  const raw=item.error||''
  const d=item.failure
  const code=d?.code||call?.error
  const cap=d?.maxOutputTokens??call?.diagnostic?.maxOutputTokens??limit
  const status=d?.httpStatus??call?.diagnostic?.httpStatus
  const part=raw.match(/第 (\d+)\/(\d+) 批页面/)
  const prefix=part?'识别第 '+part[1]+' 批页面时出错（共 '+part[2]+' 批）。':''
  const reasons:Record<string,string>={
    timeout:'等待 AI 回复超时。请先到“批次与费用”核对用量，再决定是否重试。',
    network:'与 AI 服务的连接中断或未能建立。请检查网络，并核对本次费用后再重试。',
    rate_limit:'AI 服务暂时限制了请求次数。请稍后重试。',
    balance:'AI 服务商提示账户余额不足。请核对服务商账户余额，调整本平台的预算无法补充余额。',
    invalid_key:'AI 服务未接受当前密钥。请检查密钥是否有效，再测试连接。',
    missing_key:'还没有配置所选 AI 服务的密钥。请完成配置后测试连接。',
    disabled:'尚未开启付费 AI 调用。请先检查平台配置，或改用人工评分。',
    permission:'当前账号无权使用这项 AI 服务。请检查模型权限和服务可用地区。',
    model_or_format:'AI 服务不接受本次请求。请核对模型名称、图片格式和服务设置。',
    provider_error:status===413?'发送的材料太大，AI 服务拒绝接收。请压缩 PDF 后重试。':'AI 服务返回异常'+(status?'（错误码 '+status+'）':'')+'。请稍后重试或改用人工评分。',
    input_limit:'一次要发送的材料超过模型的输入上限。请检查参考页和 PDF 大小，或改用人工评分。',
    image_limit:'单张页面图片太大，无法发送。请压缩 PDF 后重试，或改用人工评分。',
    evidence_coverage:'部分页面没有识别完整，无法判断学生是否漏题。请检查原稿后重试或人工评分。',
    internal:'平台处理这份作业时出错，记录中没有更具体的原因。请检查 PDF 和评分规则，必要时改用人工评分。'
  }
  let reason=code?reasons[code]:''
  if(code==='output_limit'||/耗尽.*输出额度/.test(raw)){
    const n=cap??Number(raw.match(/(\d+) token/)?.[1])
    reason='AI 还没写完评分就用完了本次输出额度'+(n?'（'+n+' 个 token，包含思考和回答）':'')+'。'+(n>=32768?'请改用人工评分，或精简补充说明后重新检查。':'可在“批改选项”提高输出上限，重新核对费用后再试。')
  }else if(code==='budget'||/下一次调用可能超出预算/.test(raw)){
    reason=raw.includes('这次请求没有发出')?raw:'下一次调用预计会超出预算，平台已停止发送。旧记录没有区分单份和整批预算，请在“批次与费用”核对两项额度。'
    if(reason===raw)return raw
  }else if(code==='incomplete_response'||call?.diagnostic?.finishReason==='content_filter'){
    reason=call?.diagnostic?.finishReason==='content_filter'?'AI 服务拦截了这次回答。请检查上传的材料，或改用人工评分。':'AI 没有返回完整的评分。请核对费用后重试，或改用人工评分。'
  }else if(code==='format'&&/JSON|结构校验|结构无效|空响应|没有返回结果/.test(raw)){
    reason='AI 返回的评分为空或格式不正确，平台无法读取。请核对费用后重试，或改用人工评分。'
  }
  if(!reason)return explain(raw)||'这次批改未完成，记录中没有具体原因。请检查文件和批次费用。'
  return prefix+reason+(part?' 未识别完的页面不会算作漏题。':'')
}

export function gradingRecords(batches:AiBatch[],calls:AiCall[],id:string){
  return batches.flatMap(b=>b.items.filter(i=>i.submissionId===id).map(i=>{
    const last=calls.filter(c=>c.batchId===b.id&&c.submissionId===id&&c.status==='failed').at(-1)
    return {id:b.id,at:b.createdAt,state:i.state,reason:i.state==='failed'?failureReason(i,b.options.maxOutputTokens,last):''}
  })).reverse()
}
