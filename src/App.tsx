import React, { useState, useEffect, useRef } from 'react';
import { Header, type AppView } from './components/Header';
import { ThumbnailForm } from './components/ThumbnailForm';
import { YouTubeHomepagePreview } from './components/YouTubeHomepagePreview';
import { InteractiveVisualAnalysis } from './components/InteractiveVisualAnalysis';
import { AnalysisReportView } from './components/AnalysisReportView';
import { ConceptGuideView } from './components/ConceptGuideView';
import { IdeaStrategyView } from './components/IdeaStrategyView';
import { HistoryView } from './components/HistoryView';
import { VideoInput, AnalysisResult, ConceptResult, SavedAudit } from './types';
import { AlertCircle } from 'lucide-react';
import { clearSavedThumbnailHistory, removeRevisionProgress } from './utils/qa-revisions';
import { useLanguage } from './context/LanguageContext';

export default function App() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<AppView>('app');
  const historyGeneration = useRef(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [currentAnalysis, setCurrentAnalysis] = useState<AnalysisResult | null>(null);
  const [currentConcept, setCurrentConcept] = useState<ConceptResult | null>(null);

  const [savedAudits, setSavedAudits] = useState<SavedAudit[]>(() => {
    try {
      const stored = localStorage.getItem('thumbmaster_audits');
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed.filter(audit =>
        audit && typeof audit.id === 'string' && typeof audit.videoTitle === 'string' &&
        ((audit.analysis && typeof audit.analysis === 'object' && !Array.isArray(audit.analysis)) ||
         (audit.concept && typeof audit.concept === 'object' && !Array.isArray(audit.concept))),
      ) : [];
    } catch {
      return [];
    }
  });

  const lastSavedAudits = useRef(savedAudits);
  useEffect(() => {
    if (lastSavedAudits.current === savedAudits) return;
    lastSavedAudits.current = savedAudits;
    const saveToLocalStorage = (audits: SavedAudit[]) => {
      try {
        localStorage.setItem('thumbmaster_audits', JSON.stringify(audits));
      } catch (e) {
        // Quota exceeded (likely due to large base64 image strings). Sanitize images and try again.
        try {
          const sanitized = audits.map((audit) => {
            const clean = { ...audit };
            if (clean.thumbnailUrl && clean.thumbnailUrl.startsWith('data:image/') && clean.thumbnailUrl.length > 30000) {
              clean.thumbnailUrl = undefined;
            }
            if (clean.analysis && clean.analysis.uploadedImage && clean.analysis.uploadedImage.startsWith('data:image/') && clean.analysis.uploadedImage.length > 30000) {
              clean.analysis = { ...clean.analysis, uploadedImage: undefined };
            }
            if (clean.concept && clean.concept.generatedImageUrl && clean.concept.generatedImageUrl.startsWith('data:image/') && clean.concept.generatedImageUrl.length > 30000) {
              clean.concept = { ...clean.concept, generatedImageUrl: undefined };
            }
            return clean;
          });
          localStorage.setItem('thumbmaster_audits', JSON.stringify(sanitized));
        } catch {
          // If still failing, keep only the 5 most recent sanitized audits
          try {
            const minimal = audits.slice(0, 5).map((a) => ({
              ...a,
              thumbnailUrl: undefined,
              analysis: a.analysis ? { ...a.analysis, uploadedImage: undefined } : undefined,
              concept: a.concept ? { ...a.concept, generatedImageUrl: undefined } : undefined,
            }));
            localStorage.setItem('thumbmaster_audits', JSON.stringify(minimal));
          } catch {
            // Ignore if localStorage is completely disabled or full
          }
        }
      }
    };

    saveToLocalStorage(savedAudits.slice(0, 20));
  }, [savedAudits]);

  const postApiJson = async (url: string, payload: any) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    let resData: any = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        resData = await response.json();
      } catch {
        resData = null;
      }
    } else {
      console.warn('Received a non-JSON API response.');
    }

    if (!response.ok) {
      const errorMsg =
        resData?.error ||
        `Server returned an error (${response.status}: ${response.statusText || 'Error'}). Please try again.`;
      throw new Error(errorMsg);
    }

    if (!resData || !resData.success) {
      throw new Error(resData?.error || 'Invalid or missing data in server response.');
    }

    return resData;
  };

  const handleFormSubmit = async (input: VideoInput) => {
    const generation = historyGeneration.current;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const resData = await postApiJson('/api/analyze-thumbnail', {
        videoTitle: input.videoTitle,
        videoTopic: input.videoTopic,
        videoContext: input.videoContext,
        targetAudience: input.targetAudience,
        category: input.category,
        imageBase64: input.thumbnailImage,
      });

      if (historyGeneration.current !== generation) return;
      const analysisId = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const analysisData: AnalysisResult = {
        ...resData.data,
        qaFindings: [...(resData.data.qaFindings ?? []), ...(input.imageMeasurementFindings ?? [])],
        id: analysisId,
        uploadedImage: input.thumbnailImage,
        videoTitle: input.videoTitle,
        videoTopic: input.videoTopic,
        videoContext: input.videoContext,
      };

      setCurrentAnalysis(analysisData);
      setCurrentConcept(null);

      // Save to audit history
      const newAudit: SavedAudit = {
        id: analysisId,
        timestamp: Date.now(),
        videoTitle: input.videoTitle,
        videoTopic: input.videoTopic,
        hasImage: true,
        thumbnailUrl: input.thumbnailImage,
        ctrScore: analysisData.overallCtrScore,
        ctrGrade: analysisData.ctrGrade,
        analysis: analysisData,
      };

      setSavedAudits((prev) => [newAudit, ...prev]);
    } catch (err: any) {
      console.error('Thumbnail analysis failed.');
      setErrorMessage(err.message || 'Server error occurred, please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectAudit = (audit: SavedAudit) => {
    setErrorMessage(null);
    if (audit.analysis) {
      setCurrentAnalysis({ ...audit.analysis, id: audit.id, uploadedImage: audit.analysis.uploadedImage || audit.thumbnailUrl });
      setCurrentConcept(null);
      setActiveTab('app');
    } else if (audit.concept) {
      setCurrentConcept({ ...audit.concept, id: audit.id });
      setCurrentAnalysis(null);
      setActiveTab('concept');
    }
  };

  const handleClearHistory = () => {
    if (!confirm('All saved history records will be deleted. Are you sure?')) return;
    try {
      clearSavedThumbnailHistory(window.localStorage);
      historyGeneration.current++;
      setSavedAudits([]);
      setCurrentAnalysis(null);
      setCurrentConcept(null);
    } catch {
      window.alert(t.historyStorageUnavailable);
    }
  };

  const handleRemoveAudit = (id: string) => {
    try {
      removeRevisionProgress(window.localStorage, id);
      setSavedAudits((prev) => prev.filter((item) => item.id !== id));
      if (currentAnalysis?.id === id) setCurrentAnalysis(null);
      if (currentConcept?.id === id) setCurrentConcept(null);
    } catch {
      window.alert(t.historyStorageUnavailable);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 font-sans text-slate-100 flex flex-col selection:bg-rose-500 selection:text-white">
      {/* Top Header */}
      <Header activeTab={activeTab} setActiveTab={setActiveTab} savedCount={savedAudits.length} />

      {/* Main Content View Switcher */}
      <main className="flex-1 pb-16">
        {activeTab === 'app' && (
          <div className="py-8 space-y-10">
            {/* Form Inputs */}
            <ThumbnailForm onSubmit={handleFormSubmit} isLoading={isLoading} />

            {/* Error Message */}
            {errorMessage && (
              <div className="max-w-4xl mx-auto px-4">
                <div role="alert" className="bg-rose-950/80 border border-rose-500/50 rounded-xl p-4 flex items-center space-x-3 text-rose-300 text-sm">
                  <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
                  <span>{errorMessage}</span>
                </div>
              </div>
            )}

            {currentAnalysis && (
              <>
                <AnalysisReportView data={currentAnalysis} />
                <details className="mx-auto max-w-5xl rounded-xl border border-slate-800 p-4 text-sm">
                  <summary className="cursor-pointer font-semibold">{t.legacyVisualPreview}</summary>
                  <InteractiveVisualAnalysis data={currentAnalysis} imageUrl={currentAnalysis.uploadedImage} />
                </details>
              </>
            )}
          </div>
        )}

        {activeTab === 'concept' && currentConcept && (
          <section aria-label={t.savedConcept} className="py-6">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4">
              <p className="text-sm font-semibold text-amber-300">{t.savedConcept}</p>
              <button type="button" className="text-sm text-sky-300 underline" onClick={() => setActiveTab('history')}>
                {t.tabHistory}
              </button>
            </div>
            <ConceptGuideView data={currentConcept} onOpenSimulator={() => setActiveTab('simulator')} />
          </section>
        )}

        {activeTab === 'simulator' && (
          <div className="py-6 space-y-6">
            <YouTubeHomepagePreview
              thumbnailUrl={
                currentAnalysis?.uploadedImage || currentConcept?.generatedImageUrl
              }
              videoTitle={currentAnalysis?.videoTitle || currentConcept?.videoTitle}
              channelName="Creator Studio"
            />
            {currentConcept && (
              <button type="button" className="mx-auto block text-sm text-sky-300 underline" onClick={() => setActiveTab('concept')}>
                {t.backToSavedConcept}
              </button>
            )}
          </div>
        )}

        {activeTab === 'strategy' && <IdeaStrategyView />}

        {activeTab === 'history' && (
          <HistoryView
            audits={savedAudits}
            onSelectAudit={handleSelectAudit}
            onClearHistory={handleClearHistory}
            onRemoveAudit={handleRemoveAudit}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-900 bg-slate-950 py-6 text-center text-xs text-slate-500">
        <details className="mx-auto mb-4 max-w-md px-4">
          <summary className="cursor-pointer text-sm text-slate-300">{t.secondaryTools}</summary>
          <div className="mt-3 space-y-3">
            <p className="text-slate-400">{t.closedConceptBeta}</p>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className="text-sky-300 underline" onClick={() => setActiveTab('history')}>{t.tabHistory}</button>
              <button type="button" className="text-sky-300 underline" onClick={() => setActiveTab('simulator')}>{t.tabSimulator}</button>
              <button type="button" className="text-sky-300 underline" onClick={() => setActiveTab('strategy')}>{t.tabStrategy}</button>
            </div>
          </div>
        </details>
        <p>{t.footerText}</p>
      </footer>
    </div>
  );
}

