import { QA_IMAGE_MEASUREMENT_CATEGORIES, type QaCategory, type QaFinding } from '../types.js';

const measuredCategories = new Set<QaCategory>(QA_IMAGE_MEASUREMENT_CATEGORIES);
type MeasurementScope = 'source_image' | 'processed_image';

export function qaRuleKey(category: QaCategory, scope?: MeasurementScope): string {
  return scope ? `measurement:${scope}:${category}` : `ai:${category}`;
}

function defaultRuleKey(finding: QaFinding): string | undefined {
  if (!measuredCategories.has(finding.category)) {
    return qaRuleKey(finding.category);
  }
  const scopes = new Set(finding.evidence.flatMap(({ source }) =>
    source === 'source_image' || source === 'processed_image' ? [source] : [],
  ));
  if (scopes.size !== 1) return undefined;
  return qaRuleKey(finding.category, [...scopes][0]);
}

function indexIssues(findings: readonly QaFinding[]) {
  const issues = new Map<string, QaFinding>();
  const ids = new Set<string>();
  for (const finding of findings) {
    if (!finding.id?.trim()) throw new Error('QA finding ID is missing.');
    if (ids.has(finding.id)) throw new Error('Duplicate QA finding ID in report.');
    ids.add(finding.id);
    if (finding.severity === 'passed' || finding.action === 'NO_CHANGE') continue;

    const baseRuleKey = defaultRuleKey(finding);
    if (!baseRuleKey || !finding.fingerprint?.trim()) {
      throw new Error('QA issue lacks a comparable identity.');
    }
    const key = JSON.stringify([baseRuleKey, finding.ruleKey || baseRuleKey, finding.fingerprint]);
    if (issues.has(key)) throw new Error('Duplicate QA issue identity in report.');
    issues.set(key, finding);
  }
  return issues;
}

/** Compare two complete sets of findings. Resolved means no longer reported by the checks. */
export function compareQaFindings(previous: readonly QaFinding[], current: readonly QaFinding[]) {
  const previousIssues = indexIssues(previous);
  const currentIssues = indexIssues(current);
  const matched: Array<{ previous: QaFinding; current: QaFinding }> = [];
  const added: QaFinding[] = [];
  const resolved: QaFinding[] = [];

  for (const [key, finding] of currentIssues) {
    const before = previousIssues.get(key);
    if (before) matched.push({ previous: before, current: finding });
    else added.push(finding);
  }
  for (const [key, finding] of previousIssues) {
    if (!currentIssues.has(key)) resolved.push(finding);
  }
  return { matched, added, resolved };
}
