import { VIEWER_INSTINCT_KINDS, type AnalysisResult, type QaCategory, type ViewerInstinctObservation } from '../types.js';

const kinds = new Set<string>(VIEWER_INSTINCT_KINDS);
const qaOverlap: Partial<Record<QaCategory, readonly ViewerInstinctObservation['kind'][]>> = {
  person_mismatch: ['face'],
  emotional_conflict: ['expression', 'threat'],
  adjective_polarity_conflict: ['status', 'reward', 'threat'],
};
const unsupportedClaims = /\b(?:subconscious|dopamine|amygdala|brain|milliseconds?|ctr|click.through|guarantee[sd]?)\b|\b\d+(?:\.\d+)?\s*(?:ms\b|%|\/\s*100\b)/i;

function canonical(text: string) {
  return text.normalize('NFKC').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function sameEvidence(a: string, b: string) {
  const left = canonical(a);
  const right = canonical(b);
  return Boolean(left && right &&
    (` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `)));
}

export function normalizeViewerInstinct(
  value: unknown,
  extraction: AnalysisResult['structuredExtraction'],
  qaFindings: AnalysisResult['qaFindings'],
): ViewerInstinctObservation[] {
  if (!Array.isArray(value) || extraction?.confidenceLevel === 'low') return [];

  const observations: ViewerInstinctObservation[] = [];
  let hasSuggestion = false;
  for (const item of value) {
    if (!item || typeof item !== 'object' || !kinds.has(item.kind) ||
        (item.source !== 'visible_object' && item.source !== 'thumbnail_text') ||
        typeof item.evidence !== 'string') continue;

    const evidence = item.evidence.trim().replace(/\s+/g, ' ');
    const key = canonical(evidence);
    if (!key || evidence.length > 100 || unsupportedClaims.test(evidence)) continue;
    const candidates = item.source === 'visible_object' ? extraction?.visibleObjects : extraction?.ocrText;
    if (!Array.isArray(candidates) || !candidates.some(text => typeof text === 'string' && canonical(text) === key)) continue;

    const duplicatesQa = qaFindings?.some(finding =>
      qaOverlap[finding.category]?.includes(item.kind) || finding.evidence.some(entry =>
        entry.source !== 'title' && typeof entry.value === 'string' && sameEvidence(evidence, entry.value),
      ),
    );
    if (duplicatesQa || observations.some(entry => sameEvidence(evidence, entry.evidence))) continue;

    const observation: ViewerInstinctObservation = { kind: item.kind, source: item.source, evidence };
    if (!hasSuggestion && item.suggestion === 'increase_visibility') {
      observation.suggestion = item.suggestion;
      hasSuggestion = true;
    }
    observations.push(observation);
    if (observations.length === 3) break;
  }
  return observations;
}
