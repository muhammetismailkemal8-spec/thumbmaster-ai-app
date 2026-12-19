import type { QaFinding } from '../types.js';

export function groupFindings(findings: readonly QaFinding[] = [], byIssue = false) {
  const groups = new Map<string, QaFinding[]>();
  for (const finding of findings) {
    const key = finding.checkType === 'browser_image_measurement' && finding.measurement && finding.evidence[0]
      ? JSON.stringify([finding.category, finding.severity, finding.action, byIssue && finding.severity !== 'passed' ? null : finding.evidence[0].value,
          finding.measurement.rule, finding.measurement.threshold])
      : finding.id;
    const group = groups.get(key) ?? [];
    group.push(finding);
    groups.set(key, group);
  }
  return [...groups.values()].map(items => {
    items.sort((a,b) => Number(b.evidence[0]?.source === 'source_image') - Number(a.evidence[0]?.source === 'source_image'));
    return { finding: items[0], items };
  });
}
