import { reliableExtraction } from './_model-response.js';
import { visualEvidenceLookup } from './_visual-assessments.js';
import { mentionsQuantity, qaValuesDiffer } from '../src/utils/qa-values.js';
import { qaRuleKey } from '../src/utils/qa-identity.js';
import { isEstimatedQaRegion } from '../src/utils/qa-regions.js';
import { createHash } from 'node:crypto';
import { VISUAL_KEYS, AI_QA_CATEGORIES, type QaCategory, type QaEvidence, type QaFinding, type VisualAssessment, type StructuredExtraction } from '../src/types.js';

type Candidate = Omit<QaFinding, 'id' | 'ruleKey' | 'fingerprint' | 'severity'> & { severity: Exclude<QaFinding['severity'], 'passed'> };
type LegacyQaInput = {
  contradictions?: unknown;
  reviews?: VisualAssessment[];
  structuredExtraction?: Partial<StructuredExtraction>;
  revisionPlan?: unknown;
  hasImage: boolean;
};

const severityOrder = ['minor', 'major', 'critical'] as const;
const categories = new Set<string>(AI_QA_CATEGORIES);
const designCategories = new Set<string>(VISUAL_KEYS);
const comparisonSources = ['title', 'thumbnail'] as const;
const valueRuleCategories = new Set(['numeric_conflict', 'brand_conflict', 'model_conflict']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function canonical(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function validEvidence(value: unknown): value is QaEvidence {
  return isRecord(value) && hasText(value.value) &&
    ((value.source === 'title' || value.source === 'thumbnail') ? value.provenance === 'ai_inferred'
      : value.source === 'revision_plan' && value.provenance === 'revision_plan') &&
    (value.region === undefined || (value.source === 'thumbnail' && isEstimatedQaRegion(value.region)));
}

export function validateQaFindings(value: unknown): value is QaFinding[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  const fingerprints = new Set<string>();
  for (const finding of value) {
    if (!isRecord(finding) || !hasText(finding.id) || !hasText(finding.fingerprint) ||
        ids.has(finding.id) || fingerprints.has(finding.fingerprint) ||
        typeof finding.category !== 'string' || !categories.has(finding.category) ||
        (finding.ruleKey !== undefined && finding.ruleKey !== qaRuleKey(finding.category as QaCategory)) ||
        !severityOrder.some(severity => severity === finding.severity) ||
        (finding.confidence !== 'high' && finding.confidence !== 'medium') ||
        !hasText(finding.description) || 'completed' in finding ||
        !Array.isArray(finding.evidence) || !finding.evidence.every(validEvidence)) {
      return false;
    }
    const evidence = finding.evidence as QaEvidence[];
    if (designCategories.has(finding.category)) {
      if (finding.checkType !== 'ai_assessment' || finding.confidence !== 'medium' ||
          !hasText(finding.recommendedAction) || !evidence.length || evidence.some(e => e.source !== 'thumbnail')) return false;
    } else if (finding.category === 'directive_conflict') {
      if (finding.checkType !== 'revision_plan_rule' || evidence.length < 2 || evidence.some(item => item.source !== 'revision_plan') ||
          new Set(evidence.map(item => canonical(item.value))).size < 2) return false;
    } else if (finding.confidence !== 'medium' ||
               (finding.checkType !== 'ai_assessment' &&
                !(finding.checkType === 'rule_on_ai_evidence' && valueRuleCategories.has(finding.category))) ||
               !comparisonSources.every(source => evidence.some(item => item.source === source)) ||
               evidence.some(item => item.source === 'revision_plan')) {
      return false;
    }
    ids.add(finding.id);
    fingerprints.add(finding.fingerprint);
  }
  return true;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function evidenceKey(item: QaEvidence): string {
  const region = item.region;
  return JSON.stringify([item.source, canonical(item.value),
    region && [region.x, region.y, region.width, region.height]]);
}

function modelRegion(item: Record<string, unknown>, ocrText: unknown) {
  const region = item.thumbnailRegion;
  if (typeof item.type !== 'string' || !valueRuleCategories.has(item.type) ||
      item.confidence !== 'high' || !isRecord(region) || !hasText(region.visibleValue) ||
      !hasText(item.thumbnailValue) || canonical(region.visibleValue) !== canonical(item.thumbnailValue)) return undefined;

  if (item.type === 'numeric_conflict') {
    if (!Array.isArray(ocrText)) return undefined;
    const visibleValue = canonical(region.visibleValue);
    const containsValue = ocrText.some(text =>
      hasText(text) && mentionsQuantity(text, visibleValue),
    );
    if (!containsValue) return undefined;
  }

  const { x, y, width, height } = region;
  const estimate = { kind: 'estimated', x, y, width, height };
  return isEstimatedQaRegion(estimate) ? estimate : undefined;
}

function comparison(
  category: QaCategory, title: unknown, thumbnail: unknown, description: string,
  severity: Candidate['severity'], checkType: Candidate['checkType'] = 'ai_assessment',
): Candidate[] {
  if (!hasText(title) || !hasText(thumbnail) || !qaValuesDiffer(category, title, thumbnail)) return [];
  return [{
    category, severity, checkType, confidence: 'medium', description,
    evidence: [
      { source: 'title', provenance: 'ai_inferred', value: title.trim() },
      { source: 'thumbnail', provenance: 'ai_inferred', value: thumbnail.trim() },
    ],
  }];
}

function observedValues(values: unknown): string | undefined {
  if (!Array.isArray(values) || !values.every(hasText)) return undefined;
  return [...new Map(values.map(value => [canonical(value), value.trim()])).entries()]
    .sort(([a], [b]) => compareText(a, b)).map(([, value]) => value).join(', ');
}

function extractComparisons(extraction: LegacyQaInput['structuredExtraction']): Candidate[] {
  const numbers = extraction?.numbersAndQuantities;
  const brands = extraction?.brands;
  const models = extraction?.productModels;
  const tone = extraction?.emotionalTone;
  const category = extraction?.categoryAdherence;
  const people = extraction?.namedPeople;
  const language = extraction?.detectedLanguage;
  const candidates: Candidate[] = [];

  if (numbers?.hasConflict === true) candidates.push(...comparison(
    'numeric_conflict', observedValues(numbers.titleNumbers), observedValues(numbers.thumbnailNumbers),
    'The title and thumbnail report different quantities in the AI extraction.', 'critical', 'rule_on_ai_evidence',
  ));
  if (brands?.hasConflict === true) candidates.push(...comparison(
    'brand_conflict', observedValues(brands.titleBrands), observedValues(brands.thumbnailBrands),
    'The title and thumbnail identify different brands in the AI extraction.', 'critical', 'rule_on_ai_evidence',
  ));
  if (models?.hasConflict === true) candidates.push(...comparison(
    'model_conflict', observedValues(models.titleModels), observedValues(models.thumbnailModels),
    'The title and thumbnail identify different product models in the AI extraction.', 'critical', 'rule_on_ai_evidence',
  ));
  if (tone?.isOpposite === true) candidates.push(...comparison(
    'emotional_conflict', tone.titleTone, tone.thumbnailTone,
    'The title and thumbnail convey opposing tones.', 'major',
  ));
  if (category?.isConsistent === false) candidates.push(...comparison(
    'category_mismatch', category.selectedCategory, category.detectedContentNiche,
    'The selected category differs from the detected content niche.', 'critical',
  ));
  if (people?.verificationStatus === 'mismatch' && people.identificationConfidence === 'high') {
    candidates.push(...comparison(
      'person_mismatch', observedValues(people.titlePeople), observedValues(people.thumbnailPeople),
      'The title and thumbnail identify different people.', 'critical',
    ));
  }
  if (language?.hasMismatch === true) candidates.push(...comparison(
    'language_mismatch', language.titleLanguage, language.thumbnailTextLanguage,
    'The title and thumbnail text use different languages.', 'major',
  ));
  return candidates;
}

const directiveGroups = [
  ['addDirectives', 'ADD'],
  ['removeDirectives', 'REMOVE'],
  ['adjustDirectives', 'ADJUST'],
] as const;

function findDirectiveConflicts(plan: unknown): Array<{ key: string; candidate: Candidate }> {
  if (!isRecord(plan)) return [];
  const targets = new Map<string, { target: string; removes: boolean; retains: boolean; evidence: QaEvidence[] }>();
  for (const [group, action] of directiveGroups) {
    const directives = plan[group];
    if (!Array.isArray(directives)) continue;
    for (const directive of directives) {
      if (!isRecord(directive) || !hasText(directive.targetElement) || !hasText(directive.instruction)) continue;
      const target = directive.targetElement.trim();
      const key = canonical(target);
      if (/\b(timestamp|dead zone|duration badge|high-impact text hook)\b/.test(key)) continue;
      const entry = targets.get(key) ?? { target, removes: false, retains: false, evidence: [] };
      if (action === 'REMOVE') entry.removes = true;
      else entry.retains = true;
      entry.evidence.push({ source: 'revision_plan', provenance: 'revision_plan', value: `${action}: ${directive.instruction.trim()}` });
      targets.set(key, entry);
    }
  }
  return Array.from(targets, ([key, entry]) => ({ key, entry }))
    .filter(({ entry }) => entry.removes && entry.retains)
    .map(({ key, entry }) => ({
      key,
      candidate: {
        category: 'directive_conflict',
        checkType: 'revision_plan_rule',
        severity: 'major',
        confidence: 'high',
        description: `Revision directives disagree on whether to remove ${entry.target}.`,
        evidence: entry.evidence,
      },
    }));
}

export function adaptLegacyQaFindings(input: LegacyQaInput): QaFinding[] {
  if (!input.hasImage) return [];

  const reported = Array.isArray(input.contradictions) ? input.contradictions : [];
  const comparisons = extractComparisons(input.structuredExtraction);
  const hasOcr = Array.isArray(input.structuredExtraction?.ocrText) &&
    input.structuredExtraction.ocrText.some(hasText);
  for (const item of reported) {
    if (!isRecord(item) || typeof item.type !== 'string' || !categories.has(item.type) ||
        designCategories.has(item.type) || item.type === 'directive_conflict' || !hasText(item.description) ||
        (item.confidence !== 'medium' && item.confidence !== 'high')) continue;
    const severity = severityOrder.find(level => level === item.severity);
    if (!severity) continue;
    const [candidate] = comparison(
      item.type as QaCategory, item.titleValue, item.thumbnailValue,
      item.description.trim(), severity,
    );
    if (!candidate) continue;
    const region = modelRegion(item, input.structuredExtraction?.ocrText);
    if (region) {
      candidate.evidence = candidate.evidence.map(evidence =>
        evidence.source === 'thumbnail' ? { ...evidence, region } : evidence,
      );
    }
    comparisons.push(candidate);
  }

  // One issue can be visible in several places. Keep the evidence regions, but leave
  // them out of the identity so moving or discovering a region does not create an issue.
  const entries = (reliableExtraction(input.structuredExtraction?.confidenceLevel) ? comparisons : [])
    .filter(candidate => candidate.category !== 'language_mismatch' || hasOcr)
    .map(candidate => ({ candidate, key: JSON.stringify(candidate.evidence.map(({ region, ...item }) => evidenceKey(item))) }));
  entries.push(...findDirectiveConflicts(input.revisionPlan));

  const findings = new Map<string, Candidate & Pick<QaFinding, 'id' | 'ruleKey' | 'fingerprint'>>();
  for (const { key, candidate } of entries) {
    const fingerprint = createHash('sha256').update(JSON.stringify([candidate.category, key])).digest('hex');
    const existing = findings.get(fingerprint);
    const evidence = [...(existing?.evidence ?? []), ...candidate.evidence];
    evidence.sort((a, b) => compareText(evidenceKey(a), evidenceKey(b)) || compareText(a.value, b.value));
    const uniqueEvidence = [...new Map(evidence.map(item => [evidenceKey(item), item])).values()];
    const locatedValues = new Set(uniqueEvidence.filter(item => item.region).map(item => evidenceKey({ ...item, region: undefined })));
    const mergedEvidence = uniqueEvidence.filter(item => item.region || !locatedValues.has(evidenceKey(item)));
    const severity = existing && severityOrder.indexOf(existing.severity) > severityOrder.indexOf(candidate.severity)
      ? existing.severity : candidate.severity;
    const useExistingDescription = existing && (
      existing.checkType === candidate.checkType
        ? compareText(existing.description, candidate.description) < 0
        : existing.checkType === 'rule_on_ai_evidence'
    );
    const { checkType, description } = useExistingDescription ? existing : candidate;
    findings.set(fingerprint, {
      id: `qa-${fingerprint}`,
      ruleKey: qaRuleKey(candidate.category),
      fingerprint, category: candidate.category,
      severity, checkType, confidence: candidate.confidence, description, evidence: mergedEvidence,
    });
  }
  // Only one edit per target. Conflicting suggestions need review, not two checkboxes.
  const reviews = (input.reviews ?? []).filter(r => r.intent !== 'experiment' && r.action && r.evidence && r.explanation && designCategories.has(r.category));
  const lookup = visualEvidenceLookup(input.structuredExtraction);
  const reviewTarget = (review: VisualAssessment) =>
    lookup(review.evidence!, review.category) ?? canonical(review.evidence!);
  for (const review of reviews) {
    const target = reviewTarget(review);
    const evidenceId = review.evidenceIds?.[0];
    const sameTarget = (other: VisualAssessment) => evidenceId && other.evidenceIds?.length
      ? other.evidenceIds[0] === evidenceId : reviewTarget(other) === target;
    if (reviews.some(other => other !== review && sameTarget(other) && other.action !== review.action) ||
        [...findings.values()].some(item => item.recommendedAction &&
          canonical(item.recommendedAction) === canonical(review.action!) &&
          (!evidenceId || !item.evidence[0]?.evidenceId || item.evidence[0].evidenceId === evidenceId)) ||
        [...findings.values()].some(item => item.evidence.some(e =>
          e.evidenceId && evidenceId ? e.evidenceId === evidenceId : canonical(e.value) === target))) continue;
    const category = review.category as QaCategory;
    const fingerprint = createHash('sha256').update(JSON.stringify([category,target])).digest('hex');
    const region = review.regions.find(r => evidenceId ? r.evidenceId === evidenceId :
      (lookup(r.evidence, review.category) ?? canonical(r.evidence)) === target);
    findings.set(fingerprint, {
      id: 'qa-' + fingerprint, fingerprint, category, ruleKey: qaRuleKey(category), confidence: 'medium',
      severity: 'major', checkType: 'ai_assessment', description: review.explanation!, recommendedAction: review.action,
      evidence: [{ source: 'thumbnail', provenance: 'ai_inferred', value: review.evidence!, ...(evidenceId && { evidenceId }), region }],
    });
  }
  return [...findings.values()].sort((a, b) => compareText(a.id, b.id));
}

export function getAnalyzeQaFindings(input: LegacyQaInput, adapt = adaptLegacyQaFindings): QaFinding[] | null {
  try {
    const findings = adapt(input);
    if (!validateQaFindings(findings)) throw new Error('Invalid QA findings');
    return findings;
  } catch (error) {
    console.error('Failed to adapt QA findings in analyze-thumbnail.');
    return null;
  }
}
