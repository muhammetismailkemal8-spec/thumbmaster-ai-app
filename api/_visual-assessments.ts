import { actionable, actionTypes, isExperiment } from '../src/utils/design-revisions.js';
import { evidenceIndex, evidenceDiagnostics, referenceSlots, resolveReferences } from './_visual-evidence.js';
import { reliableExtraction } from './_model-response.js';
import { Type } from '@google/genai';
import { VISUAL_KEYS, VISUAL_LIMITS as limits, type VisualAssessment, type VisualEvidence } from '../src/types.js';
import { fromGeminiBox } from '../src/utils/qa-regions.js';

export const visualInstruction = `
Observe the image before using metadata. In structuredExtraction list primary then secondary visibleObjects (distinct instances separately, short specific labels) and legible ocrText (exact lines). Their zero-based positions define IDs: o0 = first object, o1 = second, t0 = first text. Use bare IDs only (o0..o15, t0..t15) in reference fields, never labels, brackets or one-based numbers. Reference only existing slots. Reuse IDs across categories. Brackets belong only in action prose. Never infer image text from the title.
Use only these keys in visualAssessments and visualRegions: ${VISUAL_KEYS.join(', ')}. Return one independent row for each of the six categories. Use evidenceIds: [] for insufficient, no_text or not_applicable. For each evaluation give unique evidenceIds (primary first), confidence and an explanation of the visible relationship (max ${limits.description} characters). Abstain when uncertain.
attention: dominance and competing cues including arrows. readability: small-screen text, occlusion and separation, t IDs only, difficult or no_text if appropriate. visualFocus: foreground hierarchy and instant message. clutter: score organization and negative space, not object count (higher is cleaner). emotionalImpact: score narrative tension or surprise in context, no face required. titleMatch: distinguish full, partial, uncertain or contradictory support. No contradiction alone does not imply a perfect match. Supply independent scores for clutter and emotionalImpact when grounded. Never copy clarity or curiosity.
Make a decision for each category. Explain which specific cue helps or competes with the main message, where and why. A high score does not rule out a useful edit. Check the strongest competing cue at phone size. If a visible problem has a concrete solution choose improve. For a plausible tradeoff choose experiment and compare a single reversible change with the original. Name the expected benefit in explanation. For either decision write action using [o0] or [t0] for the actual primary evidence ID, specify actionType and give a visible pass condition in verification. Test numeric size changes only as experiments. Compatible changes may share a target.
Choose strength to explain a successful choice to preserve, or observe for neutral evidence or abstention. For these decisions return empty action and verification strings. Never invent a problem or promise results. No export, file-size or pixel-dimension advice.
Trace arrows from tail to tip and identify the actual target, distinguishing small logos from their host objects. Cover entire words in text boxes. Localize specific competing details, never invent a box for a global issue. Explain each category independently even for shared evidence. For no_text explain subject clarity without an OCR claim. At most ${limits.actions} edits.
Optional visualRegions: at most ${limits.regions} total. Each must copy a row category and ONE of its evidenceIds as evidenceId. box_2d is [ymin,xmin,ymax,xmax] in 0–1000 on the full image. Omit uncertain boxes. No eye tracking or measured contrast claims.`;

const str = { type: Type.STRING };
const referenceSchema = { ...str, enum: referenceSlots };
const categorySchema = { ...str, enum: [...VISUAL_KEYS] };
export const visualSchema = {
  type: Type.ARRAY,
  items: { type: Type.OBJECT, properties: {
    category: categorySchema,
    status: { ...str, enum: ['evaluated','no_text','difficult','not_applicable','insufficient'] },
    confidence: { ...str, enum: ['low','medium','high'] },
    evidenceIds: { type: Type.ARRAY, items: referenceSchema },
    intent: { ...str, enum: ['strength','improve','experiment','observe'] },
    explanation: str, score: { type: Type.NUMBER },
    action: str, actionType: {...str, enum: [...actionTypes]}, verification: str,
  }, required: ['category','status','confidence','evidenceIds','intent','explanation','action','verification'] },
};

// Keep region coordinates out of the repeated assessment object. Enforce the
// shared region limit after grounding, not a separate maximum per category.
export const visualRegionSchema = {
  type: Type.ARRAY,
  items: { type: Type.OBJECT, properties: {
    category: categorySchema, evidenceId: referenceSchema, box_2d: { type: Type.ARRAY, items: { type: Type.NUMBER } },
  }, required: ['category','evidenceId','box_2d'] },
};

