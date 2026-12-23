import type { AnalysisResult } from '../types';

export function reviewStrengths(data: AnalysisResult) {
  if (data.engineVersion !== 7.1)
    return data.visualAssessments?.filter((r) => r.intent === 'strength' && r.evidence && r.explanation) ?? [];
  const text = data.creativeCritique;
  if (typeof text !== 'string' || !Array.isArray(data.reviewLinks)) return [];
  return data.reviewLinks.flatMap((link) => {
    if (link?.intent !== 'strength') return [];
    const source = data.critiqueSegments?.find((s) => s.id === link.sourceId);
    const evidence = data.visualEvidence?.find((e) => e.id === link.evidenceId)?.label;
    if (!source || !evidence) return [];
    return [{ category: link.category, evidence, explanation: text.slice(source.start, source.end) }];
  });
}
