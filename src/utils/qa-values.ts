import type { QaCategory } from '../types.js';

function quantity(value: string) {
  // Only compare a single unambiguous quantity. Preserve currency and percent units.
  // A period is decimal; unsupported ranges and prose abstain.
  if (/^\d{1,3}(,\d{3})+$/.test(value)) value = value.replaceAll(',', '');
  const match = /^([$€£]?)(\d{1,24})(?:\.(\d{1,6}))?(k?)(%?)$/.exec(value);
  if (!match || (match[1] && match[5]) || match[3]?.length === 3) return undefined;
  const [, currency, whole, fraction = '', scale, percent] = match;
  const places = scale === 'k' ? 3 : 0;
  const microUnits = BigInt(whole + fraction.padEnd(6, '0')) * 10n ** BigInt(places);
  return { unit: currency + percent, microUnits };
}

export function qaValuesDiffer(category: QaCategory, left: string, right: string): boolean {
  const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const a = normalize(left);
  const b = normalize(right);
  if (!a || !b || a === b) return false;
  const numericBrand = category === 'brand_conflict' && /^[$€£]?\d/.test(a) && /^[$€£]?\d/.test(b);
  if (category === 'numeric_conflict' || numericBrand) {
    const first = quantity(a);
    const second = quantity(b);
    return Boolean(first && second && first.unit === second.unit && first.microUnits !== second.microUnits);
  }
  return true;
}
