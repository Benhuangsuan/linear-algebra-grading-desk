import {skippedOptional,questionKey,type Config,type Question} from './domain.js';

export function optionalQuestion(q:Question):Question {
  return {...q,optionalFeedback:true,type:'graded',required:false,missingPenalty:0,errorPenalty:0,typeConfirmed:true,
    partialCredit:'选做题。未做跳过，做错只纠错，不扣分。'};
}

export function checkLabel(q:Question){
  return skippedOptional(q)?'仅有题号，跳过':q.optionalFeedback?'选做（只纠错）':q.typeConfirmed===false?'待确认检查方式':q.type==='completion_only'?'仅检查完成':'批改正确性';
}

export const optionalKey=(q:Question)=>'optional:'+questionKey(q);
const normalize=(s:string)=>s.normalize('NFKC').replace(/\s+/g,'').replace(/[，、和及与]/g,',').replace(/[~～—–至到]/g,'-');
const optionalWords=/选做|选作|可做可不做|自愿完成|非必做|自由选择|自愿作答|自愿做/;

// NFKC has already folded full-width parentheses, and normalize() maps 和、与 to commas.
// Consume only explicit "both parities" wording. Never discard arbitrary parenthetical
// text: it might restrict the target to certain numbers or contain an exception.
function withoutParityClarification(text:string){
  const clarified=text.replace(/(?:不论|无论|不管|不分|不区分|不限|不考虑)(?:是)?(?:奇(?:数)?题?(?:还是|或是|或|,)?偶(?:数)?题?|偶(?:数)?题?(?:还是|或是|或|,)?奇(?:数)?题?|题号的?奇偶(?:性)?)/g,'');
  return clarified===text?text:clarified.replace(/\(\)/g,'');
}

// Verify against the current draft and the complete, merged list. The same check runs
// on reused results, so an old model suggestion cannot silently change a new rule.
export function optionalPlan(questions:Question[],instructions=''){
  const chosen=new Set<string>(),pending=new Set<string>();
  const clauses=instructions.normalize('NFKC').replace(/(\d+\.\d+)\s*,(?=\s*第?\d+\.\d+)/g,'$1、').split(/[；;。\n！!]|[，,](?=\s*(?:第?\d+\.\d+|若|如果|未做|没做|不做|做错|答错|做了|学生|即使|无论(?!\s*(?:是\s*)?(?:奇|偶|题号))|正确|错误|不扣|只需|请给|只给|只纠错))/).map(s=>s.trim()).filter(Boolean);
  const hints=questions.filter(q=>q.optionalEvidence&&instructions.includes(q.optionalEvidence));
  for(const raw of clauses){
    const text=normalize(raw);
    const proposed=hints.filter(q=>text.includes(normalize(q.optionalEvidence!)));
    if(!optionalWords.test(text)&&!proposed.length)continue;
    if(/不是|不选做|无需选做|并非|不设|取消|不要|除|以外|其余|部分|有些|任选|任意|其中|小问|如果|假如|例如|[?？]/.test(text)){
      pending.add(raw);continue;
    }
    const multiple=text.match(/^(?:第)?(\d+\.\d+(?:,第?\d+\.\d+)+)(.*)$/);
    if(multiple){
      // A shared whole-section rule can cover several sections, but don't
      // guess which section an additional list of question numbers refers to.
      if(/\d/.test(multiple[2])){pending.add(raw);continue;}
      const sections=multiple[1].replace(/第/g,'').split(',');
      for(const id of sections){
        const part=optionalPlan(questions,id+multiple[2]);
        for(const key of part.chosen)chosen.add(key);
        if(part.pending.length)pending.add(raw);
      }
      continue;
    }
    const section=text.match(/\d+\.\d+|补充章第\d+节/)?.[0];
    const conflict=section&&clauses.some(other=>other!==raw&&normalize(other).match(/\d+\.\d+|补充章第\d+节/)?.[0]===section&&/必做|不选做|不是选做|取消选做/.test(other));
    if(conflict){pending.add(raw);continue;}
    const group=text.match(/讲义题|附加题/)?.[0];
    const pool=questions.filter(q=>(!section||normalize(q.section)===section)&&(!group||q.group===group));
    // Only accept a complete, unambiguous target, never an incidental number in a comment.
    const scope=withoutParityClarification(text);
    const target=(section?scope.replace(section,''):scope)
      .replace(/选做题?|选作题?|可做可不做|自愿完成|非必做题?/g,'')
      .replace(/请|指定|设置|设为|作为|改为|列为|标为|记为|安排|讲义题|附加题|本次|作业|小节|节|全部|全|所有|整|均|都|内|中|的|是|为|把|将|第|题目|题|[:]/g,'')
      .replace(/^,+|,+$/g,'');
    if(!pool.length||(!section&&(!/全部|所有/.test(text)||!!target))){
      pending.add(raw);continue;
    }
    if(!target){
      for(const q of pool)chosen.add(optionalKey(q));
      continue;
    }
    if(!/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(target)){
      // For conversational language require both a verbatim model citation and unambiguous scope.
      const named:string[]=target.match(/\d+/g)??[];
      const eligible=pool.filter(q=>!named.length||named.includes(q.number));
      const verified=section&&proposed.length&&!/必做|不选|不作|奇|偶|单数|双数|前|后|[a-zA-Z]|[-.]/.test(target)&&
        (named.length||/整节|全部|所有|全节|都可/.test(text))&&
        named.every(n=>eligible.filter(q=>q.number===n).length===1)&&eligible.length&&eligible.every(q=>proposed.includes(q));
      if(verified){for(const q of eligible)chosen.add(optionalKey(q));continue;}
      pending.add(raw);continue;
    }
    for(const token of target.split(',')){
      const [from,to=from]=token.split('-').map(Number);
      if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>to){pending.add(raw);continue;}
      const matches=pool.filter(q=>/^\d+$/.test(q.number)&&Number(q.number)>=from&&Number(q.number)<=to);
      if(!matches.length){pending.add(raw);continue;}
      for(const q of matches){
        if(matches.some(other=>other.number===q.number&&other.group!==q.group)){pending.add(raw);continue;}
        chosen.add(optionalKey(q));
      }
    }
  }
  return {chosen,pending:[...pending]};
}

// Keep per-file reference results reusable. Only the merged assignment draft
// gets concrete rules, and adopting that draft still requires the teacher.
export function optionalDraft(config:Config,instructions?:string){
  const {chosen,pending}=optionalPlan(config.questions,instructions);
  return {
    config:{...config,questions:config.questions.map(q=>chosen.has(optionalKey(q))?optionalQuestion(q):q)},
    warnings:pending.map(line=>'选做范围待核对 · '+line)
  };
}
