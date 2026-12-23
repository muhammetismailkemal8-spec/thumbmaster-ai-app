import React from 'react';
import type { AnalysisResult } from '../types';

function reason(code?: string) {
  switch (code) {
    case 'preview_limit':
      return 'The Preview attempt limit was reached before the ratings could be prepared.';
    case 'source_gaps':
      return 'Some observations could not be linked reliably. Check the original review below before editing.';
    case 'missing_assessments':
      return 'Some ratings or their supporting evidence are missing.';
    case 'GEMINI_TIMEOUT':
      return 'The second step timed out.';
    case 'GEMINI_RATE_LIMITED':
      return 'The AI provider was at capacity during the second step.';
    case 'connection':
      return 'The connection ended before the organized report arrived.';
    case 'invalid_json':
    case 'invalid_structure':
      return 'The structured analysis could not be verified.';
    default:
      return 'The remaining analysis could not be completed.';
  }
}
export function CreativeDirectorReview({ data }: { data: AnalysisResult }) {
  const text = data.creativeCritique;
  if (data.engineVersion !== 7.1 || typeof text !== 'string' || !text.trim()) return null;
  const links = Array.isArray(data.reviewLinks) ? data.reviewLinks : [];
  const segments = Array.isArray(data.critiqueSegments) ? data.critiqueSegments : [];
  const valid =
    segments.length &&
    segments.every(
      (s, i) =>
        s?.id === 'c' + i &&
        Number.isSafeInteger(s.start) &&
        Number.isSafeInteger(s.end) &&
        s.start >= (segments[i - 1]?.end ?? 0) &&
        s.end > s.start &&
        s.end <= text.length,
    );
  return (
    <section
      aria-labelledby="review-title"
      className="mt-6 rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-title" className="text-xl font-bold text-white">
          Creative Director Review
        </h2>
        <span className="text-xs text-sky-300">AI critique · V7.1</span>
      </div>
      {data.analysisCompletion === 'partial' && (
        <p role="status" className="mt-3 rounded-lg bg-amber-950/50 p-3 text-sm text-amber-200">
          <strong>Partial assessment.</strong> {reason(data.partialReason)} The original review is preserved.
        </p>
      )}
      <div
        data-review-text=""
        className="mt-4 max-w-prose whitespace-pre-wrap text-base leading-7 text-slate-200 [overflow-wrap:anywhere]"
      >
        {valid ? (
          <>
            {segments.map(({ id, start, end }, i) => (
              <React.Fragment key={id}>
                {text.slice(segments[i - 1]?.end ?? 0, start)}
                <span id={'review-' + id} tabIndex={-1} className="scroll-mt-32 target:bg-amber-300/20">
                  {text.slice(start, end)}
                </span>
              </React.Fragment>
            ))}
            {text.slice(segments.at(-1)!.end)}
          </>
        ) : (
          text
        )}
      </div>
      {!!valid && (
        <p className="mt-4 text-xs text-slate-400">
          {new Set(links.map((l) => l?.sourceId)).size} of {segments.length} review segments linked to image
          evidence. Links are AI estimates.
        </p>
      )}
    </section>
  );
}
