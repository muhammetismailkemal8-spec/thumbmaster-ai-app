import { compatibleQuantityContext, qaValuesDiffer } from '../src/utils/qa-values.js';
import { createHash } from 'node:crypto';
import { type QaFinding, type VisualAssessment, type VisualEvidence } from '../src/types.js';
import { qaRuleKey } from '../src/utils/qa-identity.js';
import { editRelation, normalized } from '../src/utils/design-revisions.js';
import type { Critique } from './_critique.js';
import { validModelObject, comparisonTypes } from './_model-response.js';
import { structureSchema } from './_structure.js';
import { visualCategory } from './_visual-assessments.js';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const score = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : undefined);

// Project only the requested image evidence. Unknown legacy fields must never
// override source-based edits, ratings, owner identity or report state.
export function projectStructure(raw: Record<string, unknown>) {
  const extraction = raw.structuredExtraction;
  if (
    !record(extraction) ||
    !Array.isArray(extraction.visibleObjects) ||
    !Array.isArray(extraction.ocrText) ||
    !['high', 'medium', 'low'].includes(text(extraction.confidenceLevel)) ||
    !Array.isArray(raw.visualAssessments)
  )
    return;
  const schema = structureSchema.properties!;
  const fields = schema.structuredExtraction.properties!;
  const structuredExtraction = Object.fromEntries(
    Object.entries(extraction).filter(([key]) => Object.hasOwn(fields, key)),
  );
  if (!validModelObject(structuredExtraction, schema.structuredExtraction)) return;
  const rows = raw.visualAssessments
    .filter(record)
    .map(({ category, status, confidence, evidenceIds, explanation, score: value }) => ({
      category,
      status,
      confidence,
      evidenceIds: Array.isArray(evidenceIds) ? evidenceIds : [],
      explanation,
      score: score(value),
    }));
  const contradictions = Array.isArray(raw.contradictions)
    ? raw.contradictions.filter((c) => validModelObject(c, schema.contradictions.items))
    : [];
  return {
    structuredExtraction,
    visualAssessments: rows,
    contradictions,
    visualRegions: Array.isArray(raw.visualRegions) ? raw.visualRegions.filter(record) : [],
    curiosity: score(raw.curiosity),
    curiosityEvidenceId: text(raw.curiosityEvidenceId),
    curiosityReason: text(raw.curiosityReason),
  };
}

export const coreFields = {
  attention: 'visualImpact',
  readability: 'readability',
  visualFocus: 'clarity',
  titleMatch: 'titleThumbnailAlignment',
};
export function mapScores(data: Record<string, unknown>, rows: unknown[], reviews: VisualAssessment[]) {
  for (const [key, field] of Object.entries(coreFields)) {
    const review = reviews.find((r) => r.category === key);
    const matches = rows.filter(record).filter((r) => visualCategory(r.category) === key);
    if (review?.explanation && review.evidence && !review.partialEvidence && matches.length === 1)
      data[field] = score(matches[0].score);
  }
  if (!data.curiosityReason) delete data.curiosity;
}

