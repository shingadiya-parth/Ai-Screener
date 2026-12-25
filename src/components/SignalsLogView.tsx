import { RotateCcw } from 'lucide-react';
import type { SignalRecord } from '../lib/strategy';

interface SignalsLogViewProps {
  lang: 'hi' | 'en';
  signals: SignalRecord[];
  onResetStats: () => void;
}

export function SignalsLogView({ lang, signals, onResetStats }: SignalsLogViewProps) {
  const isHi = lang === 'hi';
  const settled = signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const pending = signals.filter((s) => s.result === 'PENDING').length;
  const winRate = settled.length > 0 ? Math.round((wins / settled.length) * 100) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            Signal History
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            {isHi
              ? 'Live binary chart se pakde gaye signals aur agle candle close ka result.'
              : 'Live signals detected from your chart and settled on the next candle close.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onResetStats}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-red-400/35 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-200 whitespace-nowrap transition-colors hover:bg-red-500/20"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Clear
        </button>
      </div>

      {/* 4-column summary row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="text-xs text-slate-400">Accuracy</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-white">
            {winRate === null ? '--%' : `${winRate}%`}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="text-xs text-slate-400">Wins</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-300">{wins}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="text-xs text-slate-400">Losses</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-red-300">{losses}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
          <div className="text-xs text-slate-400">Pending</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-amber-300">{pending}</div>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-[#0c1322]">
        <div className="overflow-x-auto">
          <table className="font-mono-tabular w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/60 text-left text-slate-400">
                <th className="px-4 py-3 font-semibold">Time</th>
                <th className="px-4 py-3 font-semibold">Source</th>
                <th className="px-4 py-3 font-semibold">Expiry</th>
                <th className="px-4 py-3 font-semibold">Signal</th>
                <th className="px-4 py-3 font-semibold">Conf</th>
                <th className="px-4 py-3 font-semibold">Pattern</th>
                <th className="px-4 py-3 text-right font-semibold">Result</th>
              </tr>
            </thead>
            <tbody>
              {signals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center font-sans text-sm text-slate-400">
                    Abhi koi live signal nahi aaya. Scanner chalu karke chart open karein.
                  </td>
                </tr>
              ) : (
                signals.map((sig) => (
                  <tr key={sig.id} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                      {new Date(sig.timestamp).toLocaleTimeString([], {
                        hour12: false,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-sans text-slate-400">
                      {sig.source}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                      {sig.timeframe}
                    </td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 font-bold ${
                        sig.direction === 'CALL' ? 'text-emerald-300' : 'text-red-300'
                      }`}
                    >
                      {sig.direction === 'CALL' ? 'UP / CALL' : 'DOWN / PUT'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-200">
                      {sig.confidence}%
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-400">{sig.reason}</td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 text-right font-bold ${
                        sig.result === 'WIN'
                          ? 'text-emerald-300'
                          : sig.result === 'LOSS'
                          ? 'text-red-300'
                          : sig.result === 'DRAW'
                          ? 'text-slate-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {sig.result}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
