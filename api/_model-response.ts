import { Type } from '@google/genai';

type Shape = {
  type?: Type;
  properties?: Record<string, Shape>;
  items?: Shape;
};

const MAX_MODEL_RESPONSE_BYTES = 128 * 1024;

export function modelResponseFitsBudget(text: string): boolean {
  return Buffer.byteLength(text, 'utf8') <= MAX_MODEL_RESPONSE_BYTES;
}

/** Validate fields present in partial responses. Legacy fields still receive resource bounds. */
export function validModelObject(value: unknown, schema: Shape = { type: Type.OBJECT }): boolean {
  function check(item: unknown, shape: Shape, depth: number, field?: string): boolean {
    if (depth > 12) return false;
    // The QA adapter validates optional estimated regions and keeps the finding
    // when the estimate is unusable. Apply resource bounds here regardless.
    if (field === 'thumbnailRegion' || field === 'visualAssessments' || field === 'visualRegions') shape = {};
    if (shape.type === Type.OBJECT && (!item || typeof item !== 'object' || Array.isArray(item))) return false;
    if (shape.type === Type.ARRAY && !Array.isArray(item)) return false;
    if (shape.type === Type.STRING && typeof item !== 'string') return false;
    if ((shape.type === Type.NUMBER || shape.type === Type.INTEGER) &&
        (typeof item !== 'number' || !Number.isFinite(item))) return false;
    if (shape.type === Type.BOOLEAN && typeof item !== 'boolean') return false;

    if (Array.isArray(item)) return item.length <= 128 && item.every(entry => check(entry, shape.items ?? {}, depth + 1));
    if (item && typeof item === 'object') {
      const entries = Object.entries(item);
      return entries.length <= 128 && entries.every(([key, entry]) =>
        key !== '__proto__' && key !== 'constructor' && key !== 'prototype' &&
        check(entry, shape.properties?.[key] ?? {}, depth + 1, key),
      );
    }
    if (typeof item === 'string') return item.length <= 8000;
    return typeof item !== 'number' || Number.isFinite(item);
  }

  return check(value, schema, 0);
}


// Read the raw response before legacy defaults can create apparent observations.
export function hasAnalysisObservation(data: Record<string, any>): boolean {
  const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0 &&
    !/^\[?(?:unreadable|unclear|unknown|illegible|n\/a|\?+)\]?$/i.test(v.trim());
  const extraction = data.structuredExtraction;
  const evidence = [extraction?.ocrText, extraction?.visibleObjects,
    extraction?.numbersAndQuantities?.thumbnailNumbers, extraction?.brands?.thumbnailBrands,
    extraction?.productModels?.thumbnailModels];
  return evidence.some(values => Array.isArray(values) && values.some(text));
}

// A comparison cannot serve as its own visual source. Screen it once for both consumers.
export function screenComparisons(data: Record<string, any>) {
  const extraction = data.structuredExtraction;
  const trusted = reliableExtraction(extraction?.confidenceLevel);
  if (!Array.isArray(data.contradictions)) return;
  data.contradictions = data.contradictions.filter((c: any) =>
    trusted && ['medium', 'high'].includes(c.confidence) &&
    ['minor','major','critical'].includes(c.severity) && comparisonTypes.has(c.type) &&
    [c.titleValue,c.thumbnailValue,c.description].every(v => typeof v === 'string' && v.trim()) &&
    c.titleValue.trim().toLowerCase() !== c.thumbnailValue.trim().toLowerCase() &&
    (c.type !== 'person_mismatch' || extraction?.namedPeople?.identificationConfidence === 'high') &&
    (c.type !== 'language_mismatch' || extraction?.ocrText?.some((s: string) => s.trim())));
}

const comparisonTypes = new Set(['category_mismatch','audience_mismatch','topic_mismatch',
  'numeric_conflict','brand_conflict','model_conflict','person_mismatch','emotional_conflict',
  'adjective_polarity_conflict','language_mismatch']);

// Legacy responses can omit confidence. Unknown explicit values cannot upgrade trust.
export function reliableExtraction(level?: string) {
  return level === undefined || ['medium','high'].includes(level.trim().toLowerCase());
}
