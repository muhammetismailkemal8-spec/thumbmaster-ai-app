import { groupFindings } from './qa-grouping.js';
import { VISUAL_LIMITS } from '../types.js';
import type { englishTranslations } from '../i18n/translations.js';
import { qaValuesDiffer } from './qa-values.js';
import type { QaFinding, RevisionProgress } from '../types.js';

const actionableCategories = new Set(['numeric_conflict', 'brand_conflict', 'model_conflict']);

export interface QaRevisionItem {
  findingId: string;
  severity: 'critical' | 'major';
  thumbnailValue: string;
  titleValue: string;
}

function normalize(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function onlyEvidenceValue(finding: QaFinding, source: 'title' | 'thumbnail') {
  const values = new Map<string, string>();
  for (const evidence of finding.evidence) {
    if (evidence.source !== source || evidence.provenance !== 'ai_inferred' || typeof evidence.value !== 'string') continue;
    const key = normalize(evidence.value);
    if (key) values.set(key, evidence.value.trim());
  }
  return values.size === 1 ? values.values().next().value : undefined;
}

export function getQaRevisionItems(findings: readonly QaFinding[] | undefined): QaRevisionItem[] {
  const edits = new Map<string, QaRevisionItem | null>();
  const seenFindings = new Set<string>();
  for (const finding of findings ?? []) {
    if (finding.action === 'NO_CHANGE' || (finding.severity !== 'critical' && finding.severity !== 'major') ||
        (finding.checkType !== 'rule_on_ai_evidence' && finding.checkType !== 'ai_assessment') ||
        !actionableCategories.has(finding.category) || seenFindings.has(finding.id)) continue;

    const thumbnailValue = onlyEvidenceValue(finding, 'thumbnail');
    const titleValue = onlyEvidenceValue(finding, 'title');
    if (!thumbnailValue || !titleValue || !qaValuesDiffer(finding.category, thumbnailValue, titleValue)) continue;

    seenFindings.add(finding.id);
    const key = normalize(thumbnailValue);
    const previous = edits.get(key);
    if (previous === null || (previous && normalize(previous.titleValue) !== normalize(titleValue))) {
      edits.set(key, null);
    } else if (!previous || (previous.severity === 'major' && finding.severity === 'critical')) {
      edits.set(key, { findingId: finding.id, severity: finding.severity, thumbnailValue, titleValue });
    }
  }
  return [...edits.values()]
    .filter((item): item is QaRevisionItem => item !== null)
    .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
}

function progressKey(analysisId: string) {
  return `thumbmaster_revision_progress:${analysisId}`;
}

export function readRevisionProgress(storage: Pick<Storage, 'getItem'>, analysisId: string): RevisionProgress[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(progressKey(analysisId)) ?? '[]');
    return Array.isArray(saved)
      ? saved.filter(item => item && typeof item.findingId === 'string' && typeof item.completed === 'boolean')
      : [];
  } catch {
    return [];
  }
}

export function saveRevisionProgress(
  storage: Pick<Storage, 'setItem'>, analysisId: string, progress: RevisionProgress[],
) {
  storage.setItem(progressKey(analysisId), JSON.stringify(progress));
}

export function removeRevisionProgress(storage: Pick<Storage, 'removeItem'>, analysisId: string) {
  storage.removeItem(progressKey(analysisId));
}

export function clearSavedThumbnailHistory(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>) {
  storage.removeItem('thumbmaster_audits');
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith(progressKey(''))) storage.removeItem(key);
  }
}

export function smartPlan(findings: QaFinding[] = [], t: typeof englishTranslations) {
  const edits = getQaRevisionItems(findings);
  const design = ['readability','visualFocus','clutter','attention','emotionalImpact','titleMatch'];
  return groupFindings(findings,true).flatMap(({finding}) => {
    if (finding.action === 'NO_CHANGE' || !['critical','major'].includes(finding.severity)) return [];
    const comparison = edits.find(e => e.findingId === finding.id);
    const index = design.indexOf(finding.category);
    const measured = finding.checkType === 'browser_image_measurement';
    const action = comparison ? t.qaRevisionInstruction(comparison.thumbnailValue,comparison.titleValue)
      : measured ? t.technicalEdit[finding.category] : index >= 0 ? finding.recommendedAction : undefined;
    if (!action) return [];
    const priority = comparison ? (finding.severity === 'critical' ? 1 : 2) : measured ? 6 : 3 + Math.min(index,2);
    return [{id: 'revision-' + finding.id, findingId: finding.id, severity:finding.severity,
      priority, action, finding, comparison}];
  }).sort((a,b) => a.priority-b.priority).slice(0,VISUAL_LIMITS.actions);
}
