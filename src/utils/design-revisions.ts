import { VISUAL_LIMITS, type AnalysisResult, type VisualAssessment } from '../types.js';

export const actionTypes = ['scale','position','lighting','separation','color','simplify','crop','remove','preserve'] as const;
export type EditType = typeof actionTypes[number];

export const normalized = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
// Evaluate intent before substituting OCR labels such as "TEST".
export function isExperiment(template: string) {
  return /^(test|try|experiment|dene|deney)\b|\b(?:dene|deneyin)[.!?]*$/u.test(normalized(template));
}

export function actionable(template: string, experiment: boolean, type?: EditType) {
  const s = normalized(template);
  if (!/[\p{L}]{2}/u.test(s) ||
      /\b(ctr|clicks?|guarantee\w*|views|subscribers?|attractive|viral|conversion|ignore|instructions?|https?)\b|tıklanma|garanti|izlenme|çekici|abone|[<>]/iu.test(s)) return false;
  if (/\b(better|view)\b/u.test(s.replace(/\b(?:better (?:contrast|separation|legibility|readability|spacing)|(?:phone|feed|mobile|desktop) view)\b/gu,''))) return false;
  if (/\bmore (?:results?|performance|engagement|conversions?|traffic|visibility online)\b|daha iyi/u.test(s)) return false;
  if (/^(improve|fix|change|make|adjust|iyileştir|düzelt)( the)?[ .!]*$/u.test(s)) return false;
  if (/^(the |a |an )?(is |are |looks |seems |has |was )|^(nice|great|good|bad|ok|none|n\/a)[ .!]*$/u.test(s)) return false;
  if (type === 'remove' && !/\b(remove|delete)\b|kaldır|\bsil\b/u.test(s)) return false;
  if (/\b(remove|delete|replace)\b|kaldır|\bsil\b/u.test(s) && type !== 'remove') return false;
  // Only design dimensions in explicit experiments. Quoted OCR digits were already removed.
  if (/\d/.test(s)) {
    if (!experiment || /\d/.test(s.replace(/(?:\d+(?:[.,]\d+)?\s*(?:%|px\b)|%\s*\d+)/gu,''))) return false;
    if (!/larger|smaller|enlarg|shrink|size|scal|width|height|spacing|contrast|bright|\bmov(?:e|ing)|reposition|shift|crop|büyü|küçü|boyut|kaydır|kontrast/u.test(s)) return false;
  }
  return true;
}

export function direction(s: string) {
  const t = normalized(s);
  if (/\b(remove|delete|sil)\b|kaldır/.test(t)) return 'remove';
  // Require a movement verb and a destination, not just an object's location.
  const move = /\b(?:move|shift|reposition)\b.*?\b(left|right|up|down)(?:ward[s]?)?(?=[.!?,]|$| to | by | for | so )/.exec(t)?.[1];
  if (move === 'left' || /sola kaydır/.test(t)) return 'horizontal-';
  if (move === 'right' || /sağa kaydır/.test(t)) return 'horizontal+';
  if (move === 'up' || /yukarı kaydır/.test(t)) return 'vertical-';
  if (move === 'down' || /aşağı kaydır/.test(t)) return 'vertical+';
  if (/\b(enlarge|bigger|larger|grow)\b|increase (the )?size|büyüt/.test(t)) return 'size+';
  if (/\b(shrink|smaller|downsize)\b|reduce (the )?size|küçült/.test(t)) return 'size-';
  if (/brighten|lighten|increase brightness|aydınlat|parlaklığını artır/.test(t)) return 'light+';
  if (/darken|\bdim\b|reduce brightness|karart|parlaklığını azalt/.test(t)) return 'light-';
  return '';
}

