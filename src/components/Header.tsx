import {
  BookOpenCheck,
  FileUp,
  History,
  PenTool,
  Settings,
} from 'lucide-react';
import React from 'react';

export type MainTab = 'upload' | 'generate' | 'history';

interface HeaderProps {
  activeTab: MainTab;
  historyCount: number;
  onSelectTab: (tab: MainTab) => void;
  onOpenSettings: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  historyCount,
  onSelectTab,
  onOpenSettings,
}) => {
  return (
    <header className="no-print sticky top-0 z-30 border-b border-[#E2DACB] bg-[#FAF8F3]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onSelectTab('upload')}
          className="flex items-center gap-2.5 text-left"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1C1E21] text-white shadow-xs">
            <BookOpenCheck className="h-5 w-5" />
          </span>
          <div>
            <span className="font-jp-serif text-base font-bold tracking-tight text-[#1C1E21]">
              読解実況AI
            </span>
          </div>
        </button>

        {/* Primary 3-Tab Navigation */}
        <nav aria-label="メインメニュー" className="flex items-center gap-1 rounded-xl border border-[#DFD8CA] bg-[#F1ECE2] p-1">
          <button
            type="button"
            onClick={() => onSelectTab('upload')}
            aria-current={activeTab === 'upload' ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === 'upload'
                ? 'bg-white text-[#1C1E21] shadow-xs'
                : 'text-[#525866] hover:text-[#1C1E21]'
            }`}
          >
            <FileUp className="h-3.5 w-3.5" />
            読解実況
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('generate')}
            aria-current={activeTab === 'generate' ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === 'generate'
                ? 'bg-white text-[#1C1E21] shadow-xs'
                : 'text-[#525866] hover:text-[#1C1E21]'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            AI作問
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('history')}
            aria-current={activeTab === 'history' ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === 'history'
                ? 'bg-white text-[#1C1E21] shadow-xs'
                : 'text-[#525866] hover:text-[#1C1E21]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            履歴
            {historyCount > 0 && (
              <span className="rounded-full bg-[#1C1E21] px-1.5 py-0.2 text-[10px] font-bold text-white">
                {historyCount}
              </span>
            )}
          </button>
        </nav>

        {/* Settings Trigger */}
        <div className="flex items-center">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#DFD8CA] bg-white text-[#334155] transition hover:bg-[#FAF8F4] hover:text-[#1C1E21]"
            aria-label="AI・音声設定"
            title="AI・音声設定"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