// NFC preserves meaningful distinctions such as m² vs m2. Keys never replace the quotes.
const textKey = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const objectKey = (key: string) => key.replace(/^(?:a|an|the) (?=\p{L})/u, '');

export function visualEvidenceLookup(extraction?: { ocrText?: string[]; visibleObjects?: string[] }) {
  const ocr = new Set((extraction?.ocrText ?? []).map(textKey).filter(Boolean));
  const objects = new Set((extraction?.visibleObjects ?? []).map(s => objectKey(textKey(s))).filter(Boolean));
  return (value: string, category: string) => {
    const key = textKey(value);
    if (ocr.has(key)) return key;
    const label = objectKey(key);
    return category !== 'readability' && objects.has(label) ? label : undefined;
  };
}

export function regionRejectionCounts() {
  return {
    EVIDENCE_MISMATCH: 0, INVALID_COORDINATES: 0, CATEGORY_MISMATCH: 0, LOW_CONFIDENCE: 0,
    MISSING_OCR_EVIDENCE: 0, DUPLICATE_REGION: 0, REGION_LIMIT_EXCEEDED: 0,
  };
}

type Rejection = keyof ReturnType<typeof regionRejectionCounts>;

type Category = VisualAssessment['category'];
// Accept separators only at the word boundaries of an existing canonical name.
const categoryNames = new Map<string, Category>();
for (const key of VISUAL_KEYS) {
  const words = key.split(/(?=[A-Z])/);
  for (const separator of ['', ' ', '_', '-']) categoryNames.set(words.join(separator).toLowerCase(), key);
}

export function visualCategory(value: unknown): Category | undefined {
  if (typeof value !== 'string') return;
  return categoryNames.get(value.trim().replace(/\s+/g, ' ').toLowerCase());
}

export function categoryDiagnostics() {
  return {
    normalizedCategories: 0,
    missingAssessmentCategories: [] as Category[],
    regionReasons: { UNKNOWN_REGION_CATEGORY: 0, MISSING_REGION_CATEGORY: 0, INVALID_CATEGORY_TYPE: 0,
      MISSING_ASSESSMENT_ROW: 0, DUPLICATE_ASSESSMENT_ROW: 0 },
    assessmentIssues: { UNKNOWN_ASSESSMENT_CATEGORY: 0, MISSING_ASSESSMENT_CATEGORY: 0,
      INVALID_CATEGORY_TYPE: 0, DUPLICATE_ASSESSMENT_ROW: 0 },
  };
}

function invalidCategory<T extends 'MISSING_REGION_CATEGORY' | 'MISSING_ASSESSMENT_CATEGORY'>(value: unknown, missing: T) {
  if (value == null || (typeof value === 'string' && !value.trim())) return missing;
  if (typeof value !== 'string') return 'INVALID_CATEGORY_TYPE';
}

