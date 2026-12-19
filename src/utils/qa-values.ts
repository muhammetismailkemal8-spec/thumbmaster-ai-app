import type { QaCategory } from '../types.js';

function quantity(value: string) {
  // Only compare a single unambiguous quantity. Preserve currency and percent units.
  // A period is decimal; unsupported ranges and prose abstain.
  if (/^\d{1,3}(,\d{3})+$/.test(value)) value = value.replaceAll(',', '');
  const match = /^([$€£]?)(\d{1,24})(?:\.(\d{1,6}))?([km]?)(%?)$/.exec(value);
  if (!match || (match[1] && match[5]) || match[3]?.length === 3) return undefined;
  const [, currency, whole, fraction = '', scale, percent] = match;
  const places = scale === 'm' ? 6 : scale === 'k' ? 3 : 0;
  const microUnits = BigInt(whole + fraction.padEnd(6, '0')) * 10n ** BigInt(places);
  return { unit: currency + percent, microUnits };
}

export function qaValuesDiffer(category: QaCategory, left: string, right: string): boolean {
  const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const a = normalize(left);
  const b = normalize(right);
  if (!a || !b || a === b) return false;
  if (category === 'brand_conflict' || category === 'model_conflict') {
    const compact = (s: string) => s.replace(/[\s‐‑–-]+/gu, '');
    if (compact(a) === compact(b) || [a, b].some(value =>
      /^(?:unknown|unclear|unreadable|none|n\/a|not visible|unidentified)$|\?/i.test(value))) return false;
  }
  const numericBrand = category === 'brand_conflict' && /^[$€£]?\d/.test(a) && /^[$€£]?\d/.test(b);
  if (category === 'numeric_conflict' || numericBrand) {
    // Lowercase m can mean metres or minutes. Do not treat it as millions.
    if ([left, right].some(value => /\dm$/.test(value.trim()))) return false;
    const first = quantity(a);
    const second = quantity(b);
    return Boolean(first && second && first.unit === second.unit && first.microUnits !== second.microUnits);
  }
  return true;
}

/** Check the claimed quantity against the corresponding text, never the other source. */
export function mentionsQuantity(text: string, value: string) {
  const expected = quantity(value.trim().toLowerCase());
  if (!expected) return false;
  const tokens = text.match(/(?<![\p{L}\d])[$€£]?\d+(?:[.,]\d+)*[KkM]?%?(?![\p{L}\d?])/gu) ?? [];
  return tokens.some(token => {
    const actual = quantity(token.toLowerCase());
    return actual?.unit === expected.unit && actual.microUnits === expected.microUnits;
  });
}

// Reject ambiguous pairs, including a number reused for multiple roles.
export function compatibleQuantityContext(title: string, lines: string[], left: string, right: string) {
  const role = (text: string, value: string) => {
    const hits = [...text.matchAll(/[%$€£]?\d+(?:[.,]\d+)*[kKM]?%?/g)]
      .filter(m => mentionsQuantity(m[0], value));
    if (hits.length !== 1) return;
    const m = hits[0];
    const before = text.slice(0,m.index);
    const after = text.slice(m.index! + m[0].length);
    // A time, calendar date or a labeled background number is not a count.
    if (/\d[:/]$/.test(before) || /^[:/]\d/.test(after) ||
        /(?:roulette|rulet|serial|seri|timestamp|duration|model|s\/n)\s*[:#-]?\s*$/iu.test(before) ||
        /^(?:\s*[×x]\s*(?:faster|speed|daha|hızlı)|\s*\?)/iu.test(after)) return;
    if (/^(19|20)\d{2}$/.test(m[0]) || /^[x×]/i.test(after) || /^%/.test(m[0])) return;
    if (/[\p{L}]/u.test(text[m.index! - 1] ?? '')) return;
    return /^\s*(minutes?|mins?|seconds?|secs?|hours?|kg|km|days?|years?|dakika|saat|yıl)\b/i
      .exec(after)?.[1].toLowerCase().replace(/s$/, '') ?? 'count';
  };
  const first = role(title,left);
  return !!first && first === role(lines.join(' '),right);
}
