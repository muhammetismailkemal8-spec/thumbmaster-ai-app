import {readAssessment} from './utils/analysis-stream';
import React, { useState, useEffect, useRef } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getBrowserSupabase } from './auth/supabase';
import { createConceptClient, ConceptRequestError, visibleAudits } from './auth/concept-client';
import { ConceptAccount } from './components/ConceptAccount';
import { Header, type AppView } from './components/Header';
import { ThumbnailForm } from './components/ThumbnailForm';
import { IdeaStrategyView } from './components/IdeaStrategyView';
import { HistoryView, readAudits } from './components/HistoryView';
import { VideoInput, AnalysisResult, ConceptResult, SavedAudit } from './types';
import { AlertCircle } from 'lucide-react';
import { historyKey, updateHistory } from './utils/local-history';
import { useLanguage } from './context/LanguageContext';

const AnalysisReportView = React.lazy(() => import('./components/AnalysisReportView').then(module => ({ default: module.AnalysisReportView })));
const ConceptGuideView = React.lazy(() => import('./components/ConceptGuideView').then(module => ({ default: module.ConceptGuideView })));
const YouTubeHomepagePreview = React.lazy(() => import('./components/YouTubeHomepagePreview').then(module => ({ default: module.YouTubeHomepagePreview })));

// Isolate malformed nested legacy fields and failed chunk loads from navigation.
class ResultBoundary extends React.Component<React.PropsWithChildren<{ fallback: React.ReactNode }>> {
  declare readonly props: React.PropsWithChildren<{ fallback: React.ReactNode }>;
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

class AnalysisFailure extends Error {}

export default function App() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<AppView>('app');
  const historyGeneration = useRef(0);
  const analysisPending = useRef<AbortController | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [currentAnalysis, setCurrentAnalysis] = useState<AnalysisResult | null>(null);
  const [currentConcept, setCurrentConcept] = useState<ConceptResult | null>(null);

  const [skipped, setSkipped] = useState(false);
  const [savedAudits, setSavedAudits] = useState<SavedAudit[]>([]);
  const [historyWarning, setHistoryWarning] = useState(false);
  const [identityReady, setIdentityReady] = useState(false);
  const [verifiedId, setVerifiedId] = useState<string | null>(null);

  const invalidateRequests = React.useCallback(() => {
    historyGeneration.current++;
    analysisPending.current?.abort();
    analysisPending.current = null;
    setIsLoading(false);
  }, []);

