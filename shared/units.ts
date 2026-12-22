import { configSchema, questionKey, skippedOptional, type Config } from './domain.js';
import {childrenOf,splitUnits} from './questions.js';

/** Used only when creating a new local result, never when reading saved grades. */
export function localGradingConfig(config:Config):Config {
  if(config.mode==='deduction'&&(config.policy||config.questions.some(splitUnits)))return unitConfig(config);
  // Preserve generic points/free-form courses; their existing scoring contract is unchanged.
  return structuredClone({...config,questions:activeQuestions(config)});
}

function activeQuestions(config:Config){
  const active=config.questions.filter(q=>!skippedOptional(q));
  if(config.questions.length&&!active.length)throw new Error('选做题仅有题号，暂无可批改的题目。请补充题干后保存。');
  return active;
}

/** New grading snapshots only; never rewrites saved assignments or historical grades. */
export function unitConfig(config:Config):Config {
  if(!config.confirmed)throw new Error('请先确认作业规则');
  if(config.mode!=='deduction')throw new Error('AI 批改需要按题扣分。请先到作业设置中填写每道题的扣分规则');
  const questions=activeQuestions(config).flatMap(q=>{
    if(q.typeConfirmed===false)throw new Error(questionKey(q)+' 的检查方式尚未确认，请在作业设置核对。');
    if(q.missingPenalty===null||(q.type==='graded'&&q.errorPenalty===null))throw new Error(questionKey(q)+' 缺少明确扣分规则');
    // Completion attempts always count as one whole question, even with a partial answer.
    const split=splitUnits(q);const children=childrenOf(q);
    const sources=[...(q.referenceSources??[]),...children.flatMap(c=>c.referenceSources??[])];
    const referenceSources=sources.filter((s,i)=>sources.findIndex(p=>p.fileId===s.fileId&&p.page===s.page)===i).map(s=>({...s,graphic:sources.some(p=>p.fileId===s.fileId&&p.page===s.page&&p.graphic)}));
    if(split&&!children.length)throw new Error(questionKey(q)+' 请核对哪些命题或小问要单独计分');
    if(split&&children.some(c=>c.confirmed===false))throw new Error(questionKey(q)+' 的小问尚未核对，请先到作业设置完成校对并保存。');
    return split?children.map(child=>({...q,part:child.label,children:[],subparts:[],unitMode:'whole' as const,
      parentKey:questionKey(q),childId:child.id,referenceSources,
      prompt:child.prompt?[q.prompt,child.prompt].filter(Boolean).join('\n'):q.prompt,
      answer:child.answer||(child.sourceText?'':q.answer),referenceExcerpt:child.parseWarning?child.sourceText:undefined,
      missingPenalty:q.optionalFeedback?0:child.missingPenalty??q.missingPenalty,errorPenalty:q.optionalFeedback?0:child.errorPenalty??q.errorPenalty
    })): [{...q,referenceSources,children:[],subparts:[],unitMode:'whole' as const,
      prompt:q.parseMethod==='color'||q.parseMethod==='ai'?[q.prompt,...children.map(c=>c.prompt?c.label+'. '+c.prompt:'')].filter(Boolean).join('\n'):q.prompt,
      answer:q.parseMethod==='color'||q.parseMethod==='ai'?[q.answer,...children.map(c=>c.answer?c.label+'. '+c.answer:'')].filter(Boolean).join('\n'):q.answer}];
  });
  return configSchema.parse({...config,policy:'linear-algebra-2',questions});
}
