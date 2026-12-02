import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { QaFinding } from '../types';

export function ImageMeasurementDetails({ finding }: { finding: QaFinding }) {
  const { t } = useLanguage();
  const evidence = finding.evidence[0];
  if (!evidence || !finding.measurement) return null;
  return (
    <dl className="space-y-1 break-words text-xs text-slate-300">
      <div><dt className="inline font-semibold">{t.qaEvidenceSources[evidence.source]}</dt>{' — '}<dd className="inline">{evidence.value}</dd></div>
      <div><dt className="inline font-semibold">{t.qaRule}</dt>{' — '}<dd className="inline">{finding.measurement.rule}</dd></div>
      {finding.measurement.threshold && (
        <div><dt className="inline font-semibold">{t.qaThreshold}</dt>{' — '}<dd className="inline">{finding.measurement.threshold}</dd></div>
      )}
      {finding.action === 'NO_CHANGE' && <div><dt className="sr-only">{t.qaAction}</dt><dd>{t.qaNoChange}</dd></div>}
    </dl>
  );
}
