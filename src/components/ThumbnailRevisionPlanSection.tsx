import React, { useState } from 'react';
import {
  Layers,
  Plus,
  Minus,
  RefreshCw,
  CheckSquare,
  Square,
  Copy,
  Check,
  AlertTriangle,
  Type as TypeIcon,
  Clock,
  Sparkles,
  ArrowRight,
  ShieldAlert,
  Info,
  SlidersHorizontal,
} from 'lucide-react';
import { AnalysisResult, ActionableDirective } from '../types';

interface ThumbnailRevisionPlanSectionProps {
  data: AnalysisResult;
  uploadedImage?: string | null;
}

export const ThumbnailRevisionPlanSection: React.FC<ThumbnailRevisionPlanSectionProps> = ({
  data,
  uploadedImage,
}) => {
  const [activeFilter, setActiveFilter] = useState<'all' | 'add' | 'remove' | 'adjust'>('all');
  const [completedItems, setCompletedItems] = useState<Record<string, boolean>>({});
  const [copiedChecklist, setCopiedChecklist] = useState<boolean>(false);

  // Extract OCR and text status
  const ocrList = Array.isArray(data.structuredExtraction?.ocrText)
    ? data.structuredExtraction.ocrText.filter((t) => t && t.trim().length > 0)
    : [];
  const hasOcrText = ocrList.length > 0;

  // Build robust fallback directives if API returned partial lists
  const titleWords = (data.videoTitle || 'NEW VIDEO')
    .split(/\s+/)
    .slice(0, 3)
    .join(' ')
    .toUpperCase();

  const rawAddDirectives: ActionableDirective[] =
    data.revisionPlan?.addDirectives && data.revisionPlan.addDirectives.length > 0
      ? data.revisionPlan.addDirectives
      : [
          ...(!hasOcrText
            ? [
                {
                  actionType: 'ADD' as const,
                  targetElement: 'High-Impact Text Hook',
                  instruction: `Add a bold, 2-3 word high-contrast text hook (e.g. "${titleWords || 'WATCH THIS'}"). Use thick sans-serif typography with a dark outline or drop shadow.`,
                  suggestedText: titleWords || 'WATCH THIS',
                  placement: 'Top-Left or Upper-Center',
                  impactReason:
                    'Establishes instant video context in under 0.5s on mobile feeds without requiring viewers to read the full title.',
                },
              ]
            : []),
          {
            actionType: 'ADD' as const,
            targetElement: 'Rim Light & Silhouette Separation',
            instruction:
              'Add a high-luminance rim light or glowing contour stroke around the primary subject outline.',
            suggestedText: '',
            placement: 'Behind Main Subject Outline',
            impactReason:
              'Prevents the subject from blending into dark or complex backgrounds on 150px mobile screens.',
          },
        ];

  const rawRemoveDirectives: ActionableDirective[] =
    data.revisionPlan?.removeDirectives && data.revisionPlan.removeDirectives.length > 0
      ? data.revisionPlan.removeDirectives
      : [
          {
            actionType: 'REMOVE' as const,
            targetElement: 'YouTube Timestamp Dead Zone (Bottom-Right)',
            instruction:
              'Clear all faces, text, and critical storytelling details from the bottom-right 20% area of the canvas.',
            placement: 'Bottom-Right Corner (20% x 20%)',
            impactReason:
              'The YouTube duration badge (e.g. "14:28") will completely obscure anything placed in this corner.',
          },
          {
            actionType: 'REMOVE' as const,
            targetElement: 'Background Noise & Competing Clutter',
            instruction:
              'Remove or blur background objects that compete with the main subject for visual attention.',
            placement: 'Background Layer',
            impactReason:
              'Reduces cognitive load so the viewer locks onto the primary focal point instantly.',
          },
        ];

  const rawAdjustDirectives: ActionableDirective[] =
    data.revisionPlan?.adjustDirectives && data.revisionPlan.adjustDirectives.length > 0
      ? data.revisionPlan.adjustDirectives
      : [
          {
            actionType: 'ADJUST' as const,
            targetElement: 'Subject Scale & Focal Dominance',
            instruction:
              'Enlarge the main subject or face so it occupies 40-50% of the total canvas height.',
            placement: 'Canvas Center / Rule of Thirds',
            impactReason:
              'Ensures facial expression and central subject are instantly recognizable at small mobile preview size.',
          },
          {
            actionType: 'ADJUST' as const,
            targetElement: 'Facial Expression & Emotional Intensity',
            instruction:
              'Heighten the emotional reaction (surprise, shock, curiosity) and orient gaze toward the hook.',
            placement: 'Subject Face',
            impactReason:
              'Human eyes naturally follow gaze directions and respond strongly to high-arousal emotional cues.',
          },
        ];

  const allDirectives = [
    ...rawAddDirectives.map((d, i) => ({ ...d, id: `add-${i}`, type: 'add' as const })),
    ...rawRemoveDirectives.map((d, i) => ({ ...d, id: `remove-${i}`, type: 'remove' as const })),
    ...rawAdjustDirectives.map((d, i) => ({ ...d, id: `adjust-${i}`, type: 'adjust' as const })),
  ];

  const filteredDirectives = allDirectives.filter((item) => {
    if (activeFilter === 'all') return true;
    return item.type === activeFilter;
  });

  const totalCount = allDirectives.length;
  const completedCount = Object.values(completedItems).filter(Boolean).length;
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const toggleItemDone = (id: string) => {
    setCompletedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyChecklist = () => {
    const lines: string[] = [
      `📋 YOUTUBE THUMBNAIL REVISION CHECKLIST: "${data.videoTitle || 'Video'}"`,
      '--------------------------------------------------',
      '➕ [ADD DIRECTIVES]:',
      ...rawAddDirectives.map(
        (d, i) =>
          `  [ ] ${i + 1}. ${d.targetElement}: ${d.instruction} (Placement: ${d.placement})${
            d.suggestedText ? ` [Suggested Hook: "${d.suggestedText}"]` : ''
          }`
      ),
      '',
      '➖ [REMOVE DIRECTIVES]:',
      ...rawRemoveDirectives.map(
        (d, i) =>
          `  [ ] ${i + 1}. ${d.targetElement}: ${d.instruction} (Placement: ${d.placement})`
      ),
      '',
      '🔄 [ADJUST / ENHANCE DIRECTIVES]:',
      ...rawAdjustDirectives.map(
        (d, i) =>
          `  [ ] ${i + 1}. ${d.targetElement}: ${d.instruction} (Placement: ${d.placement})`
      ),
      '--------------------------------------------------',
      'Workflow Tools: Canva / Photoshop / Figma',
    ];

    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedChecklist(true);
    setTimeout(() => setCopiedChecklist(false), 2000);
  };

  const previewImage = uploadedImage || data.uploadedImage;

  return (
    <div className="bg-slate-900/95 rounded-2xl border border-rose-500/30 p-6 sm:p-8 space-y-8 shadow-2xl relative overflow-hidden">
      {/* Decorative Glow */}
      <div className="absolute top-0 right-0 w-96 h-96 bg-rose-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5 relative z-10">
        <div className="flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-rose-500/20 to-amber-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400">
            <SlidersHorizontal className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                Thumbnail Action Directives • Revision Checklist
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-500/20 text-rose-300 border border-rose-500/40 uppercase">
                Canva & Photoshop
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Deeply inspected from your original cover: direct <span className="text-emerald-400 font-semibold">ADD</span>, <span className="text-rose-400 font-semibold">REMOVE</span>, and <span className="text-amber-400 font-semibold">ADJUST</span> design directives.
            </p>
          </div>
        </div>

        {/* Copy Checklist Button */}
        <button
          onClick={handleCopyChecklist}
          className="px-4 py-2 bg-gradient-to-r from-slate-800 to-slate-900 hover:from-slate-700 hover:to-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center space-x-2 transition-all cursor-pointer shadow-md"
        >
          {copiedChecklist ? (
            <>
              <Check className="w-4 h-4 text-emerald-400" />
              <span className="text-emerald-400">Checklist Copied!</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-amber-400" />
              <span>Copy Revision Checklist</span>
            </>
          )}
        </button>
      </div>

      {/* Executive Summary Callout */}
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 p-4 sm:p-5 rounded-xl border border-slate-800 space-y-2 relative z-10 shadow-inner">
        <div className="flex items-center space-x-2 text-xs font-bold uppercase tracking-wider text-amber-400">
          <Sparkles className="w-4 h-4" />
          <span>Designer Directive & Executive Summary</span>
        </div>
        <p className="text-sm text-slate-200 leading-relaxed font-medium">
          {data.revisionPlan?.executiveSummary ||
            'Add a 2-3 word high-impact text hook, clear the bottom-right timestamp zone, and boost main subject contrast by 35%.'}
        </p>

        {/* Progress Bar */}
        <div className="pt-2">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5 font-mono">
            <span>Completed Revisions: {completedCount} / {totalCount} Done</span>
            <span className="text-amber-400 font-bold">{progressPercent}%</span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
            <div
              className="bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-400 h-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Deep Cover Inspection Diagnostics (Cover Visual + Dead Zone + OCR Status) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 relative z-10">
        {/* Cover Preview with Live YouTube Timestamp Simulation */}
        <div className="lg:col-span-5 bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <span>🖼️ Original Cover & Timestamp Simulation</span>
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-800 font-mono">
              16:9 YouTube Feed
            </span>
          </div>

          <div className="relative aspect-video rounded-lg overflow-hidden border border-slate-700 bg-black shadow-lg group">
            {previewImage ? (
              <img
                src={previewImage}
                alt="Analyzed Cover"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                No thumbnail image uploaded
              </div>
            )}

            {/* Simulated Real YouTube Timestamp Badge in Bottom-Right */}
            <div className="absolute bottom-2 right-2 bg-black/90 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded font-mono border border-white/20 shadow-lg flex items-center gap-1 z-20">
              <Clock className="w-3 h-3 text-amber-400" />
              <span>14:28</span>
            </div>

            {/* Dead Zone Red Warning Overlay Box */}
            <div className="absolute bottom-0 right-0 w-28 h-12 border-2 border-dashed border-rose-500/90 bg-rose-500/25 pointer-events-none rounded-tl-lg flex items-center justify-center z-10">
              <span className="text-[9px] font-black text-rose-200 uppercase tracking-tighter text-center px-1 drop-shadow-md">
                ⚠️ DEAD ZONE (OBSCURED)
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            <strong className="text-rose-300">Bottom-Right Dead Zone Alert:</strong> YouTube video duration badges (e.g. 14:28) will completely cover this corner. Keep all essential faces, text, and key storytelling details away from this area.
          </p>
        </div>

        {/* OCR & Composition Analysis Report Card */}
        <div className="lg:col-span-7 bg-slate-950 p-4 sm:p-5 rounded-xl border border-slate-800 space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block border-b border-slate-800 pb-2">
              🔍 Pixel & OCR Inspection Findings
            </span>

            {/* OCR Text Status */}
            <div
              className={`p-3 rounded-lg border space-y-1.5 ${
                !hasOcrText
                  ? 'bg-amber-950/40 border-amber-500/50 text-amber-200'
                  : 'bg-slate-900 border-slate-800 text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <TypeIcon className="w-4 h-4 text-amber-400" />
                  <span>Cover Text (OCR) Status:</span>
                </span>
                {!hasOcrText ? (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold uppercase">
                    No Text Detected
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800 font-bold uppercase">
                    Text Detected ({ocrList.length} Phrase{ocrList.length > 1 ? 's' : ''})
                  </span>
                )}
              </div>

              {!hasOcrText ? (
                <p className="text-xs text-amber-300/90 leading-relaxed">
                  No text overlay detected in this thumbnail. Adding a <strong>2-4 word high-contrast text hook</strong> is recommended to help mobile scrollers grasp the premise in under 0.5 seconds.
                </p>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs text-slate-300 font-mono">
                    Detected text: <span className="text-white font-bold">"{ocrList.join('", "')}"</span>
                  </p>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    {data.textOverlayFeedback || 'Text must remain crisp and readable at mobile preview sizes and cleanly separated from background elements.'}
                  </p>
                </div>
              )}
            </div>

            {/* Mobile Viewport Scalability Note */}
            <div className="bg-slate-900/80 p-3 rounded-lg border border-slate-800 space-y-1 text-xs">
              <span className="text-[10px] font-mono uppercase text-slate-400 block">
                📱 150px Mobile Viewport Visibility Analysis
              </span>
              <p className="text-slate-300 leading-relaxed">
                {data.mobileFeedVisibility ||
                  'Main subject silhouette separation and high luminance contrast against background layers drive click-through rate in mobile feeds.'}
              </p>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
            <span>Execute the following revisions step by step:</span>
            <span className="text-rose-400 font-semibold">{totalCount} Action Directives</span>
          </div>
        </div>
      </div>

      {/* Filter Tabs (All • Add • Remove • Adjust) */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-1 border-b border-slate-800 relative z-10">
        <button
          onClick={() => setActiveFilter('all')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
            activeFilter === 'all'
              ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          All Directives ({totalCount})
        </button>

        <button
          onClick={() => setActiveFilter('add')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center space-x-1.5 ${
            activeFilter === 'add'
              ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/50 shadow-sm'
              : 'text-slate-400 hover:text-emerald-400'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>ADD ({rawAddDirectives.length})</span>
        </button>

        <button
          onClick={() => setActiveFilter('remove')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center space-x-1.5 ${
            activeFilter === 'remove'
              ? 'bg-rose-950 text-rose-300 border border-rose-500/50 shadow-sm'
              : 'text-slate-400 hover:text-rose-400'
          }`}
        >
          <Minus className="w-3.5 h-3.5" />
          <span>REMOVE ({rawRemoveDirectives.length})</span>
        </button>

        <button
          onClick={() => setActiveFilter('adjust')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center space-x-1.5 ${
            activeFilter === 'adjust'
              ? 'bg-amber-950 text-amber-300 border border-amber-500/50 shadow-sm'
              : 'text-slate-400 hover:text-amber-400'
          }`}
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>ADJUST ({rawAdjustDirectives.length})</span>
        </button>
      </div>

      {/* Action Cards List */}
      <div className="grid grid-cols-1 gap-4 relative z-10">
        {filteredDirectives.map((directive) => {
          const isDone = Boolean(completedItems[directive.id]);

          const themeConfig =
            directive.type === 'add'
              ? {
                  badgeBg: 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40',
                  icon: Plus,
                  border: isDone ? 'border-slate-800 opacity-60' : 'border-emerald-500/30 hover:border-emerald-500/60',
                  accentColor: 'text-emerald-400',
                  actionLabel: 'ADD',
                }
              : directive.type === 'remove'
              ? {
                  badgeBg: 'bg-rose-950/80 text-rose-300 border-rose-500/40',
                  icon: Minus,
                  border: isDone ? 'border-slate-800 opacity-60' : 'border-rose-500/30 hover:border-rose-500/60',
                  accentColor: 'text-rose-400',
                  actionLabel: 'REMOVE',
                }
              : {
                  badgeBg: 'bg-amber-950/80 text-amber-300 border-amber-500/40',
                  icon: RefreshCw,
                  border: isDone ? 'border-slate-800 opacity-60' : 'border-amber-500/30 hover:border-amber-500/60',
                  accentColor: 'text-amber-400',
                  actionLabel: 'ADJUST',
                };

          const IconComponent = themeConfig.icon;

          return (
            <div
              key={directive.id}
              className={`p-4 sm:p-5 rounded-xl border bg-slate-950/80 transition-all space-y-3 ${themeConfig.border}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start space-x-3">
                  {/* Done Toggle Checkbox */}
                  <button
                    type="button"
                    onClick={() => toggleItemDone(directive.id)}
                    className="mt-0.5 text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
                    title={isDone ? 'Mark as incomplete' : 'Mark as completed'}
                  >
                    {isDone ? (
                      <CheckSquare className="w-5 h-5 text-emerald-400" />
                    ) : (
                      <Square className="w-5 h-5 text-slate-600 hover:text-slate-400" />
                    )}
                  </button>

                  <div className="space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${themeConfig.badgeBg}`}>
                        <IconComponent className="w-3 h-3 inline mr-1" />
                        {themeConfig.actionLabel}
                      </span>
                      <h3 className={`text-sm sm:text-base font-bold text-white ${isDone ? 'line-through text-slate-500' : ''}`}>
                        {directive.targetElement}
                      </h3>
                      {directive.placement && (
                        <span className="text-[10px] font-mono text-slate-400 px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                          Placement: {directive.placement}
                        </span>
                      )}
                    </div>

                    <p className={`text-xs sm:text-sm text-slate-200 leading-relaxed ${isDone ? 'text-slate-500 line-through' : ''}`}>
                      {directive.instruction}
                    </p>
                  </div>
                </div>

                {isDone && (
                  <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/90 px-2 py-0.5 rounded border border-emerald-800 shrink-0">
                    Completed ✓
                  </span>
                )}
              </div>

              {/* Suggested Text Badge if present */}
              {directive.suggestedText && (
                <div className="bg-slate-900/90 p-2.5 rounded-lg border border-amber-500/30 flex items-center justify-between flex-wrap gap-2 text-xs">
                  <span className="text-amber-400 font-semibold flex items-center gap-1.5">
                    <TypeIcon className="w-3.5 h-3.5" />
                    <span>Suggested Text Hook:</span>
                  </span>
                  <span className="font-extrabold text-white bg-slate-950 px-3 py-1 rounded border border-amber-500/40 text-xs sm:text-sm font-sans tracking-wide">
                    "{directive.suggestedText}"
                  </span>
                </div>
              )}

              {/* Impact Reason Footer */}
              <div className="bg-slate-900/50 p-2.5 rounded-lg border border-slate-800/60 text-xs text-slate-300 flex items-start space-x-2">
                <span className={`font-bold shrink-0 ${themeConfig.accentColor}`}>💡 Why This Matters (Impact):</span>
                <span className="leading-relaxed">{directive.impactReason}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Practical Canva / Photoshop Tips Box */}
      <div className="bg-slate-950/70 p-4 rounded-xl border border-slate-800 text-xs text-slate-400 space-y-1.5 relative z-10">
        <span className="font-bold text-slate-300 block uppercase tracking-wider">
          🛠️ Photoshop / Canva Quick Execution Workflow:
        </span>
        <p className="leading-relaxed">
          1. Open your thumbnail in Canva or Photoshop. • 2. Check the bottom-right corner to ensure no critical faces or text will be covered by YouTube's timestamp badge. • 3. Work through the <strong>ADD</strong>, <strong>REMOVE</strong>, and <strong>ADJUST</strong> directives above and check them off as you complete each layer.
        </p>
      </div>
    </div>
  );
};
