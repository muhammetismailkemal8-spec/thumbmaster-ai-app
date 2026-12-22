import { legacyRevisions, editRelation } from '../utils/design-revisions';
import { getQaFindingRegions } from '../utils/qa-regions';
import React, { useState } from 'react';
import { Copy } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AnalysisResult, QaFinding, RevisionProgress } from '../types';
import { smartPlan, readRevisionProgress, saveRevisionProgress } from '../utils/qa-revisions';

export const ThumbnailRevisionPlanSection: React.FC<{ data: AnalysisResult; plan?: ReturnType<typeof smartPlan>; onRegion?: (f:QaFinding)=>void }> = ({ data, plan, onRegion }) => {
  const { t } = useLanguage();
  const items = plan ?? smartPlan(data.qaFindings,t);
  const strengths = data.visualAssessments?.filter(r => r.intent === 'strength' && r.evidence && r.explanation) ?? [];
  const legacy = data.engineVersion ? [] : legacyRevisions(data).rows;
  const experiments = [...(data.visualAssessments ?? []).filter(r => r.intent === 'experiment'),
    ...(data.extraExperiments ?? []), ...legacy].filter((r,i,list) => r.action && r.evidence && r.explanation &&
      !items.some(item=>editRelation(item.action,r.action!)==='duplicate' ||
      (item.finding.evidence[0]?.evidenceId === r.evidenceIds?.[0] && editRelation(item.action,r.action!)==='conflict')) &&
      !list.slice(0,i).some(other=>other.action && editRelation(other.action,r.action!)==='duplicate'));
  const section = (item: typeof items[number]) => item.finding.checkType === 'browser_image_measurement'
    ? t.technicalHeading : item.severity === 'critical' ? t.criticalFixes : t.improvementsHeading;
  const [progress, setProgress] = useState<RevisionProgress[]>(() => {
    try {
      return data.id && typeof window !== 'undefined' ? readRevisionProgress(window.localStorage, data.id) : [];
    } catch {
      return [];
    }
  });
  const [storageError, setStorageError] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const completed = new Set(progress.filter(item => item.completed).map(item => item.findingId));
  const completedCount = items.filter(item => completed.has(item.findingId)).length;

  const toggle = (findingId: string) => {
    const next = [...progress.filter(item => item.findingId !== findingId), {
      findingId,
      completed: !completed.has(findingId),
    }];
    setProgress(next);
    setCopyStatus('idle');
    try {
      if (data.id) saveRevisionProgress(window.localStorage, data.id, next);
    } catch {
      setStorageError(true);
    }
  };

  const copyChecklist = async () => {
    const lines = items.map(({ findingId, action, finding }) =>
      `[${completed.has(findingId) ? 'x' : ' '}] ${action}${finding.verification ? ' — '+finding.verification : ''}`,
    );
    if (experiments.length) lines.push(t.experimentsHeading, ...experiments.map(row => '• ' + row.action));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  };

  return (
    <section aria-labelledby="revision-checklist-title" className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="revision-checklist-title" className="text-lg font-bold text-white">{t.qaRevisionChecklist}</h2>
        {(items.length > 0 || experiments.length > 0) && (
          <button type="button" onClick={copyChecklist} className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800">
            <Copy className="h-4 w-4" />
            {t.qaRevisionCopy}
          </button>
        )}
      </div>
      {storageError && <p role="status" className="text-sm text-amber-300">{t.progressWarning}</p>}
      {strengths.length > 0 && <div className="space-y-1 text-sm text-emerald-200 break-words">
        <h3 className="font-semibold">{t.strengthHeading}</h3>
        {strengths.map(r => <p key={r.category}>{r.evidence} · {r.explanation}</p>)}
      </div>}
      {(data.analysisCompletion === 'complete' || (!data.analysisCompletion && data.coverage?.visual === 6 && data.coverage.core === 5)) && !data.qaFindingsUnavailable &&
        !data.qaFindings?.some(f => f.severity === 'critical') && <p className="text-sm text-slate-300">{t.noCritical}</p>}
      {items.length === 0 ? (
        <p className="text-sm text-slate-300">{t.qaRevisionEmpty}</p>
      ) : (
        <>
          <p role="status" className="text-sm text-slate-400">{t.qaRevisionCompleted(completedCount, items.length)}</p>
          <progress className="w-full h-2 accent-sky-400" aria-label={t.qaRevisionChecklist} value={completedCount} max={items.length}/>
          <p className="text-xs text-slate-400">{t.userMarked}</p>
          <ul className="space-y-2">
            {items.map(({ findingId, severity, action, finding, id }, index) => (
              <li key={id} data-finding-id={findingId} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                {(!index || section(items[index-1]) !== section(items[index])) &&
                  <h3 className="mb-2 text-xs font-semibold text-sky-200">{section(items[index])}</h3>}
                {finding.recommendedAction && <p className="text-xs break-words text-slate-300">
                  {finding.evidence[0]?.value} · {finding.description}
                </p>}
                <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-200">
                  <input type="checkbox" checked={completed.has(findingId)} onChange={() => toggle(findingId)} className="mt-1 h-4 w-4 shrink-0 accent-amber-400" />
                  <span className="min-w-0 break-words">{action}</span>
                </label>
                {finding.verification && <p className="pl-7 text-xs text-slate-300">{t.verifyEdit} · {finding.verification}</p>}
                <a className="inline-block pl-7 text-xs font-semibold text-sky-300 underline" href={`#qa-finding-${encodeURIComponent(findingId)}`}>
                  {t.qaStatuses[severity === 'critical' ? 'critical' : 'warning']} · {t.qaRevisionViewFinding}
                </a>
                {onRegion && !!getQaFindingRegions(finding).length && <button type="button" className="pl-7 text-xs text-sky-300 underline"
                  onClick={()=>onRegion(finding)}>{t.showRegion}</button>}
              </li>
            ))}
          </ul>
          {copyStatus !== 'idle' && (
            <p role="status" className="text-xs text-slate-300">{copyStatus === 'copied' ? t.qaRevisionCopied : t.qaRevisionCopyFailed}</p>
          )}
        </>
      )}
      {experiments.length > 0 && <div className="space-y-2 rounded-lg border border-slate-700 p-3 text-sm break-words">
        <h3 className="font-semibold text-sky-200">{t.experimentsHeading}</h3>
        <p className="text-xs text-slate-400">{t.experimentNote}</p>
        {experiments.map((r,i) => <div key={i}><p>{r.action}</p>
          <p className="text-xs text-slate-300">{r.evidence} · {r.explanation}</p>
          {r.verification && <p className="text-xs text-slate-300">{t.verifyEdit} · {r.verification}</p>}</div>)}
      </div>}
    </section>
  );
};