export function readVisualAssessments(rows: unknown, extraction: any, regions?: unknown,
  rejected = regionRejectionCounts(), diagnostics = categoryDiagnostics(),
  stats = evidenceDiagnostics(), index = evidenceIndex(extraction)): VisualAssessment[] {
  stats.receivedEvidence = index.received;
  stats.validEvidence = index.entries.size;
  const ocr = extraction?.ocrText ?? [];
  const lookup = visualEvidenceLookup(extraction);
  const flat = Array.isArray(regions) ? regions : undefined;
  const byCategory = new Map<Category, any[]>();
  function rejectCategory(reason: keyof typeof diagnostics.regionReasons, count = 1) {
    rejected.CATEGORY_MISMATCH += count;
    diagnostics.regionReasons[reason] += count;
  }
  for (const box of flat ?? []) {
    const category = visualCategory(box?.category);
    if (!category) {
      rejectCategory(invalidCategory(box?.category, 'MISSING_REGION_CATEGORY') ?? 'UNKNOWN_REGION_CATEGORY');
      continue;
    }
    if (category !== box.category) diagnostics.normalizedCategories++;
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category)!.push(box);
  }
  const valid = (s: unknown, max: number): s is string =>
    typeof s === 'string' && !!s.trim() && s.length <= max;
  const results: VisualAssessment[] = [];
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const category = visualCategory(row?.category);
    const nested = !flat && Array.isArray(row?.boxes) ? row.boxes : [];
    if (!category) {
      diagnostics.assessmentIssues[invalidCategory(row?.category, 'MISSING_ASSESSMENT_CATEGORY') ?? 'UNKNOWN_ASSESSMENT_CATEGORY']++;
      if (nested.length) rejectCategory('MISSING_ASSESSMENT_ROW', nested.length);
      continue;
    }
    if (category !== row.category) diagnostics.normalizedCategories++;
    // Preserve first-row precedence. A duplicate row is not itself a rejected box.
    if (results.some(r => r.category === category)) {
      diagnostics.assessmentIssues.DUPLICATE_ASSESSMENT_ROW++;
      if (nested.length) rejectCategory('DUPLICATE_ASSESSMENT_ROW', nested.length);
      continue;
    }
    const { confidence, status, explanation, score } = row;
    const result: VisualAssessment = { category, confidence: 'low', status: 'insufficient', regions: [] };
    results.push(result);
    const boxes = byCategory.get(category) ?? nested;
    byCategory.delete(category);
    const rejectAll = (reason: Rejection) => { rejected[reason] += boxes.length; };
    if (!['medium','high'].includes(confidence) || !reliableExtraction(extraction?.confidenceLevel)) {
      rejectAll('LOW_CONFIDENCE');
      continue;
    }
    const mismatch = category === 'readability' && !ocr.some((s: string) => s.trim())
      ? 'MISSING_OCR_EVIDENCE' : 'EVIDENCE_MISMATCH';
    result.confidence = confidence;
    const textAbsent = category === 'readability' && !ocr.length &&
      (status === 'no_text' || (status === 'not_applicable' && extraction?.thumbnailTextAmount === 'none'));
    if (status === 'not_applicable' || textAbsent) {
      result.status = textAbsent ? 'no_text' : 'not_applicable';
      if (textAbsent && valid(explanation, limits.description) && !/[\[\]]/.test(explanation)) result.explanation = explanation;
      rejectAll(mismatch);
      continue;
    }
    const indexed = Object.hasOwn(row, 'evidenceIds');
    const refs = indexed ? resolveReferences(row.evidenceIds, index.entries, stats, category === 'readability') : undefined;
    const evidence = indexed ? refs?.items[0]?.label : row.evidence;
    // A mixed row may locate individual items but cannot support a joint claim or an edit.
    const partial = refs?.error && refs.items.length > 0 && (refs.error !== 'DUPLICATE_EVIDENCE_ID' || refs.items.length > 1)
      ? refs.error : undefined;
    if (partial) stats.assessmentIssues[partial]++;
    const issue = status !== 'evaluated' && !(category === 'readability' && status === 'difficult')
      ? 'INVALID_ASSESSMENT_STATUS' : (partial ? undefined : refs?.error) ??
        (!valid(evidence, limits.evidence) || !lookup(evidence, category) ? 'ASSESSMENT_EVIDENCE_MISMATCH' : undefined);
    if (issue) {
      stats.assessmentIssues[issue]++;
      for (const box of boxes) {
        // Check the box independently before attributing rejection to its parent.
        const boxIssue = indexed ? resolveReferences([box?.evidenceId], index.entries, stats,
          category === 'readability', refs?.items.map(item => item.id) ?? []).error : undefined;
        stats.regionIssues[boxIssue ?? issue]++;
      }
      rejectAll(mismatch);
      continue;
    }
    if (refs) {
      result.evidenceIds = refs.items.map(item => item.id);
      if (refs.items.some(item => item.confidence === 'low')) {
        rejectAll('LOW_CONFIDENCE');
        continue;
      }
      if (refs.items.some(item => item.confidence === 'medium')) result.confidence = 'medium';
    }
    if (partial) {
      result.partialEvidence = true;
    } else {
      result.status = status;
    }
    result.evidence = evidence;
    if (!partial && valid(explanation, limits.description)) {
      const prose = refs ? resolveProse(explanation, refs.items) : explanation;
      if (valid(prose, limits.description)) result.explanation = prose;
    }
    if (!partial && ['clutter','emotionalImpact'].includes(category) && Number.isFinite(score) && score >= 0 && score <= 100)
      result.score = Math.round(score);
    if (result.explanation && (row.intent === 'strength' || row.actionType === 'preserve')) result.intent = 'strength';
    if (result.explanation && valid(row.action, limits.description) &&
        (row.intent === undefined || row.intent === 'improve' || row.intent === 'experiment')) {
      const ambiguous = [...index.entries.values()].filter(item =>
        lookup(item.label, category) === lookup(evidence, category)).length > 1;
      const action = ambiguous && !(refs && row.action.includes('[')) ? undefined :
        supportedAction(row.action, evidence, refs?.items, row.intent, row.actionType);
      if (action) {
        result.action = action.text;
        if (actionTypes.includes(row.actionType)) result.actionType = row.actionType;
        if (valid(row.verification, limits.description) &&
            !/\b(ctr|views|guarantee\w*|subscribers)\b|garanti|izlenme/i.test(row.verification)) {
          const verification = refs ? resolveProse(row.verification, refs.items) : row.verification;
          if (valid(verification, limits.description)) result.verification = verification;
        }
        result.intent = action.experiment ? 'experiment' : 'improve';
      }
    }
    const seen = new Set<string>();
    for (const box of boxes) {
      const ref = indexed || box?.evidenceId !== undefined
        ? resolveReferences([box?.evidenceId], index.entries, stats, category === 'readability', result.evidenceIds ?? [])
        : undefined;
      const item = ref?.items[0];
      const label = ref ? item?.label : box?.evidence;
      const key = valid(label, limits.evidence) && lookup(label, category);
      const problem = ref?.error ?? (!key || (!ref && key !== lookup(evidence, category)) ? 'REGION_EVIDENCE_MISMATCH' :
        !ref && [...index.entries.values()].filter(v => lookup(v.label, category) === key).length > 1
          ? 'AMBIGUOUS_EVIDENCE' : undefined);
      if (problem) {
        stats.regionIssues[problem]++;
        rejected[mismatch]++;
        continue;
      }
      const region = fromGeminiBox(box.box_2d, indexed ? 0 : undefined);
      if (!region) { rejected.INVALID_COORDINATES++; continue; }
      const identity = JSON.stringify([item?.id ?? key, region.x, region.y, region.width, region.height]);
      if (seen.has(identity)) { rejected.DUPLICATE_REGION++; continue; }
      seen.add(identity);
      if (count >= limits.regions) { rejected.REGION_LIMIT_EXCEEDED++; continue; }
      result.regions.push({ ...region, evidence: label, ...(item && {evidenceId:item.id}), source: 'model' });
      count++;
    }
  }
  for (const [key, unmatched] of byCategory) {
    diagnostics.missingAssessmentCategories.push(key);
    rejectCategory('MISSING_ASSESSMENT_ROW', unmatched.length);
  }
  return results;
}

