import { analyzeWeaknesses } from '@/lib/weaknessAnalytics.ts';
import { SUBJECT_META } from '@shared/techniques.ts';
import type { ExamSession, WeaknessDrillPreset } from '@shared/types.ts';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import React, { useMemo } from 'react';

interface WeaknessDashboardProps {
  sessions: ExamSession[];
  onStartDrill: (preset: WeaknessDrillPreset) => void;
}

export const WeaknessDashboard: React.FC<WeaknessDashboardProps> = ({
  sessions,
  onStartDrill,
}) => {
  const report = useMemo(() => analyzeWeaknesses(sessions), [sessions]);

  return (
    <section
      aria-label="弱点テクニック分析ダッシュボード"
      className="mb-8 rounded-3xl border border-[#DFD8CA] bg-white p-5 shadow-xs sm:p-6"
    >
      {/* Top KPI Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFEAE0] pb-4">
        <h2 className="flex items-center gap-2 font-jp-serif text-lg font-bold text-[#1C1E21]">
          <BarChart3 className="h-5 w-5 text-[#1C1E21]" />
          弱点分析
        </h2>

        <div className="flex flex-wrap gap-2.5">
          <div className="rounded-xl border border-[#EFEAE0] bg-[#FAF8F4] px-3.5 py-2 text-center">
            <div className="text-[10px] font-bold text-[#5B677A]">累計セッション</div>
            <div className="text-base font-extrabold text-[#1C1E21]">{report.totalSessions}</div>
          </div>
          <div className="rounded-xl border border-[#EFEAE0] bg-[#FAF8F4] px-3.5 py-2 text-center">
            <div className="text-[10px] font-bold text-[#5B677A]">採点済み演習</div>
            <div className="text-base font-extrabold text-[#1C1E21]">{report.totalGradedSessions}</div>
          </div>
          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-2 text-center">
            <div className="text-[10px] font-bold text-[#1E40AF]">総合平均得点率</div>
            <div className="text-base font-extrabold text-[#1D4ED8]">
              {report.overallAvgPct !== null ? `${report.overallAvgPct}%` : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* 4-Subject Mastery Bars */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {report.subjectStats.map((st) => {
          const meta = SUBJECT_META[st.subject];
          const pct = st.avgScorePct ?? 0;
          return (
            <div
              key={st.subject}
              className="rounded-2xl border border-[#EFEAE0] bg-[#FDFBF7] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                  {meta.name}
                </span>
                <span className="text-xs font-extrabold text-[#1C1E21]">
                  {st.avgScorePct !== null ? `${st.avgScorePct}%` : '未演習'}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label={`${meta.name}の平均正答率`}
                aria-valuenow={st.avgScorePct ?? 0}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={st.avgScorePct !== null ? `${st.avgScorePct}%` : '未演習'}
                className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#EAE3D5]"
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${st.avgScorePct !== null ? Math.max(6, pct) : 0}%`,
                    backgroundColor:
                      pct >= 80 ? '#047857' : pct >= 60 ? '#1D4ED8' : '#C92A2A',
                  }}
                />
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-[#5B677A]">
                <span>閲覧 {st.sessionCount}回 / 採点 {st.gradedCount}回</span>
                {st.bestScorePct !== null && (
                  <span className="inline-flex items-center gap-0.5 font-semibold text-[#047857]">
                    <TrendingUp className="h-3 w-3" />
                    最高{st.bestScorePct}%
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Weaknesses & 1-Click AI Drill Cards */}
      <div className="mt-5">
        <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-[#334155]">
          <Target className="h-3.5 w-3.5 text-[#1C1E21]" />
          おすすめ特訓
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          {report.weaknesses.map((w) => {
            const meta = SUBJECT_META[w.subject];
            const isHigh = w.severity === 'high';
            const isTip = w.severity === 'tip';
            return (
              <div
                key={w.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 ${
                  isHigh
                    ? 'border-[#FECACA] bg-[#FEF2F2]/55'
                    : isTip
                      ? 'border-[#DBEAFE] bg-[#EFF6FF]/45'
                      : 'border-[#FDE68A] bg-[#FFFBEB]/65'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}>
                        {meta.name}
                      </span>
                      <span className="text-xs font-bold text-[#1C1E21]">{w.techniqueTag}</span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isHigh
                          ? 'bg-[#FEE2E2] text-[#991B1B]'
                          : isTip
                            ? 'bg-[#DBEAFE] text-[#1E40AF]'
                            : 'bg-[#FEF3C7] text-[#92400E]'
                      }`}
                    >
                      {isHigh ? (
                        <>
                          <AlertTriangle className="h-3 w-3" /> 重点強化 ({w.missCount}回失点)
                        </>
                      ) : isTip ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" /> おすすめ
                        </>
                      ) : (
                        <>要復習 ({w.missCount}回失点)</>
                      )}
                    </span>
                  </div>
                  {!isTip && w.summary && (
                    <p className="mt-2 text-xs leading-relaxed text-[#334155]">{w.summary}</p>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-end border-t border-black/5 pt-2.5">
                  <button
                    type="button"
                    onClick={() => onStartDrill(w.drillPreset)}
                    aria-label={`${meta.name}「${w.techniqueTag}」の特訓問題を作成`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1E21] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#334155]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#FBBF24]" />
                    特訓問題を作成
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
