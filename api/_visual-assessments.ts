import { Type } from '@google/genai';
import { VISUAL_KEYS, VISUAL_LIMITS as limits, type VisualAssessment } from '../src/types.js';
import { fromGeminiBox } from '../src/utils/qa-regions.js';

export const visualInstruction = `
In visualAssessments give one independent row per applicable category. Quote one exact visibleObjects or ocrText entry as evidence. Use at most ${limits.description} characters of explanation per category. Do not invent faces or expressions. If uncertain, omit score and regions. Never give a numeric contrast ratio or claim eye tracking.
attention: dominant subject or text, color separation and layout. readability: visible text legibility at small size, mark difficult or no_text when appropriate. visualFocus: subject separation and hierarchy. clutter: competing details, crowding and negative space (higher means cleaner). emotionalImpact: emotional storytelling for this niche, independent of curiosity, faces optional. titleMatch: promise vs observed evidence. Only score clutter and emotionalImpact independently (0–100); use existing root scores for other categories. Only when needed, suggest one specific action for readability, visualFocus or clutter.
Optional top-level visualRegions (separate from visualAssessments): at most ${limits.regions} total. For each, include the exact matching assessment category and quote exact visible evidence (max ${limits.evidence} characters) and return box_2d [ymin,xmin,ymax,xmax] scaled 0–1000 on the full supplied JPEG. Omit uncertain locations. Never mark an abstract claim. Limit all edits to ${limits.actions}. Compare numbers only within the same semantic role and units. Do not equate years, multipliers, versions and item counts.`;

const str = { type: Type.STRING };
export const visualSchema = {
  type: Type.ARRAY,
  items: { type: Type.OBJECT, properties: {
    category: { ...str, enum: [...VISUAL_KEYS] },
    status: { ...str, enum: ['evaluated','no_text','difficult','not_applicable','insufficient'] },
    confidence: { ...str, enum: ['low','medium','high'] },
    evidence: str, explanation: str, score: { type: Type.NUMBER }, action: str,
  }, required: ['category','status','confidence'] },
};

// Keep region coordinates out of the repeated assessment object. Enforce the
// shared region limit after grounding, not a separate maximum per category.
export const visualRegionSchema = {
  type: Type.ARRAY,
  items: { type: Type.OBJECT, properties: {
    category: str, evidence: str, box_2d: { type: Type.ARRAY, items: { type: Type.NUMBER } },
  }, required: ['category','evidence','box_2d'] },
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

export function readVisualAssessments(rows: unknown, extraction: any, regions?: unknown,
  rejected = regionRejectionCounts()): VisualAssessment[] {
  const ocr = extraction?.ocrText ?? [];
  const lookup = visualEvidenceLookup(extraction);
  const flat = Array.isArray(regions) ? regions : undefined;
  const byCategory = new Map<string, any[]>();
  for (const box of flat ?? []) {
    if (!VISUAL_KEYS.includes(box?.category)) { rejected.CATEGORY_MISMATCH++; continue; }
    if (!byCategory.has(box.category)) byCategory.set(box.category, []);
    byCategory.get(box.category)!.push(box);
  }
  const valid = (s: unknown, max: number): s is string =>
    typeof s === 'string' && !!s.trim() && s.length <= max;
  const results: VisualAssessment[] = [];
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!VISUAL_KEYS.includes(row?.category) || results.some(r => r.category === row.category)) continue;
    const { category, confidence, status, evidence, explanation, action, score } = row;
    const result: VisualAssessment = { category, confidence: 'low', status: 'insufficient', regions: [] };
    results.push(result);
    const boxes = flat ? byCategory.get(category) ?? [] : Array.isArray(row.boxes) ? row.boxes : [];
    byCategory.delete(category);
    const rejectAll = (reason: Rejection) => { rejected[reason] += boxes.length; };
    if (!['medium','high'].includes(confidence) || extraction?.confidenceLevel?.toLowerCase() === 'low') {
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
      rejectAll(mismatch);
      continue;
    }
    if (!valid(evidence, limits.evidence) || !lookup(evidence, category) ||
        !(status === 'evaluated' || (category === 'readability' && status === 'difficult'))) {
      rejectAll(mismatch);
      continue;
    }
    result.status = status;
    result.evidence = evidence;
    if (valid(explanation, limits.description)) result.explanation = explanation;
    if (['clutter','emotionalImpact'].includes(category) && Number.isFinite(score) && score >= 0 && score <= 100)
      result.score = Math.round(score);
    if (['readability','visualFocus','clutter'].includes(category) && result.explanation &&
        valid(action, limits.description) && action.toLowerCase().includes(evidence.toLowerCase()) &&
        !/\d/.test(action.toLowerCase().replace(evidence.toLowerCase(), '')) &&
        !/\b(?:add|remove|replace|delete|ctr|guarantee|better|attractive)\b/i.test(action) &&
        /\b(enlarge|move|align|simplify|isolate|separate|dim|increase|reduce|brighten|darken)\b/i.test(action))
      result.action = action;
    const seen = new Set<string>();
    for (const box of boxes) {
      const key = valid(box?.evidence, limits.evidence) && lookup(box.evidence, category);
      if (!key) { rejected[mismatch]++; continue; }
      const region = fromGeminiBox(box.box_2d);
      if (!region) { rejected.INVALID_COORDINATES++; continue; }
      const identity = JSON.stringify([key, region.x, region.y, region.width, region.height]);
      if (seen.has(identity)) { rejected.DUPLICATE_REGION++; continue; }
      seen.add(identity);
      if (count >= limits.regions) { rejected.REGION_LIMIT_EXCEEDED++; continue; }
      result.regions.push({ ...region, evidence: box.evidence, source: 'model' });
      count++;
    }
  }
  for (const unmatched of byCategory.values()) rejected.CATEGORY_MISMATCH += unmatched.length;
  return results;
}
