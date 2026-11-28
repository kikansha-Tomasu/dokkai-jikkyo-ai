import { GeneratorWorkspace } from '@/components/GeneratorWorkspace.tsx';
import { Header, type MainTab } from '@/components/Header.tsx';
import { HistoryWorkspace } from '@/components/HistoryWorkspace.tsx';
import { LiveStudio } from '@/components/LiveStudio.tsx';
import { SettingsModal } from '@/components/SettingsModal.tsx';
import { UploadWorkspace } from '@/components/UploadWorkspace.tsx';
import { checkServerHealth, type ServerHealth } from '@/lib/api.ts';
import { preferredScrollBehavior } from '@/lib/autoScroll.ts';
import { isDemoOnlyStaticHost, STATIC_DEMO_NOTICE } from '@/lib/environment.ts';
import {
  deleteSessionFromHistory,
  loadHistory,
  loadSettings,
  saveSessionToHistory,
  saveSettings,
} from '@/lib/storage.ts';
import type { AppSettings, ExamSession, WeaknessDrillPreset } from '@shared/types.ts';
import React, { useEffect, useState } from 'react';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<MainTab>('upload');
  const [activeSession, setActiveSession] = useState<ExamSession | null>(null);
  const [drillPreset, setDrillPreset] = useState<WeaknessDrillPreset | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [history, setHistory] = useState<ExamSession[]>(() => loadHistory());
  const [health, setHealth] = useState<ServerHealth>({
    // Static demo builds must never take the "server may be coming" branch.
    checked: isDemoOnlyStaticHost,
    ok: false,
    hasServerApiKey: false,
    defaultModel: 'gemini-4-hydrogen',
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  useEffect(() => {
    checkServerHealth().then(setHealth);
  }, []);

  const handleOpenSettings = () => {
    setIsSettingsOpen(true);
    void checkServerHealth().then(setHealth);
  };

  const handleSaveSettings = (next: AppSettings) => {
    const resolved: AppSettings = isDemoOnlyStaticHost
      ? { ...next, aiProvider: 'local', preferDemoMode: true, ttsEngine: 'browser' }
      : next;
    setSettings(resolved);
    saveSettings(resolved);
  };

  const persistSession = (session: ExamSession): ExamSession[] => {
    let notice: string | null = null;
    const nextHistory = saveSessionToHistory(session, (message) => {
      notice = message;
    });
    // A later successful save clears an older quota warning instead of leaving
    // a stale "images were removed" banner on screen.
    setStorageNotice(notice);
    return nextHistory;
  };

  const handleOpenNewSession = (session: ExamSession) => {
    const nextHistory = persistSession(session);
    setHistory(nextHistory);
    setActiveSession(session);
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
  };

  const handleUpdateActiveSession = (updated: ExamSession) => {
    setActiveSession(updated);
    const nextHistory = persistSession(updated);
    setHistory(nextHistory);
  };

  const handleStartWeaknessDrill = (preset: WeaknessDrillPreset) => {
    setDrillPreset(preset);
    setActiveSession(null);
    setActiveTab('generate');
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
  };

  const handleSelectTab = (tab: MainTab) => {
    setActiveSession(null);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
  };

  return (
    <div className="min-h-screen bg-[#F4F0E8] text-[#1C1E21]">
      <Header
        activeTab={activeTab}
        historyCount={history.length}
        onSelectTab={handleSelectTab}
        onOpenSettings={handleOpenSettings}
      />

      {isDemoOnlyStaticHost && (
        <div
          role="status"
          className="mx-auto mt-3 max-w-[1440px] rounded-lg border border-[#D6A64A] bg-[#FFF6DF] px-4 py-2 text-[13px] text-[#6B4E10] sm:px-6"
        >
          {STATIC_DEMO_NOTICE}
        </div>
      )}

      {storageNotice && (
        <div
          role="status"
          className="mx-auto mt-3 flex max-w-[1440px] items-start justify-between gap-3 rounded-lg border border-[#D6A64A] bg-[#FFF6DF] px-4 py-3 text-[13px] text-[#6B4E10] sm:px-6"
        >
          <span>{storageNotice}</span>
          <button
            type="button"
            onClick={() => setStorageNotice(null)}
            className="min-h-[44px] min-w-[44px] shrink-0 rounded px-2 font-medium text-[#6B4E10] hover:bg-[#F7E6BE] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6B4E10]"
            aria-label="通知を閉じる"
          >
            閉じる
          </button>
        </div>
      )}

      <main>
        {activeSession ? (
          <LiveStudio
            key={activeSession.id}
            session={activeSession}
            settings={settings}
            health={health}
            onUpdateSession={handleUpdateActiveSession}
            onBack={() => setActiveSession(null)}
            onRetryNewExam={
              activeTab === 'generate'
                ? () => {
                    setActiveSession(null);
                    setActiveTab('generate');
                  }
                : undefined
            }
          />
        ) : activeTab === 'upload' ? (
          <UploadWorkspace
            settings={settings}
            health={health}
            onSessionReady={handleOpenNewSession}
            onOpenSettings={handleOpenSettings}
          />
        ) : activeTab === 'generate' ? (
          <GeneratorWorkspace
            settings={settings}
            health={health}
            drillPreset={drillPreset}
            onClearDrillPreset={() => setDrillPreset(null)}
            onSessionCompleted={(s) => {
              setDrillPreset(null);
              handleOpenNewSession(s);
            }}
            onOpenSettings={handleOpenSettings}
          />
        ) : (
          <HistoryWorkspace
            sessions={history}
            onOpenSession={(s) => {
              setActiveSession(s);
              window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
            }}
            onDeleteSession={(id) => setHistory(deleteSessionFromHistory(id))}
            onStartWeaknessDrill={handleStartWeaknessDrill}
            onGoUpload={() => handleSelectTab('upload')}
            onGoGenerate={() => handleSelectTab('generate')}
          />
        )}
      </main>

      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        health={health}
        onSave={handleSaveSettings}
        onClose={() => setIsSettingsOpen(false)}
      />
    </div>
  );
};

export default App;
