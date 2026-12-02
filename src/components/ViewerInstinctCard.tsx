import React from 'react';
import { Eye } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AnalysisResult } from '../types';
import { normalizeViewerInstinct } from '../utils/viewer-instinct';

export function ViewerInstinctCard({ data }: { data: AnalysisResult }) {
  const { t } = useLanguage();
  const observations = normalizeViewerInstinct(data.viewerInstinct, data.structuredExtraction, data.qaFindings);
  const suggested = observations.find(item => item.suggestion);

  return (
    <section aria-labelledby="viewer-instinct-title" className="min-w-0 space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <h2 id="viewer-instinct-title" className="flex items-center gap-2 text-base font-bold text-white">
        <Eye className="h-5 w-5 text-purple-300" />
        {t.viewerInstinctTitle}
      </h2>
      {observations.length === 0 ? (
        <p className="text-sm text-slate-300">{t.viewerInstinctEmpty}</p>
      ) : (
        <>
          <ul className="space-y-2">
            {observations.map(({ kind, source, evidence }) => (
              <li key={evidence} className="break-words text-sm text-slate-300">
                <span className="font-semibold text-slate-100">{t.viewerInstinctKinds[kind]}</span>
                {' · '}{t.viewerInstinctSources[source]}{' — '}{evidence}
              </li>
            ))}
          </ul>
          <p className="break-words text-sm text-slate-300">
            {suggested
              ? (suggested.source === 'thumbnail_text'
                ? t.viewerInstinctEnlargeText(suggested.evidence)
                : t.viewerInstinctCrop(suggested.evidence))
              : t.viewerInstinctNoChange}
          </p>
        </>
      )}
    </section>
  );
}