export function resolveCritique(
  critique: Critique,
  raw: unknown,
  reviews: VisualAssessment[],
  evidence: Map<string, VisualEvidence>,
  findings: QaFinding[],
  contradiction: boolean,
  ratings: Record<string, unknown> = {},
) {
  const sources = new Map(
    critique.critiqueSegments.map(({ id, start, end }) => [
      id,
      critique.creativeCritique.slice(start, end).trim(),
    ]),
  );
  const covered = new Set<string>();
  const links = Array.isArray(raw) ? raw : [];
  const accepted: NonNullable<import('../src/types.js').AnalysisResult['reviewLinks']> = [];
  const reasons = {
    invalidSource: 0,
    invalidEvidence: 0,
    invalidIntent: 0,
    duplicate: 0,
    conflict: 0,
    missingDetail: 0,
  };
  let proposed = 0,
    revisions = 0;
  const extras: VisualAssessment[] = [];
  const edits: { id: string; action: string }[] = [];
  const rank = (intent: unknown) =>
    intent === 'improve' ? 0 : intent === 'experiment' ? 1 : intent === 'strength' ? 2 : 3;
  for (const link of [...links].sort(
    (a, b) => rank(a?.intent) - rank(b?.intent) || Number(b?.priority === 'high') - Number(a?.priority === 'high'),
  )) {
    const { sourceId, category, evidenceId, intent } = record(link) ? link : {};
    const edit = intent === 'improve' || intent === 'experiment';
    if (edit) proposed++;
    const quote = typeof sourceId === 'string' ? sources.get(sourceId) : undefined;
    if (!quote || typeof sourceId !== 'string' || quote !== text(link.quote)) {
      reasons.invalidSource++;
      continue;
    }
    const review = reviews.find((r) => r.category === category);
    const target = typeof evidenceId === 'string' ? evidence.get(evidenceId) : undefined;
    if (
      !target ||
      target.confidence === 'low' ||
      !review?.explanation ||
      review.partialEvidence ||
      !review.evidenceIds?.includes(target.id) ||
      (contradiction && category === 'titleMatch' && intent === 'strength')
    ) {
      reasons.invalidEvidence++;
      continue;
    }
    if (!edit && intent !== 'strength' && intent !== 'observe') {
      reasons.invalidIntent++;
      continue;
    }
    if (accepted.some((l) => l.sourceId === sourceId && l.evidenceId === target.id && l.category === category)) {
      reasons.duplicate++;
      continue;
    }
    let decision: (typeof accepted)[number]['intent'] = intent;
    if (edit) {
      const prior = edits.filter((e) => e.id === target.id);
      if (prior.some((e) => normalized(e.action) === normalized(quote))) {
        reasons.duplicate++;
        continue;
      }
      if (prior.some((e) => editRelation(e.action, quote) === 'conflict')) {
        decision = 'experiment';
        reasons.conflict++;
      }
      const benefit = detail(link.benefit),
        verification = detail(link.verification);
      if (!benefit || !verification) reasons.missingDetail++;
      const region = review.regions.find((r) => r.evidenceId === target.id);
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([review.category, target.id, quote]))
        .digest('hex');
      if (decision === 'experiment') {
        extras.push({
          ...review,
          evidenceIds: [target.id],
          evidence: target.label,
          regions: region ? [region] : [],
          intent: 'experiment',
          action: quote,
          verification,
          sourceId,
          benefit,
        });
      } else {
        findings.push({
          id: 'qa-' + fingerprint,
          fingerprint,
          category: review.category,
          ruleKey: qaRuleKey(review.category),
          severity: 'major',
          checkType: 'ai_assessment',
          confidence: 'medium',
          description: review.explanation,
          recommendedAction: quote,
          verification,
          sourceId,
          benefit,
          impact: link.priority === 'high' ? 'high' : 'normal',
          evidence: [
            { source: 'thumbnail', provenance: 'ai_inferred', value: target.label, evidenceId: target.id, region },
          ],
        });
      }
      edits.push({ action: quote, id: target.id });
      revisions++;
    } else if (intent === 'strength') {
      const rating = review.score ?? score(ratings[coreFields[review.category]]);
      if (review.status === 'difficult' || rating === undefined || rating < 40) {
        reasons.invalidIntent++;
        continue;
      }
      review.intent = 'strength';
    }
    accepted.push({ sourceId, evidenceId: target.id, category: review.category, intent: decision });
    covered.add(sourceId);
  }
  return {
    accepted,
    extras,
    metrics: { sourceCount: sources.size, coveredSources: covered.size, proposed, revisions, reasons },
    incomplete:
      covered.size !== sources.size || Object.entries(reasons).some(([key, n]) => key !== 'conflict' && n > 0),
  };
}

function detail(value: unknown) {
  const prose = text(value);
  return /\b(?:ctr|click-through|guarantee\w*|subscribers?|views)\b|garanti|izlenme|tıklanma/iu.test(prose)
    ? ''
    : prose;
}

export function validComparisons(items: unknown) {
  return (
    Array.isArray(items) &&
    items.every(
      (item) =>
        record(item) &&
        comparisonTypes.has(text(item.type)) &&
        ['type', 'description', 'thumbnailValue', 'titleValue'].every((k) => text(item[k])) &&
        ['high', 'medium', 'low'].includes(text(item.confidence)) &&
        ['minor', 'major', 'critical'].includes(text(item.severity)) &&
        validModelObject(item, structureSchema.properties!.contradictions.items),
    )
  );
}

// Recover omitted, explicit list promises only. Never compare isolated table
// numbers, product codes, dates or multipliers against a count.
export function explicitListConflict(title: string, lines: string[]) {
  if ((title.match(/\d+/g) ?? []).length !== 1 || (lines.join(' ').match(/\d+/g) ?? []).length !== 1) return;
  const list =
    /^(?:top\s+)?(\d{1,3})\s+(?:AI\s+)?(tools|tips|steps|ideas|tricks|apps|gadgets|araç|ipucu|adım|uygulama)(?:\s|$)/iu;
  const a = list.exec(title.trim()),
    b = list.exec(lines.join(' ').trim());
  if (
    !a ||
    !b ||
    normalized(a[2]) !== normalized(b[2]) ||
    !qaValuesDiffer('numeric_conflict', a[1], b[1]) ||
    !compatibleQuantityContext(title, lines, a[1], b[1])
  )
    return;
  return { titleNumbers: [a[1]], thumbnailNumbers: [b[1]], hasConflict: true };
}