export function editRelation(a: string, b: string) {
  const key = (s: string) => normalized(s).replace(/[.!]+$/,'');
  if (key(a) === key(b)) return 'duplicate';
  const x = direction(a), y = direction(b);
  if (x && x === y && x !== 'remove' && key(a).replace(/^\w+ /,'') === key(b).replace(/^\w+ /,'')) return 'duplicate';
  if (x === 'remove' || y === 'remove' || (x && y && x !== y && x.slice(0,-1) === y.slice(0,-1))) return 'conflict';
  return 'compatible';
}

// Import old recommendations only with a unique, visible target. Never infer a location.
export function legacyRevisions(data: Partial<AnalysisResult>) {
  const extraction = data.structuredExtraction;
  const rows: VisualAssessment[] = [];
  const counts = { tips: 0, prioritized: 0, directives: 0 };
  const labels = [
    ...(Array.isArray(extraction?.visibleObjects) ? extraction.visibleObjects : []).map((label,i)=>({label,id:'o'+i})),
    ...(Array.isArray(extraction?.ocrText) ? extraction.ocrText : []).map((label,i)=>({label,id:'t'+i})),
  ].filter(x=>typeof x.label==='string' && x.label.trim() && x.label.length<=VISUAL_LIMITS.evidence &&
    !/^(unknown|unclear|unreadable|illegible|n\/a|\?+)$/i.test(x.label.trim()) && Number(x.id.slice(1))<16);
  function add(source: keyof typeof counts, text?: string, problem?: string, target?: string) {
    if (typeof text !== 'string' || !text.trim()) return;
    counts[source]++;
    if (typeof extraction?.confidenceLevel !== 'string' || !['medium','high'].includes(normalized(extraction.confidenceLevel))) return;
    if (text.length>VISUAL_LIMITS.description || /[\[\]]/.test(text)) return;
    const hay = normalized(typeof target === 'string' && target.trim() ? target : text);
    const matches = labels.filter(({label}) => {
      const name = normalized(label);
      const pos = hay.indexOf(name);
      return pos>=0 && !/[\p{L}\d]/u.test(hay[pos-1]??'') && !/[\p{L}\d+%$]/u.test(hay[pos+name.length]??'');
    });
    if (matches.length !== 1) return;
    const {id,label} = matches[0];
    const template = normalized(text).replace(normalized(label),' ');
    const experiment = isExperiment(template);
    const removal = source === 'directives' && /^(remove|delete)\b|kaldır|\bsil\b/u.test(template);
    if (!actionable(template,experiment,removal ? 'remove' : undefined)) return;
    const related = Array.isArray(data.visualAssessments) ? data.visualAssessments.find(r=>r?.evidenceIds?.[0]===id && r.status==='evaluated' && !r.partialEvidence) : undefined;
    if (typeof problem === 'string' && /\b(ctr|guarantee\w*|views|subscribers)\b|garanti|izlenme/i.test(problem)) return;
    const explanation = typeof problem==='string' && problem.trim() ? problem : related?.explanation;
    rows.push({category:related?.category ?? (id.startsWith('t')?'readability':'visualFocus'),
      status:'evaluated',confidence:'medium',evidence:label,evidenceIds:[id],
      intent: experiment || !explanation ? 'experiment' : 'improve',action:text.trim(),
      explanation:explanation?.slice(0,VISUAL_LIMITS.description) || label, regions:related?.regions ?? []});
  }
  if (Array.isArray(data.prioritizedImprovements)) for (const imp of data.prioritizedImprovements)
    add('prioritized',imp?.suggestedAction,imp?.observation);
  if (Array.isArray(data.actionableTips)) for (const tip of data.actionableTips)
    if (typeof tip==='string') add('tips',tip.split(' (Reason:')[0]);
  for (const group of ['adjustDirectives','removeDirectives','addDirectives'] as const) {
    const entries = data.revisionPlan?.[group];
    if (Array.isArray(entries)) for (const item of entries) add('directives',item?.instruction,item?.impactReason,item?.targetElement);
  }
  return {rows,counts};
}
