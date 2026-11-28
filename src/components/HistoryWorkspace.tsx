import { WeaknessDashboard } from '@/components/WeaknessDashboard.tsx';
import { SUBJECT_META } from '@shared/techniques.ts';
import type { ExamSession, Subject, WeaknessDrillPreset } from '@shared/types.ts';
import { Award, Calendar, FolderOpen, Play, Trash2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';

interface HistoryWorkspaceProps {
  sessions: ExamSession[];
  onOpenSession: (session: ExamSession) => void;
  onDeleteSession: (sessionId: string) => void;
  onStartWeaknessDrill: (preset: WeaknessDrillPreset) => void;
  onGoUpload: () => void;
  onGoGenerate: () => void;
}

export const HistoryWorkspace: React.FC<HistoryWorkspaceProps> = ({
  sessions,
  onOpenSession,
  onDeleteSession,
  onStartWeaknessDrill,
  onGoUpload,
  onGoGenerate,
}) => {
  const [filter, setFilter] = useState<Subject | 'all'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(
    () => (filter === 'all' ? sessions : sessions.filter((s) => s.subject === filter)),
    [sessions, filter],
  );

  return (
    <div className="mx-auto max-w-[1120px] px-4 pb-16 pt-6 sm:px-6">
      {/* Weakness Analytics Dashboard */}
      <WeaknessDashboard sessions={sessions} onStartDrill={onStartWeaknessDrill} />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-jp-serif text-xl font-bold text-[#1C1E21]">履歴</h1>

        <div className="flex flex-wrap gap-1.5">
          {(['all', 'modern_jp', 'classical_jp', 'kanbun', 'english'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              aria-pressed={filter === id}
              className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                filter === id
                  ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                  : 'border-[#E5DFD3] bg-white text-[#525866] hover:bg-[#FAF8F4]'
              }`}
            >
              {id === 'all' ? 'すべて' : SUBJECT_META[id].name}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-[#DFD8CA] bg-white px-6 py-12 text-center shadow-xs">
          <FolderOpen className="mx-auto h-9 w-9 text-[#94A3B8]" />
          <p className="mt-2.5 text-sm font-bold text-[#1C1E21]">
            {sessions.length > 0 && filter !== 'all'
              ? `${SUBJECT_META[filter].name}の履歴はまだありません`
              : '履歴がありません'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            {sessions.length > 0 && filter !== 'all' && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="rounded-xl border border-[#1C1E21] bg-white px-4 py-2 text-xs font-bold text-[#1C1E21] hover:bg-[#FAF8F4]"
              >
                すべて表示
              </button>
            )}
            <button
              type="button"
              onClick={onGoUpload}
              className="rounded-xl bg-[#1C1E21] px-4 py-2 text-xs font-bold text-white hover:bg-[#334155]"
            >
              読解実況
            </button>
            <button
              type="button"
              onClick={onGoGenerate}
              className="rounded-xl border border-[#DFD8CA] bg-white px-4 py-2 text-xs font-bold text-[#1C1E21] hover:bg-[#FAF8F4]"
            >
              AI作問
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((s) => {
            const meta = SUBJECT_META[s.subject];
            const dateStr = new Date(s.createdAt).toLocaleString('ja-JP', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={s.id}
                className="flex flex-col justify-between rounded-2xl border border-[#DFD8CA] bg-white p-4 shadow-xs transition hover:border-[#94A3B8]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                      {meta.name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#5B677A]">
                      <Calendar className="h-3 w-3" />
                      {dateStr}
                    </span>
                  </div>

                  <h2 className="mt-2.5 line-clamp-2 text-sm font-bold text-[#1C1E21]">
                    {s.title}
                  </h2>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded bg-[#FAF8F4] px-2 py-0.5 font-semibold text-[#525866]">
                      全{s.steps.length}ステップ実況
                    </span>
                    {s.userAttempt && (
                      <span className="inline-flex items-center gap-1 rounded bg-[#EFF6FF] px-2 py-0.5 font-bold text-[#1E40AF]">
                        <Award className="h-3 w-3" />
                        {s.userAttempt.totalScore}/{s.userAttempt.maxScore}点
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[#F1ECE2] pt-3">
                  <button
                    type="button"
                    onClick={() => onOpenSession(s)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1E21] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#334155]"
                  >
                    <Play className="h-3 w-3" />
                    実況を開く
                  </button>
                  {confirmDeleteId === s.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteSession(s.id);
                        }}
                        className="rounded-lg bg-[#B91C1C] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#991B1B]"
                      >
                        削除する
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-[#E5DFD3] bg-white px-2 py-1 text-[11px] font-semibold text-[#525866] hover:bg-[#FAF8F4]"
                      >
                        戻す
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(s.id)}
                      className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                      aria-label={`${s.title} を履歴から削除`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
