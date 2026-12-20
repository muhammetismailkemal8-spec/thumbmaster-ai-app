import { qaValuesDiffer } from '../src/utils/qa-values.js';

// Run after response shape validation, before both scoring and QA adaptation.
// Keep punctuation between words flexible, but never match "15" inside "150".
function containsLabel(text: string, value: string) {
  const words = (s: string) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
  const target = words(value).join('');
  if (!target) return false;
  let sequence = '';
  for (const word of words(text)) {
    sequence += word;
    if (sequence === target || word === target) return true;
    if (!target.startsWith(sequence)) sequence = target.startsWith(word) ? word : '';
  }
  return false;
}

export function filterProductEvidence(data: Record<string, any>, title: string) {
  const extraction = data.structuredExtraction;
  if (!extraction) return;
  const visible: string[] = [...(extraction.ocrText ?? []), ...(extraction.visibleObjects ?? [])];
  const versions: [string, string][] = [];
  function supported(type: 'brand_conflict' | 'model_conflict', left: unknown, right: unknown, reliable = true) {
    if (typeof left !== 'string' || typeof right !== 'string' || !containsLabel(title, left) ||
        !visible.some(line => containsLabel(line, right))) return false;
    if (reliable && type === 'model_conflict' && qaValuesDiffer(type, left, right) &&
        /\p{L}/u.test(left) && /\p{L}/u.test(right)) versions.push([left, right]);
    return true;
  }

  const models = extraction.productModels;
  const brands = extraction.brands;
  if (models?.hasConflict && !supported('model_conflict', models.titleModels?.join(', '), models.thumbnailModels?.join(', '))) {
    models.hasConflict = false;
  }
  if (brands?.hasConflict && !supported('brand_conflict', brands.titleBrands?.join(', '), brands.thumbnailBrands?.join(', '))) {
    brands.hasConflict = false;
  }
  if (Array.isArray(data.contradictions)) {
    data.contradictions = data.contradictions.filter((item: any) =>
      !['model_conflict', 'brand_conflict'].includes(item.type) ||
      supported(item.type, item.titleValue, item.thumbnailValue, ['medium', 'high'].includes(item.confidence)));
  }
  if (!versions.length) return;
  const duplicate = (left: unknown, right: unknown) => typeof left === 'string' && typeof right === 'string' &&
    /^\d+$/.test(left) && /^\d+$/.test(right) &&
    versions.some(([a, b]) => containsLabel(a, left) && containsLabel(b, right));
  const counts = extraction.numbersAndQuantities;
  if (counts?.hasConflict && duplicate(counts.titleNumbers?.join(', '), counts.thumbnailNumbers?.join(', '))) {
    counts.hasConflict = false;
  }
  if (Array.isArray(data.contradictions)) {
    data.contradictions = data.contradictions.filter((item: any) =>
      item.type !== 'numeric_conflict' || !duplicate(item.titleValue, item.thumbnailValue));
  }
}
