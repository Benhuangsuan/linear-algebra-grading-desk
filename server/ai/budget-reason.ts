export function budgetReason(single:number,batch:number,reserve:number,per:number,total:number){
  const one=single+reserve>per+1e-8
  const all=batch+reserve>total+1e-8
  if(!one&&!all)return ''
  const money=(v:number)=>'¥'+Number(v.toFixed(6))
  const limits=[]
  if(one)limits.push('单份预算为 '+money(per)+'，已占用 '+money(single))
  if(all)limits.push('整批预算为 '+money(total)+'，已占用 '+money(batch))
  return limits.join('。')+'。下一次调用还需预留 '+money(reserve)+'，预计会超出'+(one&&all?'这两项':one?'单份':'整批')+'预算，这次请求没有发出。已占用金额包括用量待确认的预留费用。请核对费用后再调整预算。'
}
