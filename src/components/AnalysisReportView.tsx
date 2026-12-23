import {reviewStrengths} from '../utils/review-strengths';
import { CreativeDirectorReview } from './CreativeDirectorReview';
import { groupFindings } from '../utils/qa-grouping';
import { smartPlan } from '../utils/qa-revisions';
import { ConceptRequestError } from '../auth/concept-client';
import { YouTubeHomepagePreview } from './YouTubeHomepagePreview';
import { InteractiveVisualAnalysis } from './InteractiveVisualAnalysis';
import React, { useRef, useState } from 'react';
import { AnalysisResult, QaFinding } from '../types';
import { CheckCircle2, AlertTriangle, Lightbulb, Eye, Flame, Award, Smartphone, Type as TypeIcon, Sparkles, Wand2, Copy, Check, Brain } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { ImageMeasurementDetails } from './ImageMeasurementDetails';
import { ViewerInstinctCard } from './ViewerInstinctCard';
import { ThumbnailRevisionPlanSection } from './ThumbnailRevisionPlanSection';
import { getQaFindingRegions, isEstimatedQaRegion } from '../utils/qa-regions';

const qaStatusOrder = ['critical', 'warning', 'info', 'passed'] as const;
const qaStatusBySeverity = {
  critical: 'critical',
  major: 'warning',
  minor: 'info',
  passed: 'passed',
} as const satisfies Record<QaFinding['severity'], (typeof qaStatusOrder)[number]>;
const qaStatusColor = {
  critical: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  passed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
};

interface ReportProps {
  ownerUserId?: string | null;
  data: AnalysisResult;
  onGenerateConcept?: () => Promise<void>;
}

