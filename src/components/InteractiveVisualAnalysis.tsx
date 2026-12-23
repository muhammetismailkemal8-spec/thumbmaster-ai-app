import { useLanguage } from '../context/LanguageContext';
import React, { useState } from 'react';
import { AnalysisResult, QaRegion, VisualAssessment } from '../types';
import { getQaFindingRegions, isEstimatedQaRegion, intersectionArea } from '../utils/qa-regions';
import {
  Eye,
  Type as TypeIcon,
  Crosshair,
  Layers,
  Smile,
  Link2,
  AlertOctagon,
  ShieldAlert,
  Smartphone,
  X,
  Info,
  Sparkles,
  SlidersHorizontal,
} from 'lucide-react';

interface InteractiveVisualAnalysisProps {
  data: AnalysisResult;
  imageUrl?: string | null;
}

type CategoryKey = VisualAssessment['category'] | 'contradictions' | 'mobileView' | 'curiosity';

interface CategoryConfig {
  key: CategoryKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  score?: number;
  badge?: string;
  badgeColor?: string;
}

const getScorePillStyle = (score: number | undefined, isActive: boolean) => {
  if (isActive) {
    return 'bg-white text-rose-950 shadow-md ring-2 ring-white/70 font-black';
  }
  if (score === undefined) return 'text-slate-400';
  if (score >= 90) {
    return 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/60 shadow-[0_0_12px_rgba(16,185,129,0.35)] ring-1 ring-emerald-400/40';
  }
  if (score >= 75) {
    return 'bg-sky-500/25 text-sky-300 border border-sky-400/60 shadow-[0_0_12px_rgba(14,165,233,0.35)] ring-1 ring-sky-400/40';
  }
  if (score >= 60) {
    return 'bg-amber-500/25 text-amber-300 border border-amber-400/60 shadow-[0_0_12px_rgba(245,158,11,0.35)] ring-1 ring-amber-400/40';
  }
  return 'bg-rose-500/30 text-rose-200 border border-rose-400/70 shadow-[0_0_12px_rgba(244,63,94,0.4)] ring-1 ring-rose-400/50';
};

const badge: QaRegion = { kind: 'estimated', x: .74, y: .79, width: .24, height: .18 };