  const [authClient, setAuthClient] = useState<SupabaseClient | null>(null);
  const conceptClient = useRef<ReturnType<typeof createConceptClient> | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authVersion, setAuthVersion] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const [authRetry, setAuthRetry] = useState(0);
  useEffect(() => {
    let stopped = false;
    setAuthUnavailable(false);
    getBrowserSupabase().then(async client => {
      if (stopped) return;
      setAuthClient(client);
      const controller = createConceptClient(client.auth, id => {
        if (stopped) return;
        setSessionExpired(false);
        historyOwner.current = undefined;
        invalidateRequests();
        setVerifiedId(null);
        setSavedAudits([]);
        setHistoryWarning(false);
        setSkipped(false);
        setCurrentAnalysis(null);
        setErrorMessage(null);
        setAuthUserId(id); setAuthVersion(version => version + 1);
        setCurrentConcept(null);
        setActiveTab(tab => tab === 'concept' ? 'app' : tab);
      });
      conceptClient.current = controller;
      await controller.ready;
      if (!stopped) setIdentityReady(true);
    }).catch(() => { if (!stopped) { setAuthUnavailable(true); setIdentityReady(true); } });
    return () => { stopped = true; conceptClient.current?.dispose(); conceptClient.current = null; };
  }, [authRetry, invalidateRequests]);
  // getSession drives the SDK sign-in UI. Verify the owner with Supabase before
  // revealing stored account reports, including on a restored browser session.
  useEffect(() => {
    if (!authClient || !authUserId) return;
    let stale = false;
    authClient.auth.getUser().then(({ data, error }) => {
      if (stale) return;
      if (!error && data.user?.id === authUserId) setVerifiedId(authUserId);
      else setHistoryWarning(true);
    }).catch(() => { if (!stale) setHistoryWarning(true); });
    return () => { stale = true; };
  }, [authClient,authUserId]);
  const historyReady = identityReady && verifiedId === authUserId;
  // Verification can complete while an analysis is in flight.
  const historyOwner = useRef<string | null | undefined>(undefined);
  const openReports = useRef<{analysis?: string; concept?: string}>({});
  useEffect(() => {
    openReports.current = {analysis: currentAnalysis?.id, concept: currentConcept?.id};
  }, [currentAnalysis, currentConcept]);
  useEffect(() => {
    historyOwner.current = historyReady ? authUserId : undefined;
  }, [historyReady, authUserId]);
  useEffect(() => {
    if (!historyReady) return;
    const load = () => {
      try {
        const history = readAudits(localStorage.getItem(historyKey));
        setSkipped(history.skipped);
        const visible = visibleAudits(history.audits,authUserId);
        setSavedAudits(visible);
        return visible;
      } catch { setHistoryWarning(true); }
    };
    load();
    const sync = (event: StorageEvent) => {
      if (event.key !== null && event.key !== historyKey) return;
      if (event.storageArea !== localStorage) return;
      const current = load();
      if (!current || (!openReports.current.analysis && !openReports.current.concept)) return;
      const previous = visibleAudits(readAudits(event.oldValue).audits,authUserId);
      const deleted = (id?: string) => !!id && !current.some(a => a.id === id) &&
        (event.key === null || previous.some(a => a.id === id));
      if (deleted(openReports.current.analysis)) {
        invalidateRequests();
        setCurrentAnalysis(null);
      }
      if (deleted(openReports.current.concept)) {
        setCurrentConcept(null);
        setActiveTab(tab => tab === 'concept' ? 'app' : tab);
      }
    };
    window.addEventListener('storage',sync);
    return () => window.removeEventListener('storage',sync);
  }, [historyReady,authUserId,invalidateRequests]);
  const accountAudits = visibleAudits(savedAudits,authUserId);
  const saveAudit = (audit: SavedAudit) => {
    if (historyOwner.current !== authUserId) { setHistoryWarning(true); return; }
    setSavedAudits(prev => [audit,...prev]);
    try { updateHistory(localStorage,authUserId,{add:audit}); }
    catch { setHistoryWarning(true); }
  };

  const postApiJson = async (url: string, payload: any, signal: AbortSignal) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson, application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });

    let resData: any = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/x-ndjson')) {
      resData=await readAssessment(response,signal,()=>{if(!signal.aborted)setOrganizing(true);});
    } else if (contentType.includes('application/json')) {
      try {
        resData = await response.json();
      } catch {
        resData = null;
      }
    } else {
      console.warn('Received a non-JSON API response.');
    }

    if (!response.ok || resData?.success !== true || !resData.data || typeof resData.data !== 'object' ||
        Array.isArray(resData.data) || !Object.keys(resData.data).length || (resData.data.qaFindings != null && !Array.isArray(resData.data.qaFindings))) {
      const messages = new Map([
        ['insufficient_observations', 'There was too little visual evidence. Try a clearer thumbnail.'],
        ['preview_limit', t.analysisPreviewLimit],
        ['model_request', t.analysisConfigError],
        ['invalid_image', t.analysisInvalidImage],
        ['model_blocked', t.analysisBlocked],
        ['model_empty', t.analysisEmpty],
        ['model_incomplete', t.analysisIncomplete],
        ['model_auth', 'AI service access is unavailable.'],
        ['ai_configuration', 'AI analysis is not configured.'],
        ['ai_disabled', 'AI analysis is temporarily disabled.'],
        ['provider_quota', 'The AI provider is at capacity. Please try again later.'],
        ['budget_unavailable', 'Analysis capacity is unavailable. Please try again later.'],
      ]);
      const fallback = new Map([
        [400, 'Check your title, description and thumbnail format.'],
        [413, 'This upload is too large. Try a smaller image.'],
        [429, 'Analysis limit reached. Please try again later.'],
        [500, t.analysisServerError],
        [502, 'The AI response was invalid. Please try again.'],
        [503, 'AI analysis is temporarily unavailable. Please try again later.'],
        [504, 'AI analysis timed out. Please try again.'],
      ]);
      throw new AnalysisFailure(messages.get(resData?.code) ?? fallback.get(response.status) ??
        'Analysis failed. Please try again.');
    }

    return resData;
  };

  const handleFormSubmit = async (input: VideoInput) => {
    if (analysisPending.current) return;
    const controller = new AbortController();
    analysisPending.current = controller;
    const timeout = setTimeout(() => controller.abort(new DOMException('Timeout','TimeoutError')), 45_000);
    setCurrentAnalysis(null);
    setCurrentConcept(null);
    const generation = ++historyGeneration.current;
    setOrganizing(false);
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
      }, controller.signal);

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
        ownerUserId: authUserId ?? undefined,
        timestamp: Date.now(),
        videoTitle: input.videoTitle,
        videoTopic: input.videoTopic,
        hasImage: true,
        thumbnailUrl: input.thumbnailImage,
        ctrScore: analysisData.overallCtrScore,
        ctrGrade: analysisData.ctrGrade,
        // Store the Base64 only once. readAudits restores it from thumbnailUrl.
        analysis: { ...analysisData, uploadedImage: undefined },
      };

      saveAudit(newAudit);
    } catch (err: any) {
      if (historyGeneration.current !== generation) return;

      setErrorMessage(err instanceof AnalysisFailure ? err.message :
        err?.name === 'TimeoutError' ? t.analysisTimedOut : t.analysisConnection);
    } finally {
      clearTimeout(timeout);
      if (analysisPending.current === controller) {
        analysisPending.current = null;
        setIsLoading(false);
      }
    }
  };

  const handleSelectAudit = (audit: SavedAudit) => {
    if (!historyReady || !accountAudits.includes(audit)) return;
    invalidateRequests();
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
    if (!confirm(t.confirmClearHistory)) return;
    try {
      updateHistory(localStorage,authUserId,{remove:accountAudits.map(a => a.id)});
      invalidateRequests();
      setSkipped(false);
      const cleared: SavedAudit[] = [];
      setHistoryWarning(false);
      setSavedAudits(cleared);
      setCurrentAnalysis(null);
      setCurrentConcept(null);
    } catch {
      window.alert(t.historyStorageUnavailable);
    }
  };

  const handleRemoveAudit = (id: string) => {
    try {
      updateHistory(localStorage,authUserId,{remove:[id]});
      setSavedAudits((prev) => prev.filter((item) => item.id !== id));
      if (currentAnalysis?.id === id) {
        invalidateRequests();
        setCurrentAnalysis(null);
      }
      if (currentConcept?.id === id) setCurrentConcept(null);
    } catch {
      window.alert(t.historyStorageUnavailable);
    }
  };

  const analysisError = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errorMessage) analysisError.current?.focus();
    else if (activeTab === 'concept') document.getElementById('concept-result')?.focus();
  }, [activeTab, currentConcept, errorMessage]);

  const resultFallback = <div role="alert" className="mx-auto max-w-4xl p-4">
    {t.resultUnavailable} <button type="button" className="underline" onClick={() => window.location.reload()}>{t.reloadApp}</button> · <button type="button" className="underline" onClick={() => setActiveTab('history')}>{t.tabHistory}</button>
  </div>;
  const loading = <p role="status" className="p-4 text-center">{t.viewLoading}</p>;

  return (
    <div className="min-h-screen bg-slate-950 font-sans text-slate-100 flex flex-col selection:bg-rose-500 selection:text-white">
      {/* Top Header */}
      <Header activeTab={activeTab} setActiveTab={setActiveTab} savedCount={accountAudits.length} />

      {/* Main Content View Switcher */}
      <main className="flex-1 pb-16">
        {historyWarning && <p role="status" className="p-3 text-center text-amber-300">{t.historyWarning}</p>}
        {sessionExpired && !authUserId && <p role="alert" className="mx-auto max-w-4xl px-4 pt-3 text-sm text-amber-300">{t.session_expired}</p>}
        <ConceptAccount client={authClient} signedIn={Boolean(authUserId)} open={authOpen} setOpen={setAuthOpen}
          unavailable={authUnavailable} retry={() => setAuthRetry(value => value + 1)}
          onSignOut={async () => { await conceptClient.current?.signOut(); }} />
        {(activeTab === 'app' || isLoading || errorMessage) && (
          <div hidden={activeTab !== 'app'} className="py-8 space-y-10">
            {/* Form Inputs */}
            <ThumbnailForm key={authVersion} onSubmit={handleFormSubmit} isLoading={isLoading}
              organizing={organizing} onCancel={()=>{
                invalidateRequests();
                requestAnimationFrame(() => document.getElementById('video-title')?.focus());
              }} />

            {/* Error Message */}
            {errorMessage && (
              <div className="max-w-4xl mx-auto px-4">
                <div role="alert" tabIndex={-1} ref={analysisError} className="bg-rose-950/80 border border-rose-500/50 rounded-xl p-4 flex items-center space-x-3 text-rose-300 text-sm">
                  <AlertCircle className="w-5 h-5 shrink-0 text-rose-400" />
                  <span>{errorMessage}</span>
                </div>
              </div>
            )}

            {currentAnalysis && (
              <ResultBoundary key={currentAnalysis.id} fallback={resultFallback}>
                <React.Suspense fallback={loading}>
                  <AnalysisReportView key={`${currentAnalysis.id}:${authVersion}`} ownerUserId={historyReady ? authUserId : ''} data={currentAnalysis} onGenerateConcept={async () => {
                    const generation = historyGeneration.current;
                    const source = currentAnalysis;
                    if (!conceptClient.current || authUnavailable) throw new ConceptRequestError('auth_unavailable');
                    let response;
                    try {
                      response = await conceptClient.current.generate({ videoTitle: source.videoTitle,
                        videoTopic: source.videoTopic, videoContext: source.videoContext,
                        targetAudience: source.targetAudience, category: source.category });
                    } catch (error) {
                      if (generation !== historyGeneration.current &&
                          !(error instanceof ConceptRequestError && error.code === 'session_expired' && historyOwner.current == null)) return;
                      if (error instanceof ConceptRequestError && ['sign_in_required', 'session_expired'].includes(error.code)) {
                        setSessionExpired(error.code === 'session_expired');
                        setAuthOpen(true);
                        document.getElementById('concept-account')?.scrollIntoView({ block: 'center' });
                      }
                      throw error;
                    }
                    if (!response) return;
                    if (generation !== historyGeneration.current) return;
                    const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
                    const concept = { ...response.data, id, videoTitle: source.videoTitle, videoTopic: source.videoTopic };
                    setCurrentConcept(concept);
                    saveAudit({ id, ownerUserId: response.ownerUserId, timestamp: Date.now(), videoTitle: source.videoTitle || '',
                      videoTopic: source.videoTopic || '', hasImage: false, concept });
                    setActiveTab('concept');
                  }} />
                </React.Suspense>
              </ResultBoundary>
            )}
          </div>
        )}

        {activeTab === 'concept' && currentConcept && (
          <section id="concept-result" tabIndex={-1} aria-label={t.savedConcept} className="py-6">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4">
              <p className="text-sm font-semibold text-amber-300">{t.savedConcept}</p>
              <button type="button" className="text-sm text-sky-300 underline" onClick={() => setActiveTab('history')}>
                {t.tabHistory}
              </button>
            </div>
            <ResultBoundary key={currentConcept.id} fallback={resultFallback}>
              <React.Suspense fallback={loading}>
                <ConceptGuideView data={currentConcept} onOpenSimulator={() => setActiveTab('simulator')} />
              </React.Suspense>
            </ResultBoundary>
          </section>
        )}

        {activeTab === 'simulator' && (
          <div className="py-6 space-y-6">
            <ResultBoundary fallback={resultFallback}>
              <React.Suspense fallback={loading}>
              <YouTubeHomepagePreview
                ownerUserId={historyReady ? authUserId : ''}
                thumbnailUrl={
                  currentAnalysis?.uploadedImage || currentConcept?.generatedImageUrl
                }
                videoTitle={currentAnalysis?.videoTitle || currentConcept?.videoTitle}
                channelName="Creator Studio"
              />
              </React.Suspense>
            </ResultBoundary>
            {currentConcept && (
              <button type="button" className="mx-auto block text-sm text-sky-300 underline" onClick={() => setActiveTab('concept')}>
                {t.backToSavedConcept}
              </button>
            )}
          </div>
        )}

        {activeTab === 'strategy' && <IdeaStrategyView />}

        {activeTab === 'history' && historyReady && !authUserId && <p className="px-4 text-center text-xs text-slate-400">{t.deviceRecords}</p>}
        {activeTab === 'history' && skipped && <p role="status" className="p-4 text-center text-amber-300">{t.skippedRecords}</p>}
        {activeTab === 'history' && (
          <HistoryView
            audits={accountAudits}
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