function AnalysisOverviewBanner({ data, onGenerateConcept, ownerUserId }: ReportProps) {
  const { t } = useLanguage();

  const missingRatings = Object.entries({
    visualImpact: t.visualNames.attention, readability: t.visualNames.readability,
    curiosity: t.curiosityLabel, clarity: t.visualNames.visualFocus,
    titleThumbnailAlignment: t.visualNames.titleMatch,
  }).filter(([key]) => Array.isArray(data.missingScores) && data.missingScores.includes(key))
    .map(([, label]) => label);
  const missingVisual = Array.isArray(data.coverage?.missingVisual)
    ? data.coverage.missingVisual.map(key => t.visualNames[key]).filter(Boolean) : [];
  const heading = useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { heading.current?.focus(); }, [data.id]);
  const feed = useRef<HTMLElement>(null);
  const [conceptLoading, setConceptLoading] = useState(false);
  const [conceptError, setConceptError] = useState('');
  const [selectedFinding, setSelectedFinding] = useState<QaFinding>();
  const [loadedImage, setLoadedImage] = useState<string>();
  const preview = useRef<HTMLDivElement>(null);
  const imageReady = Boolean(data.uploadedImage && data.uploadedImage === loadedImage);
  const activeFinding = data.qaFindings?.find(finding => finding === selectedFinding);
  const activeRegions = imageReady ? getQaFindingRegions(activeFinding) : [];

  const grouped = React.useMemo(() => groupFindings(data.qaFindings,true), [data.qaFindings]);
  const plan = React.useMemo(() => smartPlan(data.qaFindings,t), [data.qaFindings,t]);
  const strength = reviewStrengths(data)[0];
  const design = plan.filter(item => item.finding.checkType !== 'browser_image_measurement');
  const technical = plan.filter(item => item.finding.checkType === 'browser_image_measurement');
  const topIssue = grouped.find(g => g.finding.severity === 'critical')?.finding ?? design[0]?.finding ??
    grouped.find(g => g.finding.severity === 'major' && g.finding.checkType !== 'browser_image_measurement')?.finding;
  const firstEdit = design.find(item => item.finding === topIssue);
  // Surface an existing assessment, never turn a relatively low score into a defect.
  const ratings = {attention:data.visualImpact, readability:data.readability,
    visualFocus:data.clarity, titleMatch:data.titleThumbnailAlignment};
  const observation = !topIssue && data.visualAssessments?.flatMap(row => {
    const score = row.category === 'clutter' || row.category === 'emotionalImpact'
      ? row.score : ratings[row.category];
    if (!Number.isFinite(score) || !row.explanation || !row.evidence || row.partialEvidence ||
        row.intent === 'strength' || !['evaluated','difficult'].includes(row.status)) return [];
    return [{row,score}];
  }).sort((a,b) => a.score - b.score)[0];
  const experiment = !topIssue && data.visualAssessments?.find(row =>
    row.intent === 'experiment' && row.action && row.evidence && row.explanation && !row.partialEvidence);
  const groups = qaStatusOrder.map(status => ({
    status, findings: grouped.filter(({finding}) => qaStatusBySeverity[finding.severity] === status),
  }));
  const showRegion = (finding: QaFinding) => {
    setSelectedFinding(finding);
    preview.current?.focus({preventScroll:true});
    preview.current?.scrollIntoView({ block:'center' });
  };
  const cards = groups.flatMap(({status, findings}) => findings.map(({finding,items}) => {
    const measured = finding.checkType === 'browser_image_measurement';
    const edit = plan.find(e => e.findingId === finding.id);
    const pair = edit?.comparison;
    const selected = activeFinding === finding;
    const located = imageReady && getQaFindingRegions(finding).length > 0;
    const passed = status === 'passed';
    const label = passed ? finding.description : t.issueNames[finding.category] ?? finding.description;
    const impact = measured ? t.technicalImpact : finding.recommendedAction ? t.designImpact : t.issueImpact;
    const card = (
      <li key={finding.id} tabIndex={-1} id={'qa-finding-'+finding.id}
          className={'scroll-mt-28 space-y-2 rounded-xl border bg-slate-950/70 p-4 text-sm break-words ' +
            (selected ? 'border-sky-400' : status === 'critical' ? 'border-rose-500/60' : 'border-slate-800')}>
        <div className="flex flex-wrap gap-2 items-center">
          <span className={'rounded-md border px-2 py-1 text-xs font-bold '+qaStatusColor[status]}>{t.qaStatuses[status]}</span>
          <h3 className="font-semibold text-white">{label}</h3>
        </div>
        {!passed && <>
          <p className="text-slate-300">{pair ? t.valueMismatch(pair.thumbnailValue,pair.titleValue)
            : measured ? items.map(f=>t.qaEvidenceSources[f.evidence[0].source] + ' — ' + f.evidence[0].value).join(' · ')
            : finding.description !== label ? finding.description : impact}</p>
          {!pair && (measured || finding.description !== label) && <p className="text-xs text-slate-400">{impact}</p>}
          {edit && <p className="text-slate-200"><strong className="text-sky-300">{t.recommendedFix}</strong> · {edit.action}</p>}
          {!edit && measured && <p>{t.technicalEdit[finding.category]}</p>}
          {!edit && !measured && <p className="text-slate-400">{t.reviewContent}</p>}
          {located ? <button type="button" aria-pressed={selected} aria-controls="qa-cover-preview"
            className="rounded-lg border border-sky-600 px-3 py-2 text-xs text-sky-200"
            onClick={()=>selected ? setSelectedFinding(undefined) : showRegion(finding)}>
            {selected ? t.hideRegion : t.showRegion}
          </button> : !measured && <p className="text-xs text-slate-400">{t.qaLocationUnverified}</p>}
        </>}
        <details className="text-xs text-slate-300">
          <summary className="cursor-pointer py-1 font-medium text-slate-400">{t.viewEvidence}</summary>
          <p className="py-1">{t.qaCheckTypes[finding.checkType] ?? t.qaReliabilityUnrecorded}
            {!measured && t.qaCheckTypes[finding.checkType] && <> · {t.qaConfidence[finding.confidence]}</>}</p>
          {measured ? items.map(f=><div key={f.id} className="py-2"><ImageMeasurementDetails finding={f}/></div>) :
            <>
              {pair && <p>{finding.description}</p>}
              <ul className="list-disc pl-4">{finding.evidence.map((e,i)=><li key={i}>
                {e.provenance ? t.qaEvidenceSources[e.source] : t.qaEvidenceSourceUnrecorded}
                {e.source === 'thumbnail' && e.provenance === 'ai_inferred' && isEstimatedQaRegion(e.region) ? t.qaEstimatedRegion : ''}{' — '}{e.value}
              </li>)}</ul>
            </>}
        </details>
      </li>
    );
    return {card,passed,measured};
  }));

  return (
    <div className="mx-auto w-full min-w-0">
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 sm:p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-rose-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row items-center justify-between gap-6 relative z-10">
          {/* Main Thumbnail Preview if available */}
          {data.uploadedImage && (
            <div ref={preview} tabIndex={-1} id="qa-cover-preview" className="w-full min-w-0 shrink-0 scroll-mt-28 lg:scroll-mt-20 md:w-72">
              <div className="relative overflow-hidden rounded-xl border border-slate-700 bg-black shadow-lg">
                <img
                  key={data.uploadedImage}
                  src={data.uploadedImage}
                  alt={t.analyzedThumbnail}
                  className="block h-auto w-full"
                  onLoad={() => setLoadedImage(data.uploadedImage)}
                  onError={() => setLoadedImage(undefined)}
                />
                <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                  {activeRegions.map(({ x, y, width, height }, index) => (
                    <span
                      key={index}
                      data-qa-region=""
                      className="absolute bg-amber-300/15 [box-shadow:inset_0_0_0_2px_#fcd34d,inset_0_0_0_3px_#0f172a]"
                      style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` }}
                    />
                  ))}
                </div>
                <div className="sr-only">
                  {t.analyzedThumbnail}
                </div>
              </div>
              <p className="mt-1 break-words text-xs text-slate-300" role="status">
                {activeFinding && (activeRegions.length > 0 ? t.qaEstimatedLocation : t.qaLocationUnverified)}
              </p>
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-3">
            <h1 ref={heading} tabIndex={-1} className="break-words text-xl sm:text-2xl font-bold text-white tracking-tight">
              "{data.videoTitle || 'YouTube Video'}"
            </h1>
            <p className="break-words text-xs sm:text-sm text-slate-300 line-clamp-2">
              {data.videoTopic}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button type="button" className="rounded-xl border border-slate-600 bg-slate-800 px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-sky-400" onClick={() => { feed.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); feed.current?.focus({ preventScroll: true }); }}>
                {t.previewFeedAction}
              </button>
              {onGenerateConcept && <button type="button" aria-disabled={conceptLoading} aria-busy={conceptLoading} className="rounded-xl border border-rose-700 bg-rose-950 px-4 py-3 text-sm font-semibold text-rose-200 aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-rose-400"
                onClick={async () => {
                  if (conceptLoading) return;
                  setConceptLoading(true); setConceptError('');
                  try { await onGenerateConcept(); }
                  catch (error) { setConceptError(error instanceof ConceptRequestError ? t[error.code] : t.conceptRequestFailed); }
                  finally { setConceptLoading(false); }
                }}>{conceptLoading ? t.conceptRequestLoading : t.alternativeConceptAction}</button>}
            </div>
            <p className="text-xs text-slate-400">{t.conceptAccessNote}</p>
            <span role="status" className="sr-only">{conceptLoading ? t.conceptRequestLoading : ''}</span>
            {conceptError && <p role="alert" className="text-sm text-rose-300">{conceptError}</p>}
          </div>
          <div className="w-full shrink-0 rounded-2xl border border-slate-700 bg-slate-950 p-5 text-center md:w-48">
            <p className="text-xs font-semibold uppercase text-slate-400">{t.heuristicAssessment}</p>
            {!Number.isFinite(data.overallCtrScore) ? <>
              <p className="my-2 text-amber-300">{data.engineVersion===7.1?'Overall score unavailable':t.missingScores}</p><p className="text-xs text-slate-300">{data.engineVersion===7.1?'A complete, evidence-linked report is required.':t.scoreInfo}</p>
              {missingRatings.length > 0 && <p className="mt-2 text-xs text-amber-200">{t.missingRatings} · {missingRatings.join(', ')}</p>}
            </> : <>
            {data.analysisCompletion === 'partial' && <p className="my-2 text-xs font-bold text-amber-200">{t.provisional}</p>}
            <p className={data.analysisCompletion === 'partial' ? 'text-xl text-amber-100' : 'mt-2 text-4xl font-black text-white'}>{Number.isFinite(data.overallCtrScore) ? data.overallCtrScore : '—'}<span className="text-sm font-normal text-slate-400">/100</span></p>
            {data.analysisCompletion !== 'partial' && data.ctrGrade && <p className="mt-2 text-sm font-semibold text-emerald-300">{t.gradeLabel}: {data.ctrGrade}</p>}
              {data.isCapped && <p className="text-xs mt-2 text-amber-300">{t.weightedBase} {data.rawScore} → {data.analysisCompletion === 'partial' ? t.provisional : t.finalScore} {data.overallCtrScore}</p>}
            </>}
            {data.coverage && <p className="mt-2 text-xs text-sky-200">{t.scoreCoverage(data.coverage.core,data.coverage.visual)}</p>}
            {data.analysisCompletion === 'partial' && !Number.isFinite(data.overallCtrScore) && <p className="mt-2 text-xs text-amber-300">{t.partialAnalysis}</p>}
            {missingVisual.length > 0 && <p className="mt-2 text-xs text-amber-200">{t.unratedCategories} · {missingVisual.join(', ')}</p>}
            {data.locatedCategories !== undefined && <p className="text-xs text-slate-400">{t.located(data.locatedCategories)}</p>}
            {data.coverage?.core === 5 && <details className="mt-2 text-xs text-slate-300">
              <summary className="cursor-pointer">{t.weights}</summary>{t.weightDetail}
            </details>}
            <p className="mt-3 text-xs text-slate-400">{t.heuristicDisclaimer}</p>
            {Boolean(data.defaultedScores?.length) && <p className="mt-2 text-xs text-amber-300">{t.partialScores}</p>}
          </div>
        </div>
        {data.coverage && (topIssue || strength || observation || experiment || technical.length > 0) && <div className="relative mt-5 space-y-2 border-t border-slate-700 pt-4 text-sm text-slate-200 [overflow-wrap:anywhere]">
          {strength && <p><strong className="text-emerald-300">{t.strengthHeading}</strong> · {strength.evidence} — {strength.explanation}</p>}
          {topIssue && <p><strong className="text-amber-300">{t.needsWork}</strong> · {topIssue.description}</p>}
          {firstEdit && <p><strong className="text-sky-300">{t.changeFirst}</strong> · {firstEdit.action}</p>}
          {observation && <p><strong className="text-sky-300">{t.visualNames[observation.row.category]} · {observation.score}/100</strong> — {observation.row.explanation}</p>}
          {experiment && <p><strong className="text-violet-300">{t.optionalTest}</strong> · {experiment.action}</p>}
          {technical.length > 0 && <p className="text-xs text-slate-300"><strong>{t.exportCheck}</strong> · {technical[0].action}</p>}
        </div>}
      </div>
      <CreativeDirectorReview data={data} />
      <section ref={feed} tabIndex={-1} aria-label={t.previewFeedAction} className="my-8 scroll-mt-24 rounded-2xl focus-visible:outline-2 focus-visible:outline-sky-400">
        {data.uploadedImage && <YouTubeHomepagePreview ownerUserId={ownerUserId} thumbnailUrl={data.uploadedImage} videoTitle={data.videoTitle} channelName="Creator Studio" />}
      </section>
      {data.uploadedImage ? <InteractiveVisualAnalysis key={data.id} data={data} imageUrl={data.uploadedImage} /> : <p className="my-6 rounded-xl border border-slate-700 p-4 text-sm text-slate-300">{t.visualImageUnavailable}</p>}
      <div className="mt-8 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
        <section aria-labelledby="qa-findings-title" className="relative space-y-4">
          <h2 id="qa-findings-title" className="text-lg font-bold text-white">{t.qaFindingsTitle}</h2>
          {data.isCapped && data.capReason && <details className="rounded-xl border border-amber-800/60 p-3 text-sm text-amber-200">
            <summary className="cursor-pointer">{t.scoringRule} · {t.weightedBase} {data.rawScore} → {data.analysisCompletion === 'partial' ? t.provisional : t.finalScore} {data.overallCtrScore}</summary>
            <p className="mt-2">{data.capReason}</p>
            <p>{t.visualNames.titleMatch} {data.titleThumbnailAlignment}/100 · {t.overallLimit} {data.appliedCap}/100</p>
          </details>}
          {data.qaFindingsUnavailable && (
            <p className="text-sm text-amber-300">{t.qaUnavailable}</p>
          )}
          {groups.every(group => group.findings.length === 0) ? (
            !data.qaFindingsUnavailable && (
              <p className="rounded-lg border border-slate-700 bg-slate-950/60 p-4 text-sm text-slate-300">
                {t.qaEmpty}
              </p>
            )
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {groups.map(({ status, findings }) => (
                  <div key={status} className={`flex justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${qaStatusColor[status]}`}>
                    <dt>{status === 'info' && findings.length > 0 && findings.every(g => g.finding.checkType === 'browser_image_measurement')
                      ? t.technicalNotes : t.qaSummary[status]}</dt>
                    <dd className="font-semibold">{findings.length}</dd>
                  </div>
                ))}
              </dl>
              <ul className="space-y-3">{cards.filter(c=>!c.passed).sort((a,b)=>Number(a.measured)-Number(b.measured)).map(c=>c.card)}</ul>
              {cards.some(c=>c.passed) && <details>
                <summary className="cursor-pointer text-sm text-emerald-300">{t.qaSummary.passed} ({cards.filter(c=>c.passed).length})</summary>
                <ul className="mt-2 space-y-2">{cards.filter(c=>c.passed).map(c=>c.card)}</ul>
              </details>}
            </>
          )}
        </section>
      </div>
      <div className="mt-6"><ThumbnailRevisionPlanSection key={data.id} data={data} plan={plan} onRegion={imageReady ? showRegion : undefined} /></div>
    </div>
  );
};

export const AnalysisReportView: React.FC<ReportProps> = ({ data, onGenerateConcept, ownerUserId }) => {
  const { t } = useLanguage();

  const abTest = data.abTestDetails;
  const hypothesis = abTest?.hypothesisAnalysis ??
    (abTest && 'hypothesis' in abTest ? abTest.hypothesis as typeof abTest.hypothesisAnalysis : undefined);

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 text-slate-100">
      <AnalysisOverviewBanner ownerUserId={ownerUserId} data={data} onGenerateConcept={onGenerateConcept} />
      <ViewerInstinctCard data={data} />

      <details className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t.legacyAssessment}</summary>
        <div className="mt-4 space-y-4">
          <p className="text-sm text-slate-300">{t.legacyAssessmentDescription}</p>
          {Number.isFinite(data.overallCtrScore) ? <p className="text-sm text-slate-200">
            {data.analysisCompletion === 'partial' ? t.provisional : t.ctrPotential}: {data.overallCtrScore}/100 {data.ctrGrade && data.analysisCompletion !== 'partial' && ' · '+data.ctrGrade}
          </p> : <p>{t.missingScores}</p>}
          {/* Direct Contradictions & Conflict Detections Card (If direct contradictions detected) */}
          {data.contradictions && data.contradictions.length > 0 && (
            <div className="rounded-2xl border-2 border-rose-500/80 bg-rose-950/90 shadow-2xl p-5 sm:p-6 space-y-4 animate-in fade-in">
              <div className="flex items-start justify-between flex-wrap gap-3 border-b border-rose-800/60 pb-3">
                <div className="flex items-center space-x-3">
                  <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-400">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-rose-100 flex items-center gap-2">
                      <span>Potential Contradictions & Conflicts</span>
                      <span className="text-xs px-2 py-0.5 rounded bg-rose-900 text-rose-300 border border-rose-700 font-mono">
                        {data.contradictions.length} Conflict{data.contradictions.length > 1 ? 's' : ''}
                      </span>
                    </h3>
                    <p className="text-xs text-rose-300">
                      {data.isCapped
                        ? `Scoring rule applied to analysis: Overall score capped at ${data.appliedCap}/100 (Alignment capped at ${data.titleThumbnailAlignment}/100)`
                        : 'Potential mismatch based on the analysis'}
                    </p>
                  </div>
                </div>
                {data.isCapped && (
                  <span className="text-xs px-3 py-1 rounded-full font-bold bg-rose-900/90 text-rose-200 border border-rose-500/60">
                    Hard Cap Enforced: {data.appliedCap}/100
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3">
                {data.contradictions.map((c, idx) => (
                  <div key={idx} className="bg-slate-950/80 p-4 rounded-xl border border-rose-900/60 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-mono">
                        {c.type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 uppercase">
                        Severity: {c.severity || 'Critical'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-medium">
                      {c.description}
                    </p>
                    {(c.titleValue || c.thumbnailValue) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs font-mono">
                        {c.titleValue && (
                          <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800 text-slate-300">
                            <span className="text-rose-400 font-semibold block text-[10px] uppercase">Title Promise:</span>
                            {c.titleValue}
                          </div>
                        )}
                        {c.thumbnailValue && (
                          <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800 text-slate-300">
                            <span className="text-amber-400 font-semibold block text-[10px] uppercase">Thumbnail assessment:</span>
                            {c.thumbnailValue}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Prominent Title–Thumbnail Mismatch / Disconnect Warning (Only when no explicit contradiction card is already shown) */}
          {(!data.contradictions || data.contradictions.length === 0) && (((data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 60) && Boolean(data.alignmentWarning)) && (
            <div className={`rounded-2xl border-2 p-5 sm:p-6 shadow-2xl relative overflow-hidden animate-in fade-in ${
              (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                ? 'bg-rose-950/90 border-rose-500/80 shadow-rose-950/40'
                : 'bg-amber-950/85 border-amber-500/80 shadow-amber-950/40'
            }`}>
              <div className="flex items-start space-x-4">
                <div className={`p-3 rounded-xl border shrink-0 mt-0.5 ${
                  (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-400'
                    : 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                }`}>
                  <AlertTriangle className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
                <div className="space-y-2 flex-1">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h3 className={`text-base sm:text-lg font-bold flex items-center gap-2 ${
                      (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                        ? 'text-rose-100'
                        : 'text-amber-100'
                    }`}>
                      <span>
                        {(data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                          ? 'Direct Title–Thumbnail Disconnect'
                          : 'Noticeable Semantic Alignment Gap'}
                      </span>
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-md border ${
                        (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                          ? 'bg-rose-900/80 text-rose-300 border-rose-700/60'
                          : 'bg-amber-900/80 text-amber-300 border-amber-700/60'
                      }`}>
                        Alignment: {data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 0}/100
                      </span>
                    </div>
                  </div>
                  <p className={`text-xs sm:text-sm leading-relaxed ${
                    (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 100) < 40
                      ? 'text-rose-200'
                      : 'text-amber-200'
                  }`}>
                    {data.alignmentWarning ||
                      data.alignmentDetails?.alignmentExplanation ||
                      'The thumbnail imagery does not clearly connect with the video title. Align the visual hook with the title premise to maintain viewer trust.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {Number.isFinite(data.overallCtrScore) && [
            data.visualImpact ?? data.visualHierarchyScore, data.readability ?? data.readabilityScore,
            data.curiosity ?? data.emotionScore, data.clarity ?? data.focalPointScore,
            data.titleThumbnailAlignment ?? data.titleSynergyScore,
          ].every(Number.isFinite) && !data.defaultedScores?.length && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs text-slate-400 px-1 gap-1">
              <span className="font-semibold text-slate-300">Deterministic Scoring Breakdown (Weighted Sum = Overall Score)</span>
              <span className="font-mono text-[11px] text-slate-400">
                {data.isCapped
                  ? `Weighted: ${data.rawScore}/100 ➔ Capped to ${data.overallCtrScore}/100 (${data.capReason || 'Conflict Cap'})`
                  : 'Formula: 20% Visual + 15% Readability + 20% Curiosity + 15% Clarity + 30% Alignment'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {[
                {
                  label: 'Visual Impact',
                  weight: '20%',
                  score: data.visualImpact ?? data.visualHierarchyScore ?? 0,
                  icon: Award,
                  desc: 'Contrast & punch',
                },
                {
                  label: 'Readability',
                  weight: '15%',
                  score: data.readability ?? data.readabilityScore ?? 0,
                  icon: TypeIcon,
                  desc: 'Text/subject legibility (text-free allowed)',
                },
                {
                  label: 'Curiosity',
                  weight: '20%',
                  score: data.curiosity ?? data.emotionScore ?? 0,
                  icon: Flame,
                  desc: 'Intrigue & hook',
                },
                {
                  label: 'Clarity',
                  weight: '15%',
                  score: data.clarity ?? data.focalPointScore ?? 0,
                  icon: Eye,
                  desc: 'Fast comprehension',
                },
                {
                  label: 'Title Alignment',
                  weight: '30%',
                  score: data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 0,
                  icon: Sparkles,
                  desc: t.visualNames.titleMatch,
                  isWarning: (data.titleThumbnailAlignment ?? data.titleSynergyScore ?? 0) < 40,
                },
              ].map((metric, idx) => (
                <div
                  key={idx}
                  className={`p-4 rounded-xl border space-y-2.5 transition-all ${
                    metric.isWarning
                      ? 'bg-rose-950/50 border-rose-500/60 shadow-lg shadow-rose-950/40'
                      : 'bg-slate-900/80 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className={`font-semibold ${metric.isWarning ? 'text-rose-300' : 'text-slate-300'}`}>
                      {metric.label}
                    </span>
                    <metric.icon className={`w-4 h-4 ${metric.isWarning ? 'text-rose-400' : 'text-slate-500'}`} />
                  </div>

                  <div className="flex items-baseline justify-between">
                    <div className="flex items-baseline space-x-1">
                      <span className={`text-2xl font-bold ${metric.isWarning ? 'text-rose-200' : 'text-white'}`}>
                        {metric.score}
                      </span>
                      <span className="text-[10px] text-slate-500">/100</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                      {metric.weight}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        metric.isWarning || metric.score < 40
                          ? 'bg-rose-500'
                          : metric.score < 60
                          ? 'bg-amber-500'
                          : metric.score >= 80
                          ? 'bg-emerald-500'
                          : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, metric.score))}%` }}
                    />
                  </div>

                  <p className={`text-[10px] truncate ${metric.isWarning ? 'text-rose-400 font-medium' : 'text-slate-500'}`}>
                    {metric.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>)}
        </div>
      </details>

      <details className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t.legacyReportDetails}</summary>
        <div className="mt-4 min-w-0 space-y-8">
          {/* Title & Cover Semantic Harmony Audit Card */}
          <div className="bg-slate-900/95 rounded-2xl border border-indigo-500/30 p-6 space-y-5 shadow-xl relative overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                    <span>Title & Cover Complementary Harmony Audit</span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    Evaluating title and thumbnail as a complementary storytelling pair (representative moments recognized)
                  </p>
                </div>
              </div>

              {/* Verdict Badge */}
              {(() => {
                const alignScore = data.titleThumbnailAlignment ?? data.titleSynergyScore;
                if (!Number.isFinite(alignScore) || data.defaultedScores?.includes('titleThumbnailAlignment'))
                  return <span>{t.reviewStatus.unavailable}</span>;
                return (
                  <span className="text-xs px-3 py-1.5 rounded-full font-bold border bg-slate-800 text-slate-300 border-slate-700">
                    {t.visualNames.titleMatch} · {alignScore}/100
                  </span>
                );
              })()}
            </div>

            {/* 2-Column Comparison: Visual Depiction vs Title Promise */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-rose-400 block">
                  🖼️ Visual Content Detected in Thumbnail
                </span>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {data.alignmentDetails?.detectedVisualElements ||
                    'Key visual subjects, focal elements, text overlays, and background composition identified in the uploaded thumbnail.'}
                </p>
              </div>

              <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-sky-400 block">
                  🎯 Video Title Promise & Core Premise
                </span>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-medium">
                  {data.alignmentDetails?.titleCorePromise ||
                    (data.videoTitle ? `"${data.videoTitle}"` : 'The central subject, value proposition, and topic promised to the audience.')}
                </p>
              </div>
            </div>

            {/* Relationship Classification & Missing Context Notice */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.alignmentDetails?.relationshipType && (
                <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800/80 space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-teal-400 block">
                    🔗 Storytelling Relationship Type
                  </span>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {data.alignmentDetails.relationshipType === 'REPRESENTATIVE_MOMENT'
                      ? 'Representative Moment: Illustrates one emotional or key part of the broader story (missing literal elements like full crowd counts is not a mismatch).'
                      : data.alignmentDetails.relationshipType === 'COMPLEMENTARY_PAIR'
                      ? 'Complementary Pair: Title and thumbnail reinforce each other with intrigue without literal redundancy.'
                      : data.alignmentDetails.relationshipType === 'DIRECT_REINFORCEMENT'
                      ? 'Direct Reinforcement: Visual elements directly mirror the main subject promised.'
                      : data.alignmentDetails.relationshipType === 'DIRECT_CONTRADICTION'
                      ? 'Direct Contradiction: Visuals directly conflict with facts stated in the title.'
                      : 'Unrelated / Abstract: Distant thematic connection.'}
                  </p>
                </div>
              )}

              {data.alignmentDetails?.missingContextNotice && (
                <div className="bg-slate-950/60 p-4 rounded-xl border border-amber-500/20 space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-400 block">
                    ℹ️ Missing Video Context Acknowledged
                  </span>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {data.alignmentDetails.missingContextNotice}
                  </p>
                </div>
              )}
            </div>

            {/* Logical Consistency Breakdown */}
            {data.alignmentDetails?.logicalConsistency && (
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800/80 space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400 block">
                  🧠 Complementary Logic & Cognitive Continuity
                </span>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {data.alignmentDetails.logicalConsistency}
                </p>
              </div>
            )}

            {/* Detailed Assessment */}
            {data.alignmentDetails?.alignmentExplanation && (
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800/80 space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
                  📋 Semantic Alignment Evaluation
                </span>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {data.alignmentDetails.alignmentExplanation}
                </p>
              </div>
            )}

            {/* Actionable Alignment Recommendation */}
            {data.alignmentDetails?.alignmentRecommendation && (
              <div className="bg-indigo-950/40 p-4 rounded-xl border border-indigo-500/30 space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-300 block">
                  💡 Actionable Harmony Fix
                </span>
                <p className="text-xs sm:text-sm text-indigo-100 leading-relaxed">
                  {data.alignmentDetails.alignmentRecommendation}
                </p>
              </div>
            )}

            {/* Structured Entity Extraction & Cross-Reference Layer */}
            {data.structuredExtraction && (
              <div className="bg-slate-950/70 p-4 sm:p-5 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <span>🔍 Structured Entity Cross-Reference</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    Confidence: {data.structuredExtraction.confidenceLevel || t.reviewStatus.unavailable}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {/* Category & Niche Adherence */}
                  <div className={`p-2.5 rounded-lg border space-y-1 ${
                    data.structuredExtraction.categoryAdherence?.isConsistent === false
                      ? 'bg-rose-950/40 border-rose-500/50 text-rose-200'
                      : 'bg-slate-900/80 border-slate-800 text-slate-200'
                  }`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase text-slate-400">Category / Niche Standards</span>
                      {data.structuredExtraction.categoryAdherence?.isConsistent === false ? (
                        <span className="px-1.5 py-0.2 rounded bg-rose-900 text-[9px] font-bold text-rose-300">MISMATCH</span>
                      ) : (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-950 text-[9px] font-bold text-emerald-400">ALIGNED</span>
                      )}
                    </div>
                    <p className="font-semibold text-xs text-white">
                      {data.category || data.structuredExtraction.categoryAdherence?.selectedCategory || 'General'}
                      {data.structuredExtraction.categoryAdherence?.detectedContentNiche && (
                        <span className="text-slate-400 font-normal"> (Detected: {data.structuredExtraction.categoryAdherence.detectedContentNiche})</span>
                      )}
                    </p>
                    {data.structuredExtraction.categoryAdherence?.nicheSpecificCritique && (
                      <p className="text-[11px] text-slate-300 leading-tight pt-0.5">
                        {data.structuredExtraction.categoryAdherence.nicheSpecificCritique}
                      </p>
                    )}
                  </div>

                  {/* Target Audience Persona Fit */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono text-slate-400 uppercase">Target Audience Persona</span>
                      {data.structuredExtraction.targetAudienceFit?.appealScore !== undefined && (
                        <span className="text-[10px] font-mono font-bold text-amber-400">
                          {data.structuredExtraction.targetAudienceFit.appealScore}/100 Fit
                        </span>
                      )}
                    </div>
                    <p className="font-semibold text-xs text-white">
                      {data.targetAudience || data.structuredExtraction.targetAudienceFit?.statedAudience || 'General Audience'}
                    </p>
                    {data.structuredExtraction.targetAudienceFit?.personaSpecificCritique && (
                      <p className="text-[11px] text-slate-300 leading-tight pt-0.5">
                        {data.structuredExtraction.targetAudienceFit.personaSpecificCritique}
                      </p>
                    )}
                  </div>

                  {/* Main Topic */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">Extracted Main Topic</span>
                    <p className="text-slate-200 font-medium">{data.structuredExtraction.mainTopic || data.videoTopic || 'General'}</p>
                  </div>

                  {/* OCR Text */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">OCR Text in Thumbnail</span>
                    <p className="text-slate-200">
                      {data.structuredExtraction.ocrText && (Array.isArray(data.structuredExtraction.ocrText) ? data.structuredExtraction.ocrText.length > 0 : Boolean(data.structuredExtraction.ocrText))
                        ? `"${Array.isArray(data.structuredExtraction.ocrText) ? data.structuredExtraction.ocrText.join('", "') : data.structuredExtraction.ocrText}"`
                        : 'None (Text-free visual)'}
                    </p>
                  </div>

                  {/* Numbers & Quantities */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">Numbers / Quantities</span>
                    <p className="text-slate-200">
                      {data.structuredExtraction.numbersAndQuantities?.hasConflict
                        ? `⚠️ Conflict: Title (${data.structuredExtraction.numbersAndQuantities.titleNumbers?.join(', ') || 'N/A'}) vs Thumbnail (${data.structuredExtraction.numbersAndQuantities.thumbnailNumbers?.join(', ') || 'N/A'})`
                        : data.structuredExtraction.numbersAndQuantities?.titleNumbers?.length
                        ? `Title: ${data.structuredExtraction.numbersAndQuantities.titleNumbers.join(', ')} (Consistent)`
                        : 'No specific quantities compared'}
                    </p>
                  </div>

                  {/* Named People & Verification */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">Named People & Verification</span>
                    <p className="text-slate-200">
                      {data.structuredExtraction.namedPeople?.titlePeople?.length
                        ? `${data.structuredExtraction.namedPeople.titlePeople.join(', ')}: ${data.structuredExtraction.namedPeople.verificationStatus === 'verified' ? 'Verified in image' : data.structuredExtraction.namedPeople.verificationStatus === 'mismatch' ? 'Mismatch detected' : 'Unverified (no facial recognition assumptions)'}`
                        : 'No specific individual promised'}
                    </p>
                  </div>

                  {/* Brands & Models */}
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">Brands & Models</span>
                    <p className="text-slate-200">
                      {data.structuredExtraction.brands?.hasConflict || data.structuredExtraction.productModels?.hasConflict
                        ? '⚠️ Brand/Model Conflict Detected'
                        : data.structuredExtraction.brands?.titleBrands?.length
                        ? `Brands: ${data.structuredExtraction.brands.titleBrands.join(', ')}`
                        : 'No specific brands compared'}
                    </p>
                  </div>

                  {(data.structuredExtraction.emotionalTone || data.structuredExtraction.detectedLanguage?.titleLanguage) && <>
                  <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 space-y-1">
                    <span className="text-[10px] font-mono text-slate-400 uppercase block">Emotional Tone & Language</span>
                    <p className="text-slate-200">
                      {typeof data.structuredExtraction.emotionalTone === 'object' && data.structuredExtraction.emotionalTone?.isOpposite
                        ? '⚠️ Polar Emotional Conflict'
                        : `Tone: ${typeof data.structuredExtraction.emotionalTone === 'object' ? (data.structuredExtraction.emotionalTone?.titleTone || data.structuredExtraction.emotionalTone?.thumbnailTone || 'Neutral') : (data.structuredExtraction.emotionalTone || 'Neutral')} • Lang: ${data.structuredExtraction.detectedLanguage?.titleLanguage || 'English'}`}
                    </p>
                  </div></>}
                </div>
              </div>
            )}
          </div>

          {data.summary && <>
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 space-y-3">
            <h2 className="text-base font-bold text-white flex items-center space-x-2">
              <Lightbulb className="w-5 h-5 text-amber-400" />
              <span>{t.summaryTitle}</span>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
              {data.summary}
            </p>
          </div>

          </>}
          {!data.engineVersion && <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Strengths */}
            <div className="bg-slate-900/90 rounded-2xl border border-emerald-500/20 p-6 space-y-4">
              <h3 className="text-sm font-bold text-emerald-400 flex items-center space-x-2 border-b border-slate-800 pb-3">
                <CheckCircle2 className="w-5 h-5" />
                <span>{t.strengthsTitle}</span>
              </h3>
              <ul className="space-y-3">
                {data.strengths?.map((str, idx) => (
                  <li key={idx} className="flex items-start space-x-2 text-xs sm:text-sm text-slate-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 mt-2" />
                    <span>{str}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Weaknesses / CTR Risks */}
            <div className="bg-slate-900/90 rounded-2xl border border-rose-500/20 p-6 space-y-4">
              <h3 className="text-sm font-bold text-rose-400 flex items-center space-x-2 border-b border-slate-800 pb-3">
                <AlertTriangle className="w-5 h-5" />
                <span>{t.weaknessesTitle}</span>
              </h3>
              <ul className="space-y-3">
                {data.weaknesses?.map((weak, idx) => (
                  <li key={idx} className="flex items-start space-x-2 text-xs sm:text-sm text-slate-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0 mt-2" />
                    <span>{weak}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Detailed Analysis Cards (Color, Text, Face, Mobile) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-slate-950/70 p-5 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-rose-400">{t.cardColor}</h4>
              <p className="text-xs text-slate-300 leading-relaxed">{data.colorPsychologyAnalysis}</p>
            </div>

            <div className="bg-slate-950/70 p-5 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400">{t.cardText}</h4>
              <p className="text-xs text-slate-300 leading-relaxed">{data.textOverlayFeedback}</p>
            </div>

            <div className="bg-slate-950/70 p-5 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">{t.cardFace}</h4>
              <p className="text-xs text-slate-300 leading-relaxed">{data.faceExpressionFeedback}</p>
            </div>

            <div className="bg-slate-950/70 p-5 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center space-x-1.5">
                <Smartphone className="w-3.5 h-3.5" />
                <span>{t.cardMobile}</span>
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">{data.mobileFeedVisibility}</p>
            </div>
          </div>

          {/* Prioritized Design Improvements (Max 3, no invented filler) */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Sparkles className="w-5 h-5 text-rose-500" />
                <span>{t.fixStepsTitle}</span>
              </h3>
              <span className="text-[11px] text-slate-400 font-mono">
                Observation • Action • Tradeoff
              </span>
            </div>

            {data.prioritizedImprovements && data.prioritizedImprovements.length > 0 ? (
              <div className="grid grid-cols-1 gap-3.5">
                {data.prioritizedImprovements.slice(0, 3).map((item, idx) => (
                  <div key={idx} className="bg-slate-950/70 p-4 rounded-xl border border-slate-800/80 space-y-2">
                    <div className="flex items-center space-x-2.5">
                      <span className="w-6 h-6 rounded-full bg-rose-500/20 text-rose-400 font-bold text-xs flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="text-xs font-bold text-slate-200">
                        Action: <span className="text-amber-300 font-semibold">{item.suggestedAction}</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
                      <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">👁️ Observation</span>
                        <p className="text-slate-300 leading-relaxed">{item.observation}</p>
                      </div>
                      <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] uppercase font-bold text-emerald-400 block mb-0.5">💡 Rationale</span>
                        <p className="text-slate-300 leading-relaxed">{item.reason}</p>
                      </div>
                      <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] uppercase font-bold text-amber-400 block mb-0.5">⚖️ Tradeoff / Uncertainty</span>
                        <p className="text-slate-300 leading-relaxed">{item.tradeoffOrUncertainty}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {data.actionableTips?.map((tip, idx) => (
                  <div key={idx} className="flex items-start space-x-3 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800">
                    <span className="w-6 h-6 rounded-full bg-rose-500/20 text-rose-400 font-bold text-xs flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <p className="text-xs sm:text-sm text-slate-200 font-medium leading-relaxed">{tip}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          </>}
          {/* A/B Test Alternative Suggestion (Presented as an Untested Hypothesis) */}
          {data.abTestDetails ? (
            <div className="bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 rounded-2xl border border-amber-500/40 p-6 sm:p-8 space-y-6 shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 right-0 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              {/* Section Title */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4 relative z-10">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 text-xl font-bold">
                    🧪
                  </div>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-white flex items-center space-x-2">
                      <span>{t.abTestTitle}</span>
                    </h2>
                    <p className="text-xs text-slate-400">
                      {t.abTestSub}
                    </p>
                  </div>
                </div>
                <span className="text-xs bg-amber-500/20 text-amber-300 border border-amber-500/40 px-3 py-1 rounded-full font-bold tracking-wide">
                  {t.highCtrPotentialBadge}
                </span>
              </div>

              {/* Hypothesis Diagnostic Card */}
              {hypothesis && (
                <div className="bg-slate-950/90 p-4 sm:p-5 rounded-xl border border-amber-500/30 space-y-3 relative z-10">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <span>🔬 Hypothesis Framework (Single-Variable Test)</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {data.abTestDetails.expectedImpact?.variableTested && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">
                          Variable: {data.abTestDetails.expectedImpact?.variableTested}
                        </span>
                      )}
                      {data.abTestDetails.expectedImpact?.primaryMetricToWatch && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-emerald-300 font-mono">
                          Monitor: {data.abTestDetails.expectedImpact?.primaryMetricToWatch}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
                    <div className="bg-slate-900/90 p-3 rounded-lg border border-slate-800/80 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-sky-400 block">Specific Change</span>
                      <p className="text-slate-200">{hypothesis.specificChange}</p>
                    </div>
                    <div className="bg-slate-900/90 p-3 rounded-lg border border-slate-800/80 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-emerald-400 block">Why It Might Help</span>
                      <p className="text-slate-200">{hypothesis.whyItMightHelp}</p>
                    </div>
                    <div className="bg-slate-900/90 p-3 rounded-lg border border-slate-800/80 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-rose-400 block">What It Might Weaken</span>
                      <p className="text-slate-200">{hypothesis.whatItMightWeaken}</p>
                    </div>
                    <div className="bg-slate-900/90 p-3 rounded-lg border border-slate-800/80 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-amber-400 block">Proposed Comparison</span>
                      <p className="text-slate-200">{hypothesis.testComparison}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Alternative Title */}
              <div className="bg-slate-900/90 p-5 rounded-xl border border-slate-800 space-y-2 relative z-10">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center space-x-2">
                  <span>{t.altTitleLabel}</span>
                </h3>
                <p className="text-base sm:text-lg font-extrabold text-white bg-slate-950/80 p-3.5 rounded-lg border border-slate-800/80 tracking-tight">
                  "{data.abTestDetails.alternativeTitle}"
                </p>
              </div>

              {/* Alternative Thumbnail Concept */}
              <div className="bg-slate-900/90 p-5 rounded-xl border border-slate-800 space-y-4 relative z-10">
                <h3 className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center space-x-2">
                  <span>{t.altConceptLabel}</span>
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.mainObjectLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.mainObject}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.bgLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.background}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.colorPaletteLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.colorPalette}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.lightingLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.lighting}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.textOverlayLabel}</span>
                    <p className="text-amber-300 font-bold uppercase tracking-wide">{data.abTestDetails.thumbnailConcept?.textOverlay}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.cameraAngleLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.cameraAngle}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.focalPointLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.focalPoint}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-400 font-semibold block">{t.targetEmotionLabel}</span>
                    <p className="text-slate-200 font-medium">{data.abTestDetails.thumbnailConcept?.targetEmotion}</p>
                  </div>
                </div>
              </div>

              {/* Neden Bu Hipotez? */}
              <div className="bg-slate-900/90 p-5 rounded-xl border border-slate-800 space-y-3 relative z-10">
                <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center space-x-2">
                  <span>{t.whyStrongerTitle}</span>
                </h3>

                <div className="space-y-3 text-xs sm:text-sm">
                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-300 font-bold text-xs uppercase text-sky-300">{t.attentionReasonLabel}</span>
                    <p className="text-slate-200 leading-relaxed">{data.abTestDetails.whyItsStronger?.attentionReason}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-300 font-bold text-xs uppercase text-sky-300">{t.psychPrinciplesLabel}</span>
                    <p className="text-slate-200 leading-relaxed">{data.abTestDetails.whyItsStronger?.psychologicalPrinciples}</p>
                  </div>

                  <div className="bg-slate-950/70 p-3.5 rounded-lg border border-slate-800/60 space-y-1">
                    <span className="text-slate-300 font-bold text-xs uppercase text-sky-300">{t.firstTwoSecLabel}</span>
                    <p className="text-slate-200 leading-relaxed">{data.abTestDetails.whyItsStronger?.firstTwoSecondsImpact}</p>
                  </div>
                </div>
              </div>

              {/* Beklenen Etki (Heuristic ratings, not guaranteed CTR) */}
              <div className="bg-slate-900/90 p-5 rounded-xl border border-slate-800 space-y-4 relative z-10">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center space-x-2">
                  <span>{t.expectedImpactTitle}</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 text-center space-y-1">
                    <span className="text-[11px] text-slate-400 font-semibold block">{t.ctrImpactPotentialLabel}</span>
                    <div className="text-amber-400 text-base font-bold">
                      {'★'.repeat(Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.ctrPotentialStars || 4)))}
                      <span className="text-slate-600">
                        {'☆'.repeat(5 - Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.ctrPotentialStars || 4)))}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 text-center space-y-1">
                    <span className="text-[11px] text-slate-400 font-semibold block">{t.curiosityLabel}</span>
                    <div className="text-amber-400 text-base font-bold">
                      {'★'.repeat(Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.curiosityStars || 4)))}
                      <span className="text-slate-600">
                        {'☆'.repeat(5 - Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.curiosityStars || 4)))}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 text-center space-y-1">
                    <span className="text-[11px] text-slate-400 font-semibold block">{t.visualAttentionLabel}</span>
                    <div className="text-amber-400 text-base font-bold">
                      {'★'.repeat(Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.visualAttentionStars || 4)))}
                      <span className="text-slate-600">
                        {'☆'.repeat(5 - Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.visualAttentionStars || 4)))}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 text-center space-y-1">
                    <span className="text-[11px] text-slate-400 font-semibold block">{t.emotionalImpactLabel}</span>
                    <div className="text-amber-400 text-base font-bold">
                      {'★'.repeat(Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.emotionalImpactStars || 4)))}
                      <span className="text-slate-600">
                        {'☆'.repeat(5 - Math.min(5, Math.max(1, data.abTestDetails.expectedImpact?.emotionalImpactStars || 4)))}
                      </span>
                    </div>
                  </div>

                  <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 text-center space-y-1 flex flex-col justify-center items-center">
                    <span className="text-[11px] text-slate-400 font-semibold block">{t.abPriorityLabel}</span>
                    <span className="px-3 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/40 rounded-full font-bold text-xs uppercase">
                      {data.abTestDetails.expectedImpact?.abTestPriority || 'Medium'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (data.suggestedABTestTitle || data.suggestedABTestThumbnailConcept) && (
            <div className="bg-gradient-to-r from-slate-900 via-slate-950 to-slate-900 rounded-2xl border border-amber-500/30 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-amber-300 flex items-center space-x-2">
                  <Flame className="w-5 h-5 text-amber-400" />
                  <span>{t.abTestTitle}</span>
                </h3>
                <span className="text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded-full font-semibold">
                  {t.highCtrPotentialBadge}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-400">{t.altTitleLabel}</span>
                  <p className="text-sm font-bold text-white">"{data.suggestedABTestTitle}"</p>
                </div>

                <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-400">{t.altConceptLabel}</span>
                  <p className="text-xs text-slate-300 leading-relaxed">{data.suggestedABTestThumbnailConcept}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
};