export const InteractiveVisualAnalysis: React.FC<InteractiveVisualAnalysisProps> = ({
  data: report,
  imageUrl,
}) => {
  const { t } = useLanguage();
  const [selectedCategory, setSelectedCategory] = useState<CategoryKey | null>('attention');
  const [isMobileSimulated, setIsMobileSimulated] = useState<boolean>(false);

  const data = { ...report };
  for (const key of ['visualImpact', 'readability', 'clarity', 'curiosity', 'titleThumbnailAlignment'] as const) {
    if (report.defaultedScores?.includes(key)) data[key] = undefined;
  }
  const thumbnailSrc = imageUrl || data.uploadedImage;

  const reviews = data.visualAssessments ?? [];
  const assessment = reviews.find(item => item.category === selectedCategory);
  const titleRegions = (data.qaFindings ?? []).filter(f => f.evidence.some(e => e.source === 'title')).flatMap(f => getQaFindingRegions(f)
    .map(region => ({ ...region, evidence: f.description })));
  const all = reviews.flatMap(item => item.regions?.filter(isEstimatedQaRegion) ?? []);
  const mobile = selectedCategory === 'mobileView';
  const ocr = data.structuredExtraction?.ocrText;
  const noText = !ocr?.length && (data.structuredExtraction?.thumbnailTextAmount === 'none' ||
    reviews.some(r => r.category === 'readability' && r.status === 'no_text'));
  const categoryRegions = assessment?.regions?.filter(isEstimatedQaRegion) ?? [];
  const regions = (mobile ? [...all, ...titleRegions] :
    selectedCategory === 'contradictions' ? titleRegions :
    selectedCategory === 'titleMatch' ? [...titleRegions, ...categoryRegions] :
    selectedCategory === 'readability' && noText ? [] : categoryRegions).filter((region, i, list) =>
      list.findIndex(r => r.x === region.x && r.y === region.y && r.width === region.width && r.height === region.height) === i);
  const category = (key: CategoryKey, icon: CategoryConfig['icon'], score?: number): CategoryConfig => {
    const review = reviews.find(item => item.category === key);
    const badge = (key === 'clutter' || key === 'emotionalImpact') && review?.score === undefined
      ? review?.status === 'evaluated' ? t.reviewOnly : t.reviewStatus[review?.status ?? 'unavailable']
      : undefined;
    return { key, icon, label: t.visualNames[key], badge,
      score: score ?? review?.score };
  };
  const categories = [
    category('attention', Eye, data.visualImpact),
    category('readability', TypeIcon, data.readability),
    category('visualFocus', Crosshair, data.clarity),
    category('clutter', Layers),
    category('emotionalImpact', Smile),
    category('curiosity', Sparkles, data.curiosity),
    category('titleMatch', Link2, data.titleThumbnailAlignment),
    ...(data.contradictions?.length ? [category('contradictions', AlertOctagon)] : []),
    category('mobileView', Smartphone),
  ];
  const revisions = data.qaFindings?.filter(f => data.engineVersion===7.1
    ? f.sourceId && f.category===selectedCategory
    : assessment?.action && f.category===assessment.category &&
      f.recommendedAction===assessment.action && f.evidence[0]?.evidenceId===assessment.evidenceIds?.[0])??[];
  const active = categories.find(item => item.key === selectedCategory);
  const status = selectedCategory === 'readability' && noText ? 'no_text' :
    assessment?.status ?? (active?.score === undefined ? 'unavailable' : 'evaluated');
  const labels = assessment?.evidenceIds?.map(id => data.visualEvidence?.find(entry => entry.id === id)?.label).filter(Boolean);
  const showConfidence = assessment?.explanation && assessment && (status === 'evaluated' || status === 'difficult') && assessment.evidence;
  const feedback = {
    curiosity: data.curiosityReason,
    attention: data.perceptionAnalysis?.immediateGlanceImpression || data.perceptionAnalysis?.figureGroundSalience || data.summary,
    readability: data.textOverlayFeedback, visualFocus: data.perceptionAnalysis?.figureGroundSalience,
    clutter: data.perceptionAnalysis?.cognitiveLoadVerdict?.replaceAll('_',' '),
    emotionalImpact: data.coverage ? undefined : data.faceExpressionFeedback, titleMatch: data.alignmentDetails?.alignmentExplanation,
    mobileView: data.mobileFeedVisibility, contradictions: data.capReason,
  };

  const handleCategoryClick = (key: CategoryKey) => {
    setIsMobileSimulated(false);
    setSelectedCategory((prev) => (prev === key ? null : key));
  };

  const handleClear = () => {
    setIsMobileSimulated(false);
    setSelectedCategory(null);
  };

  return (
    <section className="max-w-6xl mx-auto space-y-4 text-slate-100">
      {/* Section Header */}
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 sm:p-6 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-rose-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-semibold text-rose-400 mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI visual estimates</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              {t.visualAnalysisTitle}
            </h2>
            <p className="text-sm text-slate-400 mt-1 max-w-2xl">
              {t.visualAnalysisDescription}
            </p>
          </div>

          {/* Quick Clear Action */}
          <div className="flex items-center space-x-2">
              <button aria-disabled={!selectedCategory}
                type="button"
                onClick={handleClear}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-950 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition-colors shadow-sm"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.clearVisualMarkers}</span>
              </button>
          </div>
        </div>

        {/* Category Selection Filter Pills with Eye-Catching Scores */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center space-x-2">
              <span className="font-bold text-slate-200 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-rose-400" />
                <span>Diagnostic Category Scores</span>
              </span>
              <span className="hidden sm:inline text-slate-500 text-[11px]">• Click to toggle interactive overlay</span>
            </div>
            <div className="flex items-center space-x-3 text-[10px] font-mono">
              <span className="flex items-center gap-1.5 text-emerald-400 font-bold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" /> 90+ A+
              </span>
              <span className="flex items-center gap-1.5 text-sky-400 font-bold">
                <span className="w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]" /> 75+ Strong
              </span>
              <span className="flex items-center gap-1.5 text-amber-400 font-bold">
                <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" /> &lt;75 Review
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
            {categories.map((cat) => {
              const Icon = cat.icon;
              const isActive = selectedCategory === cat.key;
              const isRedAlert = cat.key === 'contradictions';

              return (
                <button
                  key={cat.key}
                  type="button"
                  aria-pressed={selectedCategory === cat.key}
                  onClick={() => handleCategoryClick(cat.key)}
                  className={`group flex flex-wrap items-center justify-center gap-1 sm:gap-2.5 px-1 sm:px-4 py-2.5 rounded-xl text-xs sm:text-[13px] font-bold transition-all duration-200 shadow-sm cursor-pointer select-none ${
                    isActive
                      ? isRedAlert
                        ? 'bg-red-600 text-white shadow-lg shadow-red-600/40 ring-2 ring-red-400 scale-[1.02]'
                        : 'bg-rose-600 text-white shadow-lg shadow-rose-600/40 ring-2 ring-rose-400 scale-[1.02]'
                      : isRedAlert
                      ? 'bg-red-950/60 text-red-200 border-2 border-red-700/80 hover:bg-red-900/50 hover:border-red-600'
                      : 'bg-slate-950/90 text-slate-100 border border-slate-800 hover:border-slate-700 hover:bg-slate-900 hover:shadow-md'
                  }`}
                >
                  <Icon
                    className={`hidden sm:block w-4 h-4 shrink-0 transition-transform group-hover:scale-110 ${
                      isActive ? 'text-white' : 'text-slate-400 group-hover:text-white'
                    }`}
                  />
                  <span className="tracking-tight">{cat.label}</span>

                  {cat.score !== undefined ? (
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg transition-all ${getScorePillStyle(
                        cat.score,
                        isActive
                      )}`}
                    >
                      <span className="text-xs sm:text-sm font-black font-mono tracking-tight leading-none">
                        {cat.score}
                      </span>
                      <span
                        className={`text-[10px] font-bold leading-none ${
                          isActive ? 'text-rose-900' : 'opacity-70'
                        }`}
                      >
                        /100
                      </span>
                    </span>
                  ) : cat.badge ? (
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[10px] break-words max-w-full font-bold transition-all shadow-sm ${
                        isActive
                          ? 'bg-white text-rose-950 ring-2 ring-white/60 font-black'
                          : cat.key === 'contradictions'
                          ? 'bg-red-500/30 text-red-200 border border-red-500/70 shadow-[0_0_10px_rgba(239,68,68,0.3)] ring-1 ring-red-400/40'
                          : cat.badgeColor || 'bg-slate-800 text-slate-200 border border-slate-700'
                      }`}
                    >
                      {cat.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Interactive Stage: Thumbnail Canvas & Side Insights */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Scalable Thumbnail with Overlay System */}
        <div className="lg:col-span-8 bg-slate-900/90 rounded-2xl border border-slate-800 p-4 sm:p-5 shadow-2xl relative overflow-hidden">
          {/* Active Category Status Banner */}
          <div className="flex flex-wrap gap-2 items-center justify-between mb-3 text-xs" role="status">
            <div className="flex items-center space-x-2">
              <span className="text-slate-400">Current Overlay:</span>
              {selectedCategory ? (
                <span className="font-bold text-white capitalize bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                  {categories.find(category => category.key === selectedCategory)?.label}
                </span>
              ) : (
                <span className="text-slate-500 italic">None (Clean Image View)</span>
              )}
            </div>

            {selectedCategory === 'mobileView' && (
              <button
                type="button"
                aria-pressed={isMobileSimulated}
                onClick={() => setIsMobileSimulated((prev) => !prev)}
                className="text-[11px] text-rose-400 hover:text-rose-300 font-medium underline"
              >
                {isMobileSimulated ? t.mobileReset : t.mobileSmall}
              </button>
            )}
          </div>

          {/* Scalable 16:9 Thumbnail Sandbox */}
          <div className="flex justify-center items-center">
            <div
              className={`relative overflow-hidden bg-black shadow-inner transition-all duration-300 ${
                isMobileSimulated && selectedCategory === 'mobileView'
                  ? 'w-[200px] border-2 border-slate-700 shadow-2xl'
                  : 'w-full'
              }`}
            >
              {/* Underlying Clean Image */}
              <img
                src={thumbnailSrc}
                alt="Interactive analyzed thumbnail"
                className="block w-full h-auto select-none"
              />

              {regions.map((r, i) => (
                <span key={i} data-visual-region={i} aria-hidden="true"
                  className="absolute overflow-hidden pointer-events-none ring-2 ring-inset ring-amber-300 bg-amber-300/10"
                  style={{left: r.x*100+'%', top: r.y*100+'%', width: r.width*100+'%', height: r.height*100+'%'}}>
                  <span className="absolute top-0 left-0 bg-amber-300 text-black text-xs font-bold px-1">{i+1}</span>
                </span>
              ))}
              {mobile && <span className="absolute flex items-center justify-center rounded bg-black/90 text-white text-xs"
                aria-label={t.guide} style={{left:badge.x*100+'%',top:badge.y*100+'%',width:badge.width*100+'%',height:badge.height*100+'%'}}>12:48</span>}
            </div>
          </div>
        </div>
        <div className="lg:col-span-4 min-w-0">
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 space-y-3 text-sm text-slate-300 break-words" aria-live="polite">
            {active && selectedCategory && <>
              <h3 className="text-white font-semibold">{active.label} {active.score !== undefined && <span className="float-right">{active.score}/100</span>}</h3>
              {!mobile && selectedCategory !== 'contradictions' && <p className="text-xs text-sky-300">{active.score !== undefined && !showConfidence && status !== 'no_text' && !(selectedCategory === 'curiosity' && data.curiosityReason) ? t.scoreOnly : t.reviewStatus[status]}{showConfidence && <> · {t.modelConfidence} · {assessment.confidence}</>}</p>}
              {status === 'no_text' && active.score !== undefined && <p>{t.subjectLegibility}</p>}
              {assessment?.partialEvidence && <p>{t.partialEvidence}</p>}
              {!assessment?.partialEvidence && status === 'insufficient' && active.score !== undefined && <p>{t.overlayEvidenceMissing}</p>}
              {selectedCategory === 'clutter' && <p>{t.clutterMeaning}</p>}
              <p>{mobile && feedback.mobileView && <strong>{t.aiMobile} · </strong>}{assessment?.explanation || (!assessment && feedback[selectedCategory])}</p>
              {selectedCategory === 'curiosity' && data.curiosityReason && <p>{t.qaEvidence} · {data.visualEvidence?.find(e=>e.id===data.curiosityEvidenceId)?.label}</p>}
              {assessment?.evidence && <p>{t.qaEvidence} · {labels?.length ? labels.join(' · ') : assessment.evidence}</p>}
              {revisions.map((revision,i)=><a key={revision.id} className="block text-sky-300 underline" href={`#qa-finding-${encodeURIComponent(revision.id)}`}>
                {t.recommendedFix} {revisions.length>1?i+1:null} · {t.qaRevisionViewFinding}
              </a>)}
              {selectedCategory === 'readability' && Array.isArray(ocr) && !!ocr.length && <p>{t.qaEvidenceSources.thumbnail} · {ocr.join(' · ')}</p>}
              {selectedCategory === 'visualFocus' && data.perceptionAnalysis?.visualScanpath?.map((step,i) => <p key={i}>{step}</p>)}
              {regions.length ? <ol className="list-decimal pl-5 text-amber-200">
                {regions.map((r,i) => <li key={i}>{r.evidence} · {t.qaEstimatedLocation} · {t.areaEstimate(r.width * r.height * 100)}</li>)}
              </ol> : <p className="text-xs text-slate-400">{t.noRegion}</p>}
              {mobile && <p>{t.guide}{!!regions.length && <> · {t.overlaps} {regions.filter(r => intersectionArea(r,badge)>0).length}</>}</p>}
            </>}
            {selectedCategory === 'contradictions' && (
              <div className="space-y-3">
                <div className="flex items-center space-x-2 text-red-400">
                  <ShieldAlert className="w-5 h-5 shrink-0" />
                  <h3 className="font-bold text-white text-sm">Contradiction Analysis</h3>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Direct conflicts between title promises and thumbnail evidence damage viewer trust and trigger hard scoring caps.
                </p>
                {data.contradictions?.map((c, i) => (
                  <div
                    key={i}
                    className="bg-red-950/40 p-3 rounded-xl border border-red-800/60 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between text-red-300 font-bold uppercase text-[10px]">
                      <span>{c.type.replace(/_/g, ' ')}</span>
                      <span>{c.severity}</span>
                    </div>
                    <p className="text-slate-200 text-xs">{c.description}</p>
                  </div>
                ))}
              </div>
            )}

            {!selectedCategory && (
              <div className="text-center py-6 space-y-2 text-slate-400">
                <Info className="w-6 h-6 mx-auto text-slate-500" />
                <p className="text-xs">Click any category pill above to view diagnostic visual markers.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
