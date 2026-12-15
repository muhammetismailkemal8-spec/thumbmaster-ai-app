import React from 'react';
import { Sparkles, History, Youtube } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export type AppView = 'app' | 'simulator' | 'strategy' | 'history' | 'concept';

interface HeaderProps {
  activeTab: AppView;
  setActiveTab: (tab: AppView) => void;
  savedCount: number;
}

export const Header: React.FC<HeaderProps> = ({ activeTab, setActiveTab, savedCount }) => {
  const { t } = useLanguage();

  return (
    <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col items-start gap-1 py-2 lg:flex-row lg:items-center lg:justify-between lg:gap-2 lg:py-0 lg:min-h-16">
          {/* Logo & Brand */}
          <button type="button" className="flex items-center space-x-3 cursor-pointer" onClick={() => setActiveTab('app')}>
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-red-600 via-rose-500 to-amber-500 flex items-center justify-center shadow-lg shadow-rose-950/50">
              <Youtube className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-xl tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-white via-slate-100 to-slate-300">
                  ThumbMaster
                </span>
                <span className="px-2 py-0.5 text-xs font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-full">
                  AI v2.0
                </span>
              </div>

            </div>
          </button>

          {/* Navigation Tabs */}
          <div className="w-full lg:w-auto">
            <nav className="grid grid-cols-2 gap-1 lg:flex lg:items-center lg:gap-2">
              <button
                aria-current={activeTab === 'app' ? 'page' : undefined}
                onClick={() => setActiveTab('app')}
                className={`flex min-w-0 items-center justify-center gap-1 px-1 py-2 rounded-lg text-xs sm:gap-2 sm:px-3 sm:text-sm font-medium transition-all ${
                  activeTab === 'app'
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-900/30'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Sparkles className="w-4 h-4 text-rose-300" />
                <span className="hidden sm:inline">{t.tabAnalysis}</span>
                <span className="sm:hidden">{t.tabAnalysisShort}</span>
              </button>

              <button
                aria-label={t.tabHistory} aria-current={activeTab === 'history' ? 'page' : undefined}
                onClick={() => setActiveTab('history')}
                className={`relative flex min-w-0 items-center justify-center gap-1 px-1 py-2 rounded-lg text-xs sm:gap-2 sm:px-3 sm:text-sm font-medium transition-all ${
                  activeTab === 'history'
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-900/30'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                <History className="w-4 h-4 text-sky-400" />
                <span className="hidden sm:inline">{t.tabHistory}</span>
                <span className="sm:hidden">{t.tabHistoryShort}</span>
                {savedCount > 0 && (
                  <span className="bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                    {savedCount}
                  </span>
                )}
              </button>
            </nav>
          </div>
        </div>
      </div>
    </header>
  );
};

