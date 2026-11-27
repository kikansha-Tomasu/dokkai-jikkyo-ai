import type { InkMode, Subject } from '@shared/types.ts';
import React from 'react';

interface SymbolLegendBarProps {
  subject: Subject;
  inkMode: InkMode;
}

interface LegendEntry {
  key: string;
  label: string;
  colorHex: string;
  icon: (stroke: string) => React.ReactNode;
}

function getLegendEntries(subject: Subject): LegendEntry[] {
  const wavyMeaning =
    subject === 'classical_jp'
      ? '敬語'
      : subject === 'kanbun'
        ? '重要語'
        : '通説';
  const boxMeaning =
    subject === 'kanbun'
      ? '句形'
      : subject === 'english'
        ? '論理語'
        : '接続語';

  return [
    {
      key: 'box',
      label: boxMeaning,
      colorHex: '#047857',
      icon: (s) => (
        <rect x="3" y="3.5" width="16" height="11" rx="2" fill="none" stroke={s} strokeWidth="2.3" />
      ),
    },
    {
      key: 'double',
      label: '主張',
      colorHex: '#C92A2A',
      icon: (s) => (
        <>
          <line x1="2" y1="6.5" x2="20" y2="6.5" stroke={s} strokeWidth="2.2" strokeLinecap="round" />
          <line x1="2" y1="11.5" x2="20" y2="11.5" stroke={s} strokeWidth="2.2" strokeLinecap="round" />
        </>
      ),
    },
    {
      key: 'wavy',
      label: wavyMeaning,
      colorHex: '#1D4ED8',
      icon: (s) => (
        <path
          d="M 2 9 Q 5 4.2, 8 9 T 14 9 T 20 9"
          fill="none"
          stroke={s}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      ),
    },
    {
      key: 'line',
      label: '根拠',
      colorHex: '#C92A2A',
      icon: (s) => (
        <line x1="2" y1="9.5" x2="20" y2="9.5" stroke={s} strokeWidth="2.4" strokeLinecap="round" />
      ),
    },
    {
      key: 'equal',
      label: 'イコール',
      colorHex: '#C92A2A',
      icon: (s) => (
        <path d="M 4 6.5 L 18 6.5 M 4 11.5 L 18 11.5" fill="none" stroke={s} strokeWidth="2.4" strokeLinecap="round" />
      ),
    },
    {
      key: 'contrast',
      label: '対比',
      colorHex: '#1D4ED8',
      icon: (s) => (
        <path
          d="M 2.5 9 L 19.5 9 M 6 5.8 L 2 9 L 6 12.2 M 16 5.8 L 20 9 L 16 12.2"
          fill="none"
          stroke={s}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    },
    {
      key: 'arrow',
      label: '矢印',
      colorHex: '#B45309',
      icon: (s) => (
        <path
          d="M 3 9 L 19.5 9 M 15 5.5 L 19.8 9 L 15 12.5"
          fill="none"
          stroke={s}
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    },
    {
      key: 'bracket',
      label: '補足',
      colorHex: '#1D4ED8',
      icon: (s) => (
        <>
          <path d="M 7 3.2 L 3.8 3.2 L 3.8 14.8 L 7 14.8" fill="none" stroke={s} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M 15 3.2 L 18.2 3.2 L 18.2 14.8 L 15 14.8" fill="none" stroke={s} strokeWidth="2.1" strokeLinecap="round" />
        </>
      ),
    },
    {
      key: 'strike_check',
      label: '誤り / 正解',
      colorHex: '#181C22',
      icon: (s) => (
        <>
          <path d="M 2.5 5.8 L 8.5 11.8 M 8.5 5.8 L 2.5 11.8" fill="none" stroke={s} strokeWidth="2.1" strokeLinecap="round" />
          <circle cx="16" cy="9" r="4.8" fill="none" stroke={s} strokeWidth="1.9" />
          <circle cx="16" cy="9" r="2.1" fill="none" stroke={s} strokeWidth="1.7" />
        </>
      ),
    },
  ];
}

/**
 * Compact, always-visible exam-sheet symbol legend (凡例).
 * Replaces noisy floating Japanese explanation text over the passage so the paper stays razor-clean!
 */
export const SymbolLegendBar: React.FC<SymbolLegendBarProps> = ({ subject, inkMode }) => {
  const entries = getLegendEntries(subject);
  const isBlack = inkMode === 'exam_black';

  return (
    <div
      data-testid="symbol-legend-bar"
      aria-label="読解記号の凡例"
      className="rounded-xl border border-[#DFD8CA] bg-white/95 px-3 py-2 shadow-2xs"
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-[#334155]">
        <span className="rounded bg-[#1C1E21] px-1.5 py-0.5 text-[10px] font-bold text-white">
          凡例
        </span>

        {entries.map((entry) => {
          const stroke = isBlack ? '#1E2229' : entry.colorHex;
          return (
            <span key={entry.key} className="inline-flex items-center gap-1 font-medium">
              <svg width="20" height="16" viewBox="0 0 22 18" aria-hidden="true" className="shrink-0">
                {entry.icon(stroke)}
              </svg>
              <span>{entry.label}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
};