// Render only references from this assessment. Never substitute arbitrary labels
// from another category or re-interpret brackets in the extracted label itself.
export function resolveProse(raw: string, refs: VisualEvidence[]) {
  let invalid = false;
  const text = raw.replace(/\[([^\]]*)\]/g, (_, id: string) => {
    const ref = refs.find(item => item.id === id.toLowerCase().trim());
    if (!ref) invalid = true;
    return ref?.label ?? '';
  });
  return invalid ? undefined : text;
}

function supportedAction(raw: string, evidence: string, refs?: VisualEvidence[], intent?: string, type?: VisualAssessment["actionType"]) {
  // Validate the instruction before inserting any model-extracted text.
  let template = raw;
  if (refs && raw.includes('[')) {
    template = raw.replace(/\[([ot]\d+)\]/gi, id => id.toLowerCase());
    raw = template;
    if (!raw.includes('[' + refs[0].id + ']')) return;
    for (const ref of refs) template = template.replaceAll('[' + ref.id + ']', ' ');
    if (/\[|\]/.test(template)) return;
  } else {
    const start = raw.toLowerCase().indexOf(evidence.toLowerCase());
    if (start < 0 || /[\p{L}\d]/u.test(raw[start-1] ?? '') ||
        /[\p{L}\d+%$]/u.test(raw[start+evidence.length] ?? '')) return;
    template = raw.slice(0,start) + ' ' + raw.slice(start + evidence.length);
  }
  if (type !== undefined && (!actionTypes.includes(type) || type === 'preserve')) return;
  const experiment = intent === 'experiment' || isExperiment(template);
  if (!actionable(template, experiment, type)) return;
  const action = refs ? resolveProse(raw,refs) : raw;
  return action && action.length <= limits.description ? {text:action, experiment} : undefined;
}
