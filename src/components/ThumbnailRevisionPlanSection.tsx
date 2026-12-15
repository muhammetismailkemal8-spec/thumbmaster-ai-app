import React, { useState } from 'react';
import { Copy } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AnalysisResult, RevisionProgress } from '../types';
import { getQaRevisionItems, readRevisionProgress, saveRevisionProgress } from '../utils/qa-revisions';

export const ThumbnailRevisionPlanSection: React.FC<{ data: AnalysisResult }> = ({ data }) => {
  const { t } = useLanguage();
  const items = getQaRevisionItems(data.qaFindings);
  const [progress, setProgress] = useState<RevisionProgress[]>(() => {
    try {
      return data.id && typeof window !== 'undefined' ? readRevisionProgress(window.localStorage, data.id) : [];
    } catch {
      return [];
    }
  });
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
      // Keep the current session's checkbox state when storage is unavailable.
    }
  };

  const copyChecklist = async () => {
    const lines = items.map(({ findingId, thumbnailValue, titleValue }) =>
      `[${completed.has(findingId) ? 'x' : ' '}] ${t.qaRevisionInstruction(thumbnailValue, titleValue)}`,
    );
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
        {items.length > 0 && (
          <button type="button" onClick={copyChecklist} className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800">
            <Copy className="h-4 w-4" />
            {t.qaRevisionCopy}
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-slate-300">{t.qaRevisionEmpty}</p>
      ) : (
        <>
          <p role="status" className="text-sm text-slate-400">{t.qaRevisionCompleted(completedCount, items.length)}</p>
          <ul className="space-y-2">
            {items.map(({ findingId, severity, thumbnailValue, titleValue }) => (
              <li key={findingId} data-finding-id={findingId} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-200">
                  <input type="checkbox" checked={completed.has(findingId)} onChange={() => toggle(findingId)} className="mt-1 h-4 w-4 shrink-0 accent-amber-400" />
                  <span className="min-w-0 break-words">{t.qaRevisionInstruction(thumbnailValue, titleValue)}</span>
                </label>
                <a className="inline-block pl-7 text-xs font-semibold text-sky-300 underline" href={`#qa-finding-${encodeURIComponent(findingId)}`}>
                  {t.qaStatuses[severity === 'critical' ? 'critical' : 'warning']} · {t.qaRevisionViewFinding}
                </a>
              </li>
            ))}
          </ul>
          {copyStatus !== 'idle' && (
            <p role="status" className="text-xs text-slate-300">{copyStatus === 'copied' ? t.qaRevisionCopied : t.qaRevisionCopyFailed}</p>
          )}
        </>
      )}
    </section>
  );
};
