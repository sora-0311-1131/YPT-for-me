"use client";

import { CalendarCheck2, Flame, Timer, Trophy } from "lucide-react";
import type { AnalyticsPeriodKpi, AnalyticsStreakSummary } from "@/lib/analytics-service";
import { formatDurationHm } from "@/lib/format";

interface AnalyticsKpiCardsProps {
  days: number;
  totalSec: number;
  totalSessions: number;
  kpi: AnalyticsPeriodKpi;
  streak: AnalyticsStreakSummary;
}

function formatShortDate(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}`;
}

export function AnalyticsKpiCards({
  days,
  totalSec,
  totalSessions,
  kpi,
  streak,
}: AnalyticsKpiCardsProps) {
  const activeRate = Math.min(100, Math.round((kpi.active_days / Math.max(1, days)) * 100));

  return (
    <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {/* Period Total & Avg */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-zinc-500 sm:text-xs dark:text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <Timer className="h-3.5 w-3.5 shrink-0 text-blue-500" />
            期間合計
          </span>
          <span>直近{days}日</span>
        </div>

        <div className="mt-2 font-mono text-xl font-bold tabular-nums text-zinc-900 sm:mt-2.5 sm:text-2xl dark:text-zinc-50">
          {formatDurationHm(totalSec)}
        </div>

        <p className="mt-1.5 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          平均 {formatDurationHm(kpi.daily_avg_sec)}/日 · {totalSessions}回
        </p>
      </div>

      {/* Current Streak */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-zinc-500 sm:text-xs dark:text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />
            現在の連続記録
          </span>
          <span>{streak.streak_min_minutes}分/日</span>
        </div>

        <div className="mt-2 flex items-baseline gap-1 sm:mt-2.5">
          <span className="font-mono text-xl font-bold tabular-nums text-zinc-900 sm:text-2xl dark:text-zinc-50">
            {streak.current_streak_days}
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">日連続</span>
        </div>

        <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          {streak.current_streak_days > 0 ? "継続中！この調子で" : "今日からスタート"}
        </p>
      </div>

      {/* Longest Streak */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-zinc-500 sm:text-xs dark:text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            最長連続記録
          </span>
        </div>

        <div className="mt-2 flex items-baseline gap-1 sm:mt-2.5">
          <span className="font-mono text-xl font-bold tabular-nums text-zinc-900 sm:text-2xl dark:text-zinc-50">
            {streak.longest_streak_days}
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">日</span>
        </div>

        <p className="mt-1.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {streak.longest_streak_start && streak.longest_streak_end
            ? `${formatShortDate(streak.longest_streak_start)}–${formatShortDate(streak.longest_streak_end)}`
            : "まだ記録なし"}
        </p>
      </div>

      {/* Active Days & Best Day */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-zinc-500 sm:text-xs dark:text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <CalendarCheck2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            学習日数
          </span>
          <span className="font-mono">{activeRate}%</span>
        </div>

        <div className="mt-2 flex items-baseline gap-1 sm:mt-2.5">
          <span className="font-mono text-xl font-bold tabular-nums text-zinc-900 sm:text-2xl dark:text-zinc-50">
            {kpi.active_days}
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">/ {days}日</span>
        </div>

        <p className="mt-1.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          {kpi.best_day
            ? `最高 ${formatDurationHm(kpi.best_day.total_sec)} (${formatShortDate(kpi.best_day.date)})`
            : "記録なし"}
        </p>
      </div>
    </section>
  );
}
